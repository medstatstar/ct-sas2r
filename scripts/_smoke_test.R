# _smoke_test.R -- self-test harness for the ct-sas2r scripts.
#
# Runs every script's --demo (and one real equivalence_check) as a subprocess
# and reports PASS / FAIL with exit codes. For xpt_define_crosscheck the demo
# INJECTS errors on purpose, so its expected exit code is 1 (findings-gated),
# not 0 -- we treat that as PASS-with-findings.
#
# Usage:
#   Rscript _smoke_test.R
#   Rscript _smoke_test.R --out smoke_report.md
#
# Rscript discovery (configurable / adaptive — no hardcoded machine path):
#   1. env var CT_SAS2R_RSCRIPT (publish / cross-machine override, highest)
#   2. allowlist.json "r_runtime" (documented default absolute path)
#   3. allowlist.json "r_runtime_candidates" (adaptive scan, in order)
#   4. R.home("bin") candidates (bin, bin/x64, bin/i386)
#   5. bare "Rscript" on PATH
# ---------------------------------------------------------------------------

args <- commandArgs(trailingOnly = TRUE)
OUT_MD <- {
  i <- which(args == "--out")
  if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else NULL
}

SCRIPT_DIR <- {
  fa <- grep("^--file=", commandArgs(trailingOnly = FALSE), value = TRUE)
  if (length(fa)) normalizePath(dirname(sub("^--file=", "", fa))) else "."
}

discover_rscript <- function() {
  al <- file.path(SCRIPT_DIR, "..", "config", "allowlist.json")
  env_name <- "CT_SAS2R_RSCRIPT"
  rrt <- NULL; cands <- c()
  if (file.exists(al)) {
    alj <- tryCatch(jsonlite::read_json(al), error = function(e) NULL)
    if (is.null(alj)) alj <- tryCatch(fromJSON(al), error = function(e) NULL)
    if (!is.null(alj)) {
      env_name <- if (!is.null(alj$r_runtime_env)) alj$r_runtime_env else env_name
      rrt <- alj$r_runtime
      if (!is.null(alj$r_runtime_candidates)) cands <- as.character(alj$r_runtime_candidates)
    }
  }
  # 1. env override (publish / cross-machine, highest priority)
  ev <- Sys.getenv(env_name, unset = "")
  if (nzchar(ev) && file.exists(ev)) return(ev)
  # 2. allowlist documented default
  if (!is.null(rrt) && is.character(rrt) && file.exists(rrt)) return(rrt)
  # 3. candidate scan (adaptive)
  for (c in cands) if (file.exists(c)) return(c)
  # 4. R.home("bin") of the running R
  bin <- R.home("bin")
  hc <- c(file.path(bin, "Rscript"), file.path(bin, "Rscript.exe"),
          file.path(bin, "x64", "Rscript.exe"), file.path(bin, "i386", "Rscript.exe"))
  for (c in hc) if (file.exists(c)) return(c)
  # 5. PATH fallback
  "Rscript"
}
rs <- discover_rscript()
cat(sprintf("Rscript resolved: %s\n", rs))

# build per-script arg vectors (kept as vectors so quoted paths survive system2)
mk_args <- function(script, t) {
  switch(script,
    "rounding_normalize.R"        = c("--demo"),
    "format_cntout_to_metacore.R" = c("--demo", "--out", file.path(t, "ctout")),
    "report_to_rtables.R"         = c("--demo", "--out", file.path(t, "rtbl")),
    "xpt_define_crosscheck.R"     = c("--demo", "--out", file.path(t, "xchk")),
    "dataset_validator.R"         = c("--demo", "--out", file.path(t, "dsv")),
    "r_locate.R"                  = c(),
    "divergence_helpers.R"        = c("--demo"),
    "inventory.R"                 = c("--demo"),
    "macro_scan.R"                = c("--demo"),
    "validation_bundle.R"         = c("--demo"),
    "orchestrate_domains.R"       = c("--demo"),
    "equivalence_check.R"         = c("--ref", ref_csv, "--tgt", tgt_csv,
                                      "--keys", "USUBJID", "--cols", "CHG", "--tol", "1e-6"),
    stop("unknown script: ", script))
}

cases <- list(
  list(script = "rounding_normalize.R",        expect = 0),
  list(script = "format_cntout_to_metacore.R", expect = 0),
  list(script = "report_to_rtables.R",         expect = 0),
  list(script = "xpt_define_crosscheck.R",     expect = 1),
  list(script = "dataset_validator.R",         expect = 0),
  list(script = "r_locate.R",                  expect = 0),
  list(script = "divergence_helpers.R",        expect = 0),
  list(script = "inventory.R",                 expect = 0),
  list(script = "macro_scan.R",                expect = 0),
  list(script = "validation_bundle.R",         expect = 0),
  list(script = "orchestrate_domains.R",       expect = 0)
)

tmp <- tempfile("sas2r_smoke_"); dir.create(tmp, showWarnings = FALSE)
ref_csv <- file.path(tmp, "ref.csv"); tgt_csv <- file.path(tmp, "tgt.csv")
write.csv(data.frame(USUBJID = c("S1", "S2"), CHG = c(1.0, 2.5)), ref_csv, row.names = FALSE)
write.csv(data.frame(USUBJID = c("S1", "S2"), CHG = c(1.0, 2.5)), tgt_csv, row.names = FALSE)
cases <- c(cases, list(list(script = "equivalence_check.R", expect = 0)))

results <- list()
for (c in cases) {
  a <- c(file.path(SCRIPT_DIR, c$script), mk_args(c$script, tmp))
  # system2 returns the integer exit status directly (no shell-quoting pitfalls)
  logf <- tempfile("case_", fileext = ".log")
  status <- system2(rs, a, stdout = logf, stderr = logf)
  if (!is.integer(status) || is.na(status)) status <- -1
  pass <- (status == c$expect)
  results <- c(results, list(list(script = c$script, expect = c$expect, rc = status, pass = pass)))
  cat(sprintf("[%s] %-28s expected=%d got=%d\n",
              if (pass) "PASS" else "FAIL", c$script, c$expect, status))
  if (!pass) {
    cat("    ---- captured output ----\n")
    tryCatch(cat(paste(readLines(logf), collapse = "\n")), error = function(e) NULL)
    cat("\n")
  }
}

n_fail <- sum(!sapply(results, `[[`, "pass"))
cat(sprintf("\n===== ct-sas2r smoke test: %d/%d passed =====\n",
            length(results) - n_fail, length(results)))

if (!is.null(OUT_MD)) {
  lines <- c("# ct-sas2r smoke test", "",
             "| script | expected | exit | result |", "|---|---|---|---|")
  for (r in results)
    lines <- c(lines, sprintf("| `%s` | %d | %d | %s |",
                              r$script, r$expect, r$rc, if (r$pass) "PASS" else "FAIL"))
  lines <- c(lines, "", sprintf("**%d/%d passed**", length(results) - n_fail, length(results)))
  writeLines(lines, OUT_MD)
  cat(sprintf("report written: %s\n", OUT_MD))
}

if (n_fail > 0) quit(status = 1) else quit(status = 0)

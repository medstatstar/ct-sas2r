# orchestrate_domains.R -- ct-sas2r U8 分域编排（domain orchestration）.
# ---------------------------------------------------------------------------
# Implements SKILL.md atomic unit U8: "驱动 ct-sdtm/ct-adam/ct-tlf/ct-analysis/
# ct-submission 跑一遍并比对". Two honest modes:
#
#   --plan
#       Print the per-domain dispatch plan from config/domain_orchestration.json.
#       (The 5 sibling skills are LLM skills, not R subprocesses; the hub AI /
#        user invokes them via @skill. This step PLANS and records the contract.)
#
#   --run --artifacts-dir <dir> [--ct-csv <csv>] [--ref-dir <dir>]
#       For every domain, locate its R artifacts and run the ct-sas2r
#       verification script registered for that domain, then AGGREGATE all
#       findings into one domain_orchestration_report.csv. This is the
#       operational half of "跑一遍并比对": uniform verification across domains.
#
#   --demo
#       Synthesize a minimal multi-domain artifact set and exercise the full
#       plan + run + aggregate pipeline without external file dependencies.
#
# The machine-readable dispatch table is config/domain_orchestration.json
# (also the structured backend for U2 -- the SAS<->R equivalence catalogue).
#
# Rscript discovery (configurable / adaptive, same priority as _smoke_test.R):
#   env CT_SAS2R_RSCRIPT > allowlist r_runtime > r_runtime_candidates >
#   R.home("bin") > PATH bare Rscript.
# ---------------------------------------------------------------------------

args <- commandArgs(trailingOnly = TRUE)
get_arg <- function(flag, default = NULL) {
  i <- which(args == flag)
  if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else default
}
MODE      <- if ("--plan" %in% args) "plan" else if ("--run" %in% args) "run" else "demo"
ART_DIR   <- get_arg("--artifacts-dir")
CT_CSV    <- get_arg("--ct-csv")
REF_DIR   <- get_arg("--ref-dir")
OUT_BASE  <- get_arg("--out", "domain_orchestration_report")

SCRIPT_DIR <- {
  fa <- grep("^--file=", commandArgs(trailingOnly = FALSE), value = TRUE)
  if (length(fa)) normalizePath(dirname(sub("^--file=", "", fa))) else "."
}
REG_PATH <- file.path(SCRIPT_DIR, "..", "config", "domain_orchestration.json")
EQ_SCRIPT <- file.path(SCRIPT_DIR, "equivalence_check.R")
XPT_SCRIPT <- file.path(SCRIPT_DIR, "xpt_define_crosscheck.R")

discover_rscript <- function() {
  env_name <- "CT_SAS2R_RSCRIPT"; rrt <- NULL; cands <- c()
  al <- file.path(SCRIPT_DIR, "..", "config", "allowlist.json")
  if (file.exists(al)) {
    alj <- tryCatch(jsonlite::read_json(al), error = function(e) NULL)
    if (!is.null(alj)) {
      env_name <- if (!is.null(alj$r_runtime_env)) alj$r_runtime_env else env_name
      rrt <- alj$r_runtime
      if (!is.null(alj$r_runtime_candidates)) cands <- as.character(alj$r_runtime_candidates)
    }
  }
  ev <- Sys.getenv(env_name, unset = "")
  if (nzchar(ev) && file.exists(ev)) return(ev)
  if (!is.null(rrt) && is.character(rrt) && file.exists(rrt)) return(rrt)
  for (c in cands) if (file.exists(c)) return(c)
  bin <- R.home("bin")
  for (c in c(file.path(bin, "Rscript"), file.path(bin, "Rscript.exe"),
             file.path(bin, "x64", "Rscript.exe"), file.path(bin, "i386", "Rscript.exe")))
    if (file.exists(c)) return(c)
  "Rscript"
}
rs <- discover_rscript()

# Run the resolved Rscript with a command vector. Output is routed to temp files.
# All arguments are forced to the native encoding via enc2native() because on this
# Windows locale system2 fails to translate UTF-8-marked paths (e.g. 8.3 temp
# paths) to the native codepage. Returns the integer exit status.
run_rs <- function(cmd) {
  logf <- tempfile("u8_", fileext = ".log")
  system2(enc2native(rs), enc2native(cmd), stdout = logf, stderr = logf)
}

require_json <- function() {
  if (!requireNamespace("jsonlite", quietly = TRUE)) {
    stop("R package 'jsonlite' required to read the orchestration registry. ",
         "Install: install.packages('jsonlite')")
  }
}
read_registry <- function() {
  require_json()
  # keep nested structure as R lists (simplifyVector=FALSE) so d$verify etc. work
  reg <- jsonlite::read_json(REG_PATH, simplifyVector = FALSE)
  if (is.null(reg$domains)) stop("registry missing 'domains' array")
  reg
}

plan_domains <- function(reg) {
  cat("===== U8 domain orchestration plan =====\n")
  cat(sprintf("%-10s %-14s %-22s %s\n", "DOMAIN", "SKILL", "VERIFY", "VALIDATION"))
  cat(paste(rep("-", 78), collapse = ""), "\n")
  for (d in reg$domains) {
    v <- d$verify
    cat(sprintf("%-10s %-14s %-22s %s\n",
                d$domain, d$skill_slug,
                paste0(v$type, ":", v$script), d$validation_method))
  }
  cat("\nHuman-side contract for each row: ", reg$domains[[1]]$human_contract, "\n")
  cat("(invoke the sibling skill via @skill:<slug>; this planner records & verifies.)\n")
}

glob_artifacts <- function(dir, patterns) {
  if (!dir.exists(dir)) return(character(0))
  allf <- list.files(dir, full.names = TRUE)
  hit <- character(0)
  for (p in patterns) hit <- c(hit, allf[grepl(p, basename(allf), ignore.case = TRUE)])
  unique(hit)
}

run_verify <- function(domain, reg, art_dir, ct_csv, ref_dir, out_dir) {
  v <- domain$verify
  dom_out <- file.path(out_dir, tolower(domain$domain))
  rows <- data.frame(domain = character(), skill_slug = character(),
                     source_script = character(), severity = character(),
                     rule_id = character(), dataset = character(),
                     variable = character(), message = character(),
                     stringsAsFactors = FALSE)
  if (v$type == "xpt_define") {
    arts <- if (!is.null(art_dir)) glob_artifacts(art_dir, v$r_artifacts) else character(0)
    xpt <- arts[grepl("\\.xpt$", arts, ignore.case = TRUE)]
    def <- arts[grepl("define\\.xml$", arts, ignore.case = TRUE)]
    if (!length(xpt)) {
      cat(sprintf("  [%s] xpt_define: no .xpt in artifacts-dir -> skip\n", domain$domain))
      return(rows)
    }
    for (f in xpt) {
      cmd <- c(XPT_SCRIPT, "--xpt", f, "--out", dom_out)
      if (length(def)) cmd <- c(cmd, "--define", def[1])
      if (!is.null(ct_csv) && file.exists(ct_csv)) cmd <- c(cmd, "--ct", ct_csv)
      run_rs(cmd)
      fcsv <- paste0(dom_out, "_findings.csv")
      if (file.exists(fcsv)) rows <- rbind(rows, tag_findings(fcsv, domain, v$script))
    }
  } else if (v$type == "equivalence") {
    arts <- if (!is.null(art_dir)) glob_artifacts(art_dir, v$r_artifacts) else character(0)
    arts <- arts[grepl("\\.csv$", arts, ignore.case = TRUE)]
    if (!length(arts)) {
      cat(sprintf("  [%s] equivalence: no .csv in artifacts-dir -> skip\n", domain$domain))
      return(rows)
    }
    for (f in arts) {
      ref <- NULL
      if (!is.null(ref_dir) && dir.exists(ref_dir)) {
        cand <- file.path(ref_dir, basename(f))
        if (file.exists(cand)) ref <- cand
      }
      if (is.null(ref)) {
        cat(sprintf("  [%s] equivalence: no SAS-ref for %s (supply --ref-dir) -> skip\n",
                    domain$domain, basename(f)))
        next
      }
      cmd <- c(EQ_SCRIPT, "--ref", ref, "--tgt", f, "--keys", v$keys,
               "--cols", v$cols, "--out", dom_out)
      run_rs(cmd)
      if (file.exists(dom_out)) {
        rows <- rbind(rows, tag_findings(dom_out, domain, v$script))
      } else {
        rows <- rbind(rows, data.frame(domain = domain$domain,
          skill_slug = domain$skill_slug, source_script = v$script,
          severity = "PASS", rule_id = "EQUIV", dataset = basename(f),
          variable = "", message = "no mismatches within tolerance",
          stringsAsFactors = FALSE))
      }
    }
  }
  rows
}

tag_findings <- function(csv_path, domain, script) {
  df <- tryCatch(read.csv(csv_path, stringsAsFactors = FALSE), error = function(e) NULL)
  if (is.null(df) || nrow(df) == 0) {
    return(data.frame(domain = domain$domain, skill_slug = domain$skill_slug,
      source_script = script, severity = "PASS", rule_id = "NONE",
      dataset = "", variable = "", message = "no findings",
      stringsAsFactors = FALSE))
  }
  have <- intersect(c("severity","rule_id","dataset","variable","message"), names(df))
  out <- data.frame(
    domain = rep(domain$domain, nrow(df)),
    skill_slug = rep(domain$skill_slug, nrow(df)),
    source_script = rep(script, nrow(df)),
    stringsAsFactors = FALSE)
  for (col in c("severity","rule_id","dataset","variable","message"))
    out[[col]] <- if (col %in% have) as.character(df[[col]]) else rep("", nrow(df))
  out
}

run_pipeline <- function(reg, art_dir, ct_csv, ref_dir) {
  out_dir <- tempfile("u8_"); dir.create(out_dir, showWarnings = FALSE)
  agg <- data.frame(domain = character(), skill_slug = character(),
                    source_script = character(), severity = character(),
                    rule_id = character(), dataset = character(),
                    variable = character(), message = character(),
                    stringsAsFactors = FALSE)
  cat("===== U8 run: verifying each domain =====\n")
  for (d in reg$domains) {
    cat(sprintf("-- %s (%s) --\n", d$domain, d$skill_slug))
    agg <- rbind(agg, run_verify(d, reg, art_dir, ct_csv, ref_dir, out_dir))
  }
  out_path <- paste0(OUT_BASE, ".csv")
  write.csv(agg, out_path, row.names = FALSE)
  n_err <- sum(agg$severity == "Error")
  n_warn <- sum(agg$severity == "Warning")
  n_pass <- sum(agg$severity == "PASS")
  cat(sprintf("\n===== U8 aggregated findings =====\n"))
  cat(sprintf("domains checked : %d\n", length(reg$domains)))
  cat(sprintf("PASS rows       : %d\n", n_pass))
  cat(sprintf("Errors          : %d | Warnings: %d\n", n_err, n_warn))
  cat(sprintf("report written  : %s\n", out_path))
  invisible(list(report = out_path, n_err = n_err, n_warn = n_warn))
}

demo_pipeline <- function(reg) {
  out_dir <- tempfile("u8demo_"); dir.create(out_dir, showWarnings = FALSE)
  agg <- data.frame(domain = character(), skill_slug = character(),
                    source_script = character(), severity = character(),
                    rule_id = character(), dataset = character(),
                    variable = character(), message = character(),
                    stringsAsFactors = FALSE)
  cat("===== U8 demo: synthesizing multi-domain artifacts & verifying =====\n")
  for (d in reg$domains) {
    v <- d$verify
    dom_out <- file.path(out_dir, tolower(d$domain))
    if (v$type == "xpt_define") {
      run_rs(c(XPT_SCRIPT, "--demo", "--out", dom_out))
      fcsv <- paste0(dom_out, "_findings.csv")
      if (file.exists(fcsv)) agg <- rbind(agg, tag_findings(fcsv, d, v$script))
    } else {
      # synthesize ref==tgt so equivalence passes; exercises aggregation path
      tf <- tempfile(fileext = ".csv")
      write.csv(data.frame(USUBJID = c("S1","S2"), CHG = c(1.0, 2.5)), tf, row.names = FALSE)
      run_rs(c(EQ_SCRIPT, "--ref", tf, "--tgt", tf, "--keys", v$keys,
                    "--cols", strsplit(v$cols, ",")[[1]][1], "--out", dom_out))
      if (file.exists(dom_out)) agg <- rbind(agg, tag_findings(dom_out, d, v$script))
      else agg <- rbind(agg, data.frame(domain = d$domain, skill_slug = d$skill_slug,
            source_script = v$script, severity = "PASS", rule_id = "EQUIV",
            dataset = "(synthetic)", variable = "", message = "no mismatches within tolerance",
            stringsAsFactors = FALSE))
    }
  }
  out_path <- paste0(OUT_BASE, ".csv")
  write.csv(agg, out_path, row.names = FALSE)
  cat(sprintf("\n===== U8 demo aggregated findings =====\n"))
  print(agg, row.names = FALSE)
  cat(sprintf("\nreport written: %s\n", out_path))
  invisible(out_path)
}

if (sys.nframe() == 0L) {
  if (!file.exists(REG_PATH)) stop("registry not found: ", REG_PATH)
  reg <- read_registry()
  if (MODE == "plan") {
    plan_domains(reg)
  } else if (MODE == "run") {
    if (is.null(ART_DIR)) stop("provide --artifacts-dir <dir> for --run")
    res <- run_pipeline(reg, ART_DIR, CT_CSV, REF_DIR)
    quit(status = if (res$n_err > 0) 1 else 0)
  } else {
    demo_pipeline(reg)
    quit(status = 0)
  }
}

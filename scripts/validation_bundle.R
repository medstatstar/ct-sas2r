# validation_bundle.R -- ct-sas2r U5 验证 SOP · 可追溯证据打包（evidence bundler）.
# ---------------------------------------------------------------------------
# The validation SOP (IQ/OQ/PQ, renv, riskmetric) is a human/team PROCESS and
# stays a document (validation_sop.md). But one part is directly automatable and
# serves the skill's FIRST-CLASS red line -- 可追溯 (traceability): capture the
# runtime environment and collect every ct-sas2r verification artifact into one
# manifest so a deliverable is self-describing and reproducible later.
#
# Outputs (into --out dir):
#   sessionInfo.txt      : R version / platform / loaded packages (reproducibility)
#   validation_manifest.csv : every collected artifact with path + sha256 + kind
#   validation_bundle_summary.txt : human-readable roll-up
#
# Usage:
#   Rscript validation_bundle.R --dir <ct_sas2r_outputs_dir> --out bundle
#   Rscript validation_bundle.R --demo
# ---------------------------------------------------------------------------

`%||%` <- function(a, b) if (is.null(a) || is.na(a) || a == "") b else a

args <- commandArgs(trailingOnly = TRUE)
get_arg <- function(flag, default = NULL) {
  i <- which(args == flag)
  if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else default
}
FLAG_DEMO <- "--demo" %in% args
SRC_DIR    <- get_arg("--dir")
OUT_DIR    <- get_arg("--out", "validation_bundle")

# artifacts the hub may produce, by filename substring -> kind
ARTIFACT_KINDS <- list(
  "equivalence_report"      = "double-programming comparison",
  "dataset_audit"          = "Tier-0 dataset read audit",
  "xpt_define_crosscheck"  = "XPT/Define structural check",
  "controlled_terminology" = "PROC FORMAT CNTOUT -> CT",
  "decode_map"             = "decode map (CT)",
  "table_values"           = "TLF values (double-programming)",
  "domain_orchestration"   = "U8 cross-domain aggregation",
  "inventory"              = "U1 portfolio inventory",
  "macro_scan"             = "U6 macro static scan",
  "validation_manifest"    = "this bundle manifest"
)

sha256_file <- function(p) {
  if (!requireNamespace("digest", quietly = TRUE)) return("(digest pkg not installed)")
  digest::digest(file = p, algo = "sha256")
}

collect <- function(dir) {
  files <- list.files(dir, full.names = TRUE, recursive = TRUE)
  files <- files[!dir.exists(files)]
  rows <- lapply(files, function(f) {
    bn <- basename(f)
    kind <- "(other)"
    for (k in names(ARTIFACT_KINDS))
      if (grepl(k, bn, ignore.case = TRUE)) { kind <- ARTIFACT_KINDS[[k]]; break }
    data.frame(artifact = bn, kind = kind, path = f,
               bytes = file.size(f), sha256 = sha256_file(f),
               stringsAsFactors = FALSE)
  })
  do.call(rbind, rows)
}

run <- function() {
  if (FLAG_DEMO) {
    cat("== demo mode: synthesizing sample output artifacts ==\n")
    SRC_DIR <<- tempfile("vb_"); dir.create(SRC_DIR, showWarnings = FALSE)
    write.csv(data.frame(k="v"), file.path(SRC_DIR, "equivalence_report.csv"))
    write.csv(data.frame(a=1), file.path(SRC_DIR, "dataset_audit.csv"))
    write.csv(data.frame(c=2), file.path(SRC_DIR, "controlled_terminology.csv"))
  } else {
    if (is.null(SRC_DIR) || !dir.exists(SRC_DIR)) stop("provide --dir <outputs_dir>")
  }
  dir.create(OUT_DIR, showWarnings = FALSE, recursive = TRUE)

  # 1. environment capture (traceability / reproducibility)
  si <- tryCatch(capture.output(print(sessionInfo())), error = function(e) "sessionInfo() failed")
  writeLines(si, file.path(OUT_DIR, "sessionInfo.txt"))

  # 2. collect every artifact with hash
  man <- collect(SRC_DIR)
  write.csv(man, file.path(OUT_DIR, "validation_manifest.csv"), row.names = FALSE)

  # 3. roll-up
  summ <- c(
    "===== ct-sas2r validation evidence bundle =====",
    sprintf("generated : %s", as.character(Sys.time())),
    sprintf("source    : %s", normalizePath(SRC_DIR)),
    sprintf("artifacts : %d", nrow(man)),
    "",
    "kind breakdown:",
    paste(sprintf("  %-3d  %s", table(man$kind)[man$kind], names(table(man$kind))), collapse = "\n"),
    "",
    "NOTE: IQ/OQ/PQ, renv lock, and riskmetric are TEAM PROCESSES (see",
    "      references/validation_sop.md). This bundle captures the runtime",
    "      environment + artifact inventory for traceability only."
  )
  writeLines(summ, file.path(OUT_DIR, "validation_bundle_summary.txt"))

  cat(sprintf("\n== validation bundle written to: %s ==\n", normalizePath(OUT_DIR)))
  cat(sprintf("  artifacts collected : %d\n", nrow(man)))
  cat(sprintf("  sessionInfo         : %s\n", file.path(OUT_DIR, "sessionInfo.txt")))
  cat(sprintf("  manifest            : %s\n", file.path(OUT_DIR, "validation_manifest.csv")))
  cat(sprintf("  summary             : %s\n", file.path(OUT_DIR, "validation_bundle_summary.txt")))
  invisible(man)
}

if (sys.nframe() == 0L) run()

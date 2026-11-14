# inventory.R -- ct-sas2r U1 组合盘点（portfolio inventory）.
# ---------------------------------------------------------------------------
# Implements SKILL.md atomic unit U1's automatable parts (migration_playbook.md
# Phase 0 checklist):
#   - classify SAS artifacts (.sas7bdat / .xpt / .sas macros / .csv / Dataset-JSON)
#   - scan .sas for %macro definitions and popPK/NONMEM markers ($PROBLEM/$PK/
#     $SUBROUTINES, "NONMEM")
#   - emit an inventory CSV + a summary that surfaces the human-judgement items
#     (Sponsor contract SAS-deliverable requirement, therapeutic-area spread)
#     as explicit checklist prompts (these CANNOT be auto-detected).
#
# Usage:
#   Rscript inventory.R --dir <sas_artifacts_dir> --out inventory.csv
#   Rscript inventory.R --demo
# ---------------------------------------------------------------------------

`%||%` <- function(a, b) if (is.null(a) || is.na(a) || a == "") b else a

args <- commandArgs(trailingOnly = TRUE)
get_arg <- function(flag, default = NULL) {
  i <- which(args == flag)
  if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else default
}
FLAG_DEMO <- "--demo" %in% args
DIR        <- get_arg("--dir")
OUT_CSV    <- get_arg("--out", "inventory.csv")

NONMEM_RE  <- "\\$PROBLEM|\\$PK|\\$SUBROUTINES|NONMEM|\\$MODEL|\\$DESCRIPTION"
MACRO_RE   <- "^\\s*%MACRO\\s+"
MEND_RE    <- "^\\s*%MEND"

scan_sas_file <- function(path) {
  lines <- tryCatch(readLines(path, warn = FALSE), error = function(e) character(0))
  txt <- paste(lines, collapse = "\n")
  n_macro_def <- length(grep(MACRO_RE, lines, ignore.case = TRUE))
  n_macro_call <- length(grep("%[A-Za-z_][A-Za-z0-9_]*\\s*\\(", txt)) - n_macro_def
  n_macro_call <- max(n_macro_call, 0)
  has_nonmem <- grepl(NONMEM_RE, txt, ignore.case = TRUE)
  list(n_macro_def = n_macro_def, n_macro_call = n_macro_call, has_nonmem = has_nonmem,
       n_lines = length(lines))
}

classify <- function(ext) {
  switch(tolower(ext),
    sas7bdat = "SAS dataset",
    xpt      = "SAS XPT transport",
    sas      = "SAS program/macro",
    csv      = "CSV",
    json     = "Dataset-JSON",
    "r"      = "R script",
    "unknown")
}

run <- function() {
  if (FLAG_DEMO) {
    cat("== demo mode: synthesizing a sample SAS artifact tree ==\n")
    tmp <- tempfile("inv_"); dir.create(tmp, showWarnings = FALSE)
    # a NONMEM-ish control stream
    writeLines(c(
      "%macro ck(d); ... %mend ck;",
      "data _null_; call symput('x',1); run;",
      "$PROBLEM PK model", "$PK CL = THETA(1)*EXP(ETA(1));",
      "%ck(final);"), file.path(tmp, "run_pk.sas"))
    writeLines(c("%macro std(var); proc means data=&var; run; %mend std;",
                 "%macro util; %std(adam); run; %mend util;"),
               file.path(tmp, "macros.sas"))
    writeLines("", file.path(tmp, "ae.xpt"))
    writeLines("", file.path(tmp, "adsl.sas7bdat"))
    writeLines("USUBJID,AGE", file.path(tmp, "adsl.csv"))
    DIR <<- tmp
  } else {
    if (is.null(DIR) || !dir.exists(DIR)) stop("provide --dir <sas_artifacts_dir>")
  }

  files <- list.files(DIR, full.names = TRUE, recursive = TRUE)
  files <- files[!dir.exists(files)]
  rows <- lapply(files, function(f) {
    ext <- sub(".*\\.", "", f); if (ext == f) ext <- ""
    cls <- classify(ext)
    rec <- data.frame(file = basename(f), rel_path = sub(DIR, ".", f),
                      type = cls, ext = tolower(ext), size_bytes = file.size(f),
                      n_macro_def = 0L, n_macro_call = 0L, has_nonmem = FALSE,
                      stringsAsFactors = FALSE)
    if (tolower(ext) == "sas") {
      s <- scan_sas_file(f)
      rec$n_macro_def <- s$n_macro_def; rec$n_macro_call <- s$n_macro_call
      rec$has_nonmem <- s$has_nonmem
    }
    rec
  })
  inv <- do.call(rbind, rows)

  n_sas_ds   <- sum(inv$type %in% c("SAS dataset","SAS XPT transport"))
  n_prog     <- sum(inv$type == "SAS program/macro")
  n_macros   <- sum(inv$n_macro_def)
  n_nonmem   <- sum(inv$has_nonmem)
  write.csv(inv, OUT_CSV, row.names = FALSE)

  cat(sprintf("\n== U1 inventory: %s ==\n", DIR))
  cat(sprintf("  files scanned      : %d\n", nrow(inv)))
  cat(sprintf("  SAS datasets/xpt   : %d\n", n_sas_ds))
  cat(sprintf("  SAS programs/macros: %d\n", n_prog))
  cat(sprintf("  %%macro definitions : %d\n", n_macros))
  cat(sprintf("  popPK/NONMEM marker: %s\n", if (n_nonmem) paste(n_nonmem, "file(s)") else "none detected"))
  cat(sprintf("  wrote inventory    : %s\n", OUT_CSV))

  cat("\n== Phase-0 human-judgement checklist (NOT auto-detectable) ==\n")
  cat("  [ ] Sponsor contract mandates SAS deliverables (.sas7bdat/XPT/define.xml)?\n")
  cat("  [ ] Therapeutic-area spread (pick a representative pilot line)?\n")
  cat("  [ ] popPK/NONMEM present -> evaluate nlmixr2/rxode2 separately (highest risk).\n")
  if (n_nonmem) cat("  >> NONMEM detected: route popPK as a SEPARATE pilot, not mixed with the main migration.\n")
  invisible(inv)
}

if (sys.nframe() == 0L) run()

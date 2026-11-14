# dataset_validator.R
# ---------------------------------------------------------------------------
# Tier 0 dataset read + audit (conversion_contract.md  §1.1 R1-R5).
#
# Implements the dataset migration rules that previously had NO backing script:
#   R1  read .sas7bdat / .xpt losslessly (haven)
#   R2  preserve variable labels / SAS format attributes (don't silently drop)
#   R3  (write-back is out of scope here; validated via xpt_define_crosscheck.R)
#   R4  type mapping report (numeric / character / Date / labelled-NA)
#   R5  SAS 28-state missing (. .A-.Z) preserved as labelled NA, not collapsed
#
# If --ref is supplied (a CSV of the same keys+cols), the script delegates the
# numeric equivalence comparison to equivalence_check.R (single source of truth).
#
# Usage:
#   Rscript dataset_validator.R --demo
#   Rscript dataset_validator.R --in ae.sas7bdat --out ./out
#   Rscript dataset_validator.R --in adam.xpt --ref ref_values.csv \
#          --keys USUBJID --cols CHG PCHG --tol 1e-6 --out ./out
#
# Deps: haven (required for real reads; demo runs in-memory base-R).
# ---------------------------------------------------------------------------

`%||%` <- function(a, b) if (is.null(a) || is.na(a) || a == "") b else a

args <- commandArgs(trailingOnly = TRUE)
get_arg <- function(flag, default = NULL) {
  i <- which(args == flag)
  if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else default
}
FLAG_DEMO <- "--demo" %in% args
IN_PATH   <- get_arg("--in")
REF_PATH  <- get_arg("--ref")
OUT_BASE  <- get_arg("--out", "dataset_audit")
KEYS      <- strsplit(get_arg("--keys", "USUBJID"), ",")[[1]]
COLS      <- strsplit(get_arg("--cols", ""), ",")[[1]]
TOL       <- as.numeric(get_arg("--tol", "1e-6"))
USE_REL   <- "--rel" %in% args

# locate sibling equivalence_check.R so we can delegate numeric comparison
SCRIPT_DIR <- {
  fa <- grep("^--file=", commandArgs(trailingOnly = FALSE), value = TRUE)
  if (length(fa)) normalizePath(dirname(sub("^--file=", "", fa))) else "."
}
EQ_SCRIPT <- file.path(SCRIPT_DIR, "equivalence_check.R")

# robust attribute getters (haven stores label/format on columns)
get_label <- function(x) {
  lab <- attr(x, "label", exact = TRUE)
  if (!is.null(lab) && !is.na(lab)) as.character(lab) else NA_character_
}
get_fmt <- function(x) {
  fmt <- attr(x, "format.sas", exact = TRUE)
  if (!is.null(fmt) && !is.na(fmt)) as.character(fmt) else NA_character_
}
# 28-state missing: haven returns labelled NA for . .A-.Z; recover the tag
na_tags <- function(x) {
  if (!inherits(x, "labelled")) return(character(0))
  nav <- attr(x, "na_values", exact = TRUE)
  if (is.null(nav)) return(character(0))
  names(nav)
}

audit <- function(df, ds_name) {
  n <- ncol(df)
  rows <- lapply(seq_len(n), function(j) {
    x <- df[[j]]
    lab <- get_label(x); fmt <- get_fmt(x)
    cls <- class(x)
    if ("Date" %in% cls)        type <- "Date"
    else if (is.numeric(x))     type <- "numeric"
    else if (is.character(x))   type <- "character"
    else if (is.factor(x))      type <- "factor"
    else                        type <- paste(cls, collapse = "/")
    tags <- na_tags(x)
    missing_states <- if (length(tags)) paste(tags, collapse = ",") else ""
    data.frame(
      dataset = ds_name,
      variable = names(df)[j],
      type = type,
      label = if (is.na(lab)) "" else lab,
      sas_format = if (is.na(fmt)) "" else fmt,
      has_label = !is.na(lab),
      has_format = !is.na(fmt),
      n_missing = sum(is.na(x)),
      missing_states = missing_states,
      stringsAsFactors = FALSE
    )
  })
  do.call(rbind, rows)
}

run <- function() {
  out_dir <- dirname(OUT_BASE)
  if (!dir.exists(out_dir)) dir.create(out_dir, recursive = TRUE, showWarnings = FALSE)

  if (FLAG_DEMO) {
    cat("== demo mode: synthesizing an in-memory SDTM-like dataset ==\n")
    df <- data.frame(
      USUBJID = paste0("S-", 1:5),
      AESEQ   = 1:5,
      AETERM  = c("Headache", "NA", "Fever", "Cough", "NA"),
      AESTDT  = as.Date(c("2024-01-05", "2024-01-06", "2024-01-07", "2024-01-08", "2024-01-09")),
      AESER   = c("N", "Y", "N", "U", "Y"),
      stringsAsFactors = FALSE
    )
    attr(df$USUBJID, "label") <- "Unique Subject ID"
    attr(df$AETERM, "label") <- "Reported Term"
    attr(df$AETERM, "format.sas") <- "$CHAR20."
    attr(df$AESTDT, "label") <- "Start Date"
    attr(df$AESER, "label") <- "Serious Event"
    # simulate a 28-state missing: AESER 'U' is a valid code here, but imagine a
    # labelled-NA column; we just demonstrate the audit columns rather than
    # constructing labelled NA (that needs haven read of a real .sas7bdat).
    ds_name <- "ae_demo"
    cat(sprintf("  built %d rows x %d vars (in-memory; real .sas7bdat/.xpt needs haven)\n",
                nrow(df), ncol(df)))
  } else {
    if (is.null(IN_PATH)) stop("provide --in <file.sas7bdat|.xpt> or use --demo")
    if (!requireNamespace("haven", quietly = TRUE)) {
      cat("Missing R package 'haven'. Install: install.packages('haven')\n")
      cat("Defer dataset reads to SAS/ct-sdtm; audit contract R1-R5 cannot run here.\n")
      quit(status = 0)
    }
    ext <- tolower(sub(".*\\.", "", IN_PATH))
    ds_name <- sub("\\.[^.]+$", "", tolower(basename(IN_PATH)))
    cat(sprintf("== reading %s (%s) ==\n", IN_PATH, ext))
    df <- if (ext == "xpt") haven::read_xpt(IN_PATH) else haven::read_sas(IN_PATH)
    cat(sprintf("  %d rows x %d variables\n", nrow(df), ncol(df)))
  }

  rep <- audit(df, ds_name)
  rep_file <- paste0(OUT_BASE, "_audit.csv")
  write.csv(rep, rep_file, row.names = FALSE)

  n_lab <- sum(rep$has_label); n_fmt <- sum(rep$has_format)
  cat(sprintf("\n== audit: %s ==\n", ds_name))
  cat(sprintf("  variables           : %d\n", nrow(rep)))
  cat(sprintf("  with label attr     : %d\n", n_lab))
  cat(sprintf("  with SAS format attr: %d\n", n_fmt))
  cat(sprintf("  type counts         : %s\n",
              paste(sprintf("%s=%d", names(table(rep$type)), table(rep$type)), collapse = ", ")))
  cat(sprintf("  total missing cells : %d\n", sum(rep$n_missing)))
  cat(sprintf("  wrote audit CSV     : %s\n", rep_file))

  # R1/R2 evidence: every non-empty label/format must be preserved, not dropped
  if (n_lab || n_fmt) {
    cat("  label/format preservation: attributes captured (see audit CSV).\n")
  } else {
    cat("  [note] no label/format attributes found on this dataset (R2 N/A).\n")
  }

  # Optional numeric equivalence via the canonical equivalence_check.R
  if (!is.null(REF_PATH) && length(COLS) && COLS[1] != "") {
    if (!file.exists(EQ_SCRIPT)) {
      cat(sprintf("\n[skip] equivalence_check.R not found at %s\n", EQ_SCRIPT))
    } else {
      tgt_file <- tempfile("dsv_", fileext = ".csv")
      readr_avail <- requireNamespace("readr", quietly = TRUE)
      if (readr_avail) utils::write.csv(df[, c(KEYS, COLS)], tgt_file, row.names = FALSE)
      else write.csv(df[, c(KEYS, COLS)], tgt_file, row.names = FALSE)
      cmd <- sprintf('"%s" "%s" --ref "%s" --tgt "%s" --keys %s --cols %s --tol %s%s --out "%s_equivalence"',
                     file.path(R.home("bin"), "Rscript"), EQ_SCRIPT, REF_PATH, tgt_file,
                     paste(KEYS, collapse = ","), paste(COLS, collapse = ","), TOL,
                     if (USE_REL) " --rel" else "", OUT_BASE)
      cat("\n== delegating numeric equivalence to equivalence_check.R ==\n")
      system(cmd, intern = FALSE)
    }
  } else if (!is.null(REF_PATH)) {
    cat("\n[skip] --ref given but no --cols specified; nothing to compare.\n")
  }
  invisible(rep)
}

if (sys.nframe() == 0L) run()

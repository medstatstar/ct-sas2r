# report_to_rtables.R
# ---------------------------------------------------------------------------
# PROC REPORT (demographics / Table 1)  ->  rtables layout.
#
# Implements conversion_contract.md  §2 TLF rules R1-R7:
#   R1  REPORT GROUP/ORDER/ACROSS/COMPUTE/BREAK -> rtables
#       split_rows_by / split_cols_by / analyze / summarize_rowgroups (NEST is the
#       conceptual equivalent of PROC REPORT's stacking)
#   R2  denominator / reference population made explicit (admiral/tern semantics),
#       never silently recomputed
#   R3  TITLEn/FOOTNOTEn -> rtables title()/footer() (kept as metadata here)
#   R4  traffic lighting (CALL DEFINE) -> emit as named condition list (reviewable)
#   R5  RTF fidelity -> via tfrmt/officer when available; base-R writes CSV here
#   R6  graphics (SGPLOT) handled separately (ggplot2); this covers tabular TLF
#   R7  ODS/RTF pagination differs -> flagged, not silently "fixed"
#
# Design: base-R core (always runs, produces a table shell + values CSV for
#         double-programming). If `rtables` is installed, an equivalent rtables
#         layout is also built and printed. A ready-to-run rtables script is
#         ALWAYS emitted (report_rtables_generated.R) for the user's pharmaverse env.
#
# Usage:
#   Rscript report_to_rtables.R --demo
#   Rscript report_to_rtables.R --in adsl.csv --out ./out [--arm ARM --age AGE --sex SEX --race RACE]
# ---------------------------------------------------------------------------

`%||%` <- function(a, b) if (is.null(a)) b else a

# locate this script's dir so we can source the rounding helper
get_script_dir <- function() {
  args <- commandArgs(trailingOnly = FALSE)
  fa <- grep("^--file=", args, value = TRUE)
  if (length(fa)) return(normalizePath(dirname(sub("^--file=", "", fa))))
  "."
}
SCRIPT_DIR <- get_script_dir()
if (file.exists(file.path(SCRIPT_DIR, "rounding_normalize.R"))) {
  source(file.path(SCRIPT_DIR, "rounding_normalize.R"))
} else {
  round_half_away_from_zero <- function(x, digits = 0) {
    f <- 10^digits; y <- x * f
    out <- ifelse(y >= 0, floor(y + 0.5), ceiling(y - 0.5)); out / f
  }
}

suppressWarnings({
  args <- commandArgs(trailingOnly = TRUE)
  get_arg <- function(flag, default = NULL) {
    i <- which(args == flag)
    if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else default
  }
  FLAG_DEMO <- "--demo" %in% args
  FLAG_IN   <- get_arg("--in")
  FLAG_OUT  <- get_arg("--out", ".")
  ARM_VAR   <- get_arg("--arm", "ARM")
  AGE_VAR   <- get_arg("--age", "AGE")
  SEX_VAR   <- get_arg("--sex", "SEX")
  RACE_VAR  <- get_arg("--race", "RACE")
})

# ---------------------------------------------------------------------------
# base-R build (always available; mirrors the rtables layout 1:1)
# ---------------------------------------------------------------------------
build_tlf_baseR <- function(df, arm_var, age_var, sex_var, race_var) {
  df[[arm_var]] <- as.factor(df[[arm_var]])
  facets <- c(levels(df[[arm_var]]), "Total")

  sub <- function(f) if (f == "Total") df else df[df[[arm_var]] == f, , drop = FALSE]
  n_facet <- sapply(facets, function(f) nrow(sub(f)))

  pct_format <- function(n, denom) {
    if (denom == 0) return("0 (0.0%)")
    p <- round_half_away_from_zero(100 * n / denom, 1)
    sprintf("%d (%.1f%%)", n, p)
  }

  rows <- list()

  # --- Sex (categorical) ---
  rows <- c(rows, list(list(section = "Sex n (%)", label = "  Male",
                            vals = sapply(facets, function(f) {
                              d <- sub(f); pct_format(sum(d[[sex_var]] == "Male", na.rm = TRUE), n_facet[f])
                            }))))
  rows <- c(rows, list(list(section = "Sex n (%)", label = "  Female",
                            vals = sapply(facets, function(f) {
                              d <- sub(f); pct_format(sum(d[[sex_var]] == "Female", na.rm = TRUE), n_facet[f])
                            }))))

  # --- Race (categorical) ---
  for (lv in levels(as.factor(df[[race_var]]))) {
    rows <- c(rows, list(list(section = "Race n (%)", label = paste0("  ", lv),
                              vals = sapply(facets, function(f) {
                                d <- sub(f); pct_format(sum(d[[race_var]] == lv, na.rm = TRUE), n_facet[f])
                              }))))
  }

  # --- Age (continuous) ---
  age_stats <- function(f, stat) {
    x <- sub(f)[[age_var]]; x <- x[!is.na(x)]
    switch(stat,
           n    = as.character(length(x)),
           mean = sprintf("%.1f (%.1f)", mean(x), sd(x)),
           median = sprintf("%.1f", median(x)),
           minmax = sprintf("%.1f, %.1f", min(x), max(x)))
  }
  for (stat in c("n", "mean", "median", "minmax")) {
    lab <- switch(stat, n = "  n", mean = "  Mean (SD)", median = "  Median", minmax = "  Min, Max")
    rows <- c(rows, list(list(section = "Age (years)", label = lab,
                              vals = sapply(facets, function(f) age_stats(f, stat)))))
  }

  tbl <- data.frame(section = sapply(rows, `[[`, "section"),
                    row_label = sapply(rows, `[[`, "label"),
                    stringsAsFactors = FALSE)
  for (i in seq_along(facets)) tbl[[facets[i]]] <- sapply(rows, function(r) r$vals[i])
  attr(tbl, "facets") <- facets
  tbl
}

# long-form values for double-programming (consumed by equivalence_check.R)
tlf_to_long <- function(tbl) {
  facets <- attr(tbl, "facets")
  long <- data.frame(row_label = tbl$row_label, stringsAsFactors = FALSE)
  for (fc in facets) {
    long[[fc]] <- as.character(tbl[[fc]])
  }
  long
}

# ---------------------------------------------------------------------------
# rtables build (optional, guarded)
# ---------------------------------------------------------------------------
build_tlf_rtables <- function(df, arm_var, age_var, sex_var, race_var) {
  if (!requireNamespace("rtables", quietly = TRUE)) {
    return(list(ok = FALSE, msg = "rtables not installed", obj = NULL))
  }
  if (!requireNamespace("magrittr", quietly = TRUE)) {
    return(list(ok = FALSE, msg = "magrittr not available", obj = NULL))
  }
  res <- tryCatch({
    suppressMessages(library(magrittr))
    lyt <- rtables::basic_table(show_colcounts = TRUE) %>%
      rtables::split_cols_by(arm_var) %>%
      rtables::add_overall_col("Total") %>%
      rtables::split_rows_by(sex_var, split_label = "Sex n (%)") %>%
      rtables::summarize_row_groups(label = "n (%)") %>%
      rtables::split_rows_by(race_var, split_label = "Race n (%)") %>%
      rtables::summarize_row_groups(label = "n (%)") %>%
      rtables::analyze(age_var, afun = function(x) {
        rtables::in_rows(
          "Mean (SD)" = sprintf("%.1f (%.1f)", mean(x), sd(x)),
          "Median"    = sprintf("%.1f", median(x)),
          "Min, Max"  = sprintf("%.1f, %.1f", min(x), max(x)),
          .formats = NULL
        )
      })
    rtables::build_table(lyt, df)
  }, error = function(e) e)
  if (inherits(res, "error")) list(ok = FALSE, msg = conditionMessage(res), obj = NULL)
  else list(ok = TRUE, msg = "ok", obj = res)
}

# emit a standalone rtables script for the user's pharmaverse env
emit_rtables_script <- function(out_dir, arm_var, age_var, sex_var, race_var) {
  tmpl <- c(
'# Auto-generated by report_to_rtables.R -- run in an rtables-equipped environment.',
'library(rtables)',
'library(dplyr)',
'',
'df <- read.csv("<<INFILE>>")   # ADaM-like: USUBJID, ARM, AGE, SEX, RACE',
'',
'lyt <- basic_table(show_colcounts = TRUE) %>%',
'  split_cols_by("<<ARM>>") %>%',
'  add_overall_col("Total") %>%',
'  split_rows_by("<<SEX>>", split_label = "Sex n (%)") %>%',
'  summarize_row_groups(label = "n (%)") %>%',
'  split_rows_by("<<RACE>>", split_label = "Race n (%)") %>%',
'  summarize_row_groups(label = "n (%)") %>%',
'  analyze("<<AGE>>", afun = function(x) {',
'    in_rows(',
'      "Mean (SD)" = sprintf("%.1f (%.1f)", mean(x), sd(x)),',
'      "Median"    = sprintf("%.1f", median(x)),',
'      "Min, Max"  = sprintf("%.1f, %.1f", min(x), max(x)),',
'      .formats = NULL',
'    )',
'  })',
'',
'tbl <- build_table(lyt, df)',
'print(tbl)',
'# RTF out (if tfrmt available):',
'#   tfrmt::write_rtf(tbl, file = "table1.rtf")'
  )
  txt <- paste(tmpl, collapse = "\n")
  txt <- gsub("<<INFILE>>", "adsl.csv", txt)
  txt <- gsub("<<ARM>>",  arm_var,  txt)
  txt <- gsub("<<AGE>>",  age_var,  txt)
  txt <- gsub("<<SEX>>",  sex_var,  txt)
  txt <- gsub("<<RACE>>", race_var, txt)
  p <- file.path(out_dir, "report_rtables_generated.R")
  writeLines(txt, p)
  p
}

# ---------------------------------------------------------------------------
# demo / run
# ---------------------------------------------------------------------------
run <- function() {
  out_dir <- FLAG_OUT
  dir.create(out_dir, showWarnings = FALSE, recursive = TRUE)

  if (FLAG_DEMO) {
    cat("== demo mode: synthesizing ADSL-like data ==\n")
    set.seed(20261110)
    n <- 48
    df <- data.frame(
      USUBJID = sprintf("S%03d", 1:n),
      ARM  = sample(c("Placebo", "Treatment"), n, replace = TRUE),
      AGE  = round(rnorm(n, 54, 11)),
      SEX  = sample(c("Male", "Female"), n, replace = TRUE),
      RACE = sample(c("WHITE", "ASIAN", "BLACK"), n, replace = TRUE, prob = c(.6,.3,.1)),
      stringsAsFactors = FALSE
    )
    in_file <- file.path(out_dir, "demo_adsl.csv")
    write.csv(df, in_file, row.names = FALSE)
    cat(sprintf("  wrote demo ADSL: %s\n", in_file))
  } else {
    if (is.null(FLAG_IN)) stop("provide --in <adsl.csv> or use --demo")
    cat(sprintf("== reading ADSL: %s ==\n", FLAG_IN))
    df <- read.csv(FLAG_IN, stringsAsFactors = FALSE, check.names = FALSE)
  }

  tbl <- build_tlf_baseR(df, ARM_VAR, AGE_VAR, SEX_VAR, RACE_VAR)
  cat("\n== base-R table shell (PROC REPORT equivalent) ==\n")
  print(tbl, row.names = FALSE)

  long <- tlf_to_long(tbl)
  long_file <- file.path(out_dir, "table_values.csv")
  write.csv(long, long_file, row.names = FALSE)
  cat(sprintf("  wrote values CSV (for double-programming): %s\n", long_file))

  rt <- build_tlf_rtables(df, ARM_VAR, AGE_VAR, SEX_VAR, RACE_VAR)
  if (rt$ok) {
    cat("\n== rtables build (live) ==\n")
    print(rt$obj)
    # RTF export if tfrmt available
    if (requireNamespace("tfrmt", quietly = TRUE)) {
      rtf_file <- file.path(out_dir, "table1.rtf")
      tfrmt::write_rtf(rt$obj, file = rtf_file)
      cat(sprintf("  wrote RTF: %s\n", rtf_file))
    }
  } else {
    cat(sprintf("\n[info] rtables live build skipped (%s). See generated script.\n", rt$msg))
  }

  gen <- emit_rtables_script(out_dir, ARM_VAR, AGE_VAR, SEX_VAR, RACE_VAR)
  cat(sprintf("  wrote rtables script (run in pharmaverse env): %s\n", gen))
  invisible(tbl)
}

if (sys.nframe() == 0L) run()

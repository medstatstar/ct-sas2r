# format_cntout_to_metacore.R
# ---------------------------------------------------------------------------
# PROC FORMAT CNTOUT=  ->  metacore-compatible Controlled Terminology (CT).
#
# Implements conversion_contract.md  §1 R1-R9 (format / label / CT migration):
#   R1  keep label/format attributes (we read what CNTOUT exposes)
#   R2  consume CNTOUT= dataset/CSV, NOT the binary .sas7bcat (no binary reader needed)
#   R3  decode map is metadata; factorize only when classification semantics needed
#   R6  CDISC CT is the source of truth -> output is metacore-ready, validated elsewhere
#   R8  SAS 28-state missing (. .A-.Z) must NOT collapse to a single NA
#   R9  range/multi/overlap formats -> explicit cutpoints + HITL flag, never naive lookup
#
# Design: base-R core (always runs). If `metacore` is installed, an optional
#         metacore object is built and saved (.rds). If not, a tidy CT CSV is
#         produced that metacore::import_ct()/read_ct() can consume later.
#
# Usage:
#   Rscript format_cntout_to_metacore.R --demo
#   Rscript format_cntout_to_metacore.R --in cntout.csv --out ./out
# ---------------------------------------------------------------------------

`%||%` <- function(a, b) if (is.null(a)) b else a

suppressWarnings({
  # ---- tiny arg parser (consistent with sibling scripts) ----
  args <- commandArgs(trailingOnly = TRUE)
  get_arg <- function(flag, default = NULL) {
    i <- which(args == flag)
    if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else default
  }
  FLAG_DEMO <- "--demo" %in% args
  FLAG_IN   <- get_arg("--in")
  FLAG_OUT  <- get_arg("--out", ".")
})

# ---------------------------------------------------------------------------
# Core conversion (pure base R)
# ---------------------------------------------------------------------------
cntout_to_ct <- function(cnt, verbose = TRUE) {
  # tolerate common CNTOUT column spellings
  nm <- tolower(names(cnt))
  pick <- function(...) {
    for (cand in list(...)) {
      j <- which(nm == tolower(cand))[1]
      if (!is.na(j)) return(cnt[[j]])
    }
    NULL
  }
  fmtname <- pick("fmtname") %||% stop("CNTOUT missing FMTNAME")
  start   <- pick("start")
  end     <- pick("end")
  label   <- pick("label")
  type    <- pick("type", "fmt_type")   # C / N
  hlo     <- pick("hlo")                # H/L/O/M hints
  if (is.null(start))  start <- rep("", nrow(cnt))
  if (is.null(end))    end   <- start
  if (is.null(label))  label <- rep("", nrow(cnt))
  if (is.null(type))   type  <- rep("C", nrow(cnt))
  if (is.null(hlo))    hlo   <- rep("", nrow(cnt))

  # Branch-safe range endpoints. ifelse() evaluates BOTH branches for every row,
  # so we must NOT coerce the whole column to numeric when some formats are
  # character (that is what produced "NAs introduced by coercion" noise).
  is_num     <- tolower(type) == "n"
  range_low  <- character(nrow(cnt)); range_high <- character(nrow(cnt))
  if (any(is_num)) {
    range_low[is_num]  <- as.character(pmin(as.numeric(start[is_num]), as.numeric(end[is_num])))
    range_high[is_num] <- as.character(pmax(as.numeric(start[is_num]), as.numeric(end[is_num])))
  }
  if (any(!is_num)) {
    range_low[!is_num]  <- as.character(pmin(as.character(start[!is_num]), as.character(end[!is_num])))
    range_high[!is_num] <- as.character(pmax(as.character(start[!is_num]), as.character(end[!is_num])))
  }
  out <- data.frame(
    fmtname    = as.character(fmtname),
    code       = as.character(start),
    decode     = as.character(label),
    type       = as.character(type),
    is_range   = as.character(start) != as.character(end),
    range_low  = range_low,
    range_high = range_high,
    is_missing = grepl("^\\.", as.character(start)) | grepl("M", as.character(hlo)),
    hlo        = as.character(hlo),
    stringsAsFactors = FALSE
  )

  n_range   <- sum(out$is_range)
  n_missing <- sum(out$is_missing)
  if (verbose) {
    cat(sprintf("  formats parsed : %d rows across %d format(s)\n",
                nrow(out), length(unique(out$fmtname))))
    cat(sprintf("  range formats  : %d (require explicit cutpoints -> HITL)\n", n_range))
    cat(sprintf("  missing states : %d (kept distinct, NOT collapsed to NA)\n", n_missing))
  }
  out
}

# Build a 2-column decode map for *value* (non-range, non-missing) formats,
# suitable for joining onto analysis data.
decode_map <- function(ct) {
  v <- ct[!ct$is_range & !ct$is_missing, c("fmtname", "code", "decode")]
  names(v) <- c("fmtname", "code", "decode")
  v
}

# ---------------------------------------------------------------------------
# Optional metacore build (guarded)
# ---------------------------------------------------------------------------
maybe_build_metacore <- function(ct, out_dir) {
  if (!requireNamespace("metacore", quietly = TRUE)) {
    cat("  [info] `metacore` not installed -> wrote tidy CT CSV only.\n")
    cat("          Install with: install.packages('metacore') (or renv).\n")
    return(invisible(NULL))
  }
  cat("  [info] `metacore` detected -> building codelist + metacore object.\n")
  # metacore CT lives in the `codelist` arg: a tibble(code_id, name, type, codes).
  # Encode only VALUE-level formats (non-range, non-missing); range/missing
  # formats need explicit cutpoints (HITL) and are kept in the tidy CT CSV.
  v <- ct[!ct$is_range & !ct$is_missing, , drop = FALSE]
  if (nrow(v) == 0) {
    cat("  [info] no value-level formats to encode; saving tidy CT .rds instead.\n")
    saveRDS(ct, file.path(out_dir, "controlled_terminology.rds"))
    return(invisible(NULL))
  }
  codes_list <- lapply(split(v, v$fmtname), function(d) {
    data.frame(code = d$code, decode = d$decode, stringsAsFactors = FALSE)
  })
  type_map <- setNames(tolower(v$type), v$fmtname)
  codelist <- tibble::tibble(
    code_id = names(codes_list),
    name    = names(codes_list),
    type    = ifelse(type_map[names(codes_list)] == "n", "numeric", "character"),
    codes   = codes_list
  )
  res <- tryCatch(suppressWarnings(metacore::metacore(codelist = codelist)), error = function(e) e)
  if (inherits(res, "error")) {
    cat(sprintf("  [warn] metacore build failed (%s); saved tidy CT .rds.\n",
                conditionMessage(res)))
    saveRDS(ct, file.path(out_dir, "controlled_terminology.rds"))
  } else {
    saveRDS(res, file.path(out_dir, "ct_metacore.rds"))
    cat(sprintf("  wrote: %s\n", file.path(out_dir, "ct_metacore.rds")))
  }
  invisible(res)
}

# ---------------------------------------------------------------------------
# Demo / run
# ---------------------------------------------------------------------------
run <- function() {
  out_dir <- FLAG_OUT
  dir.create(out_dir, showWarnings = FALSE, recursive = TRUE)

  if (FLAG_DEMO) {
    cat("== demo mode: synthesizing a SAS CNTOUT= extract ==\n")
    cnt <- data.frame(
      FMTNAME = c("SEXF","SEXF","AGEGRP","AGEGRP","AGEGRP","MISSF","MISSF","MISSF"),
      TYPE    = c("C","C","N","N","N","C","C","C"),
      START   = c("1","2","0","18","65",".",".A",".B"),
      END     = c("1","2","17","64","120",".",".A",".B"),
      LABEL   = c("Male","Female","0-17","18-64","65+","Missing","Not Assessed","Invalid"),
      HLO     = c("","","","","","M","",""),
      stringsAsFactors = FALSE
    )
    in_file <- file.path(out_dir, "demo_cntout.csv")
    write.csv(cnt, in_file, row.names = FALSE)
    cat(sprintf("  wrote demo CNTOUT: %s\n", in_file))
  } else {
    if (is.null(FLAG_IN)) stop("provide --in <cntout.csv> or use --demo")
    cat(sprintf("== reading CNTOUT: %s ==\n", FLAG_IN))
    cnt <- read.csv(FLAG_IN, stringsAsFactors = FALSE, check.names = FALSE)
  }

  ct <- cntout_to_ct(cnt)
  ct_file <- file.path(out_dir, "controlled_terminology.csv")
  write.csv(ct, ct_file, row.names = FALSE)
  cat(sprintf("  wrote CT table : %s\n", ct_file))

  dm <- decode_map(ct)
  dm_file <- file.path(out_dir, "decode_map.csv")
  write.csv(dm, dm_file, row.names = FALSE)
  cat(sprintf("  wrote decode map: %s\n", dm_file))

  maybe_build_metacore(ct, out_dir)

  cat("\n== controlled_terminology.csv (head) ==\n")
  print(head(ct, 10))
  invisible(ct)
}

# allow `source()` without auto-running
if (sys.nframe() == 0L) {
  run()
}

# macro_scan.R -- ct-sas2r U6 隐式规则恢复 · 静态扫描（static scan, R1）.
# ---------------------------------------------------------------------------
# Implements migration_playbook.md "隐式规则恢复" step R1:
#   extract macro signature / parameters / called macros / comments, build a
#   call graph. This is the AUTOMATABLE half; intent recovery (R2) and rule
#   explicitization (R3) remain human analysis (HITL) -- they are the longest
#   part and need domain judgement, so this script only surfaces the facts.
#
# Outputs:
#   <out>_inventory.csv  : macro, params, n_calls, calls, n_lines, has_doc
#   <call graph>         : <out>_callgraph.csv (from_macro, to_macro)
#   summary to stdout
#
# Usage:
#   Rscript macro_scan.R --dir <sas_macro_dir> --out macro_scan
#   Rscript macro_scan.R --in mymacros.sas --out macro_scan
#   Rscript macro_scan.R --demo
# ---------------------------------------------------------------------------

`%||%` <- function(a, b) if (is.null(a) || is.na(a) || a == "") b else a

args <- commandArgs(trailingOnly = TRUE)
get_arg <- function(flag, default = NULL) {
  i <- which(args == flag)
  if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else default
}
FLAG_DEMO <- "--demo" %in% args
IN_FILE    <- get_arg("--in")
DIR        <- get_arg("--dir")
OUT_BASE   <- get_arg("--out", "macro_scan")

MACRO_DEF_RE <- "^\\s*%MACRO\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*(\\(([^)]*)\\))?"
MEND_RE      <- "^\\s*%MEND"
MACRO_CALL_RE <- "%([A-Za-z_][A-Za-z0-9_]*)\\s*\\("

parse_macros <- function(lines) {
  # locate %macro ... %mend blocks (naive but adequate for inventory)
  start_idx <- grep(MACRO_DEF_RE, lines, ignore.case = TRUE)
  macros <- list()
  for (s in start_idx) {
    m <- regexpr(MACRO_DEF_RE, lines[s], ignore.case = TRUE)
    name <- regmatches(lines[s], m)[1]
    name <- sub("^%MACRO\\s+", "", name, ignore.case = TRUE)
    params <- regmatches(lines[s], regexec(MACRO_DEF_RE, lines[s], ignore.case = TRUE))[[1]][3]
    params <- if (is.na(params) || params == "") character(0)
               else trimws(strsplit(gsub("[()]", "", params), "[/,]")[[1]])
    # find matching %mend (next %mend after this %macro)
    mend_idx <- which(grepl(MEND_RE, lines, ignore.case = TRUE))
    mend_idx <- mend_idx[mend_idx > s]
    e <- if (length(mend_idx)) mend_idx[1] else length(lines)
    body <- lines[(s+1):(e-1)]
    # called macros (exclude the definition name itself)
    calls <- regmatches(paste(body, collapse = "\n"),
                        gregexpr(MACRO_CALL_RE, paste(body, collapse = "\n"), ignore.case = TRUE))
    calls <- unique(unlist(calls))
    calls <- sub("^%", "", calls)
    calls <- setdiff(calls, name)
    has_doc <- any(grepl("/\\*", lines[(s-1):s]) | grepl("^\\s*\\*\\s", lines[(s+1):e]))
    macros[[name]] <- list(name = name, params = params, calls = calls,
                           n_lines = max(e - s - 1, 0), has_doc = has_doc)
  }
  macros
}

run <- function() {
  if (FLAG_DEMO) {
    cat("== demo mode: synthesizing a 3-macro library ==\n")
    tmp <- tempfile("ms_"); dir.create(tmp, showWarnings = FALSE)
    writeLines(c(
      "%macro std(var); proc means data=&var; run; %mend std;",
      "%macro util(ds); %std(&ds); %report(&ds); run; %mend util;",
      "%macro report(ds); proc print data=&ds; run; %mend report;"),
      file.path(tmp, "mylib.sas"))
    DIR <<- tmp
  } else {
    if (is.null(IN_FILE) && is.null(DIR))
      stop("provide --in <file.sas> or --dir <macro_dir>")
  }

  files <- if (!is.null(IN_FILE)) IN_FILE
           else list.files(DIR, pattern = "\\.sas$", full.names = TRUE, ignore.case = TRUE)
  if (!length(files)) stop("no .sas files found")

  all_macros <- list()
  for (f in files) {
    lines <- tryCatch(readLines(f, warn = FALSE), error = function(e) character(0))
    ms <- parse_macros(lines)
    for (nm in names(ms)) { ms[[nm]]$source_file <- basename(f); all_macros[[nm]] <- ms[[nm]] }
  }
  if (!length(all_macros)) { cat("No %macro definitions found.\n"); quit(status = 0) }

  inv <- data.frame(
    macro = sapply(all_macros, `[[`, "name"),
    params = sapply(all_macros, function(m) paste(m$params, collapse = "|")),
    n_params = sapply(all_macros, function(m) length(m$params)),
    n_calls = sapply(all_macros, function(m) length(m$calls)),
    calls = sapply(all_macros, function(m) paste(m$calls, collapse = "|")),
    n_lines = sapply(all_macros, function(m) m$n_lines),
    has_doc = sapply(all_macros, function(m) m$has_doc),
    source_file = sapply(all_macros, `[[`, "source_file"),
    stringsAsFactors = FALSE)
  write.csv(inv, paste0(OUT_BASE, "_inventory.csv"), row.names = FALSE)

  edges <- do.call(rbind, lapply(all_macros, function(m) {
    if (!length(m$calls)) return(NULL)
    data.frame(from_macro = m$name, to_macro = m$calls, stringsAsFactors = FALSE)
  }))
  if (is.null(edges)) edges <- data.frame(from_macro = character(), to_macro = character())
  write.csv(edges, paste0(OUT_BASE, "_callgraph.csv"), row.names = FALSE)

  cat(sprintf("\n== U6 macro scan: %d macro(s) across %d file(s) ==\n",
              nrow(inv), length(unique(inv$source_file))))
  cat(sprintf("  wrote inventory : %s\n", paste0(OUT_BASE, "_inventory.csv")))
  cat(sprintf("  wrote callgraph : %s\n", paste0(OUT_BASE, "_callgraph.csv")))
  cat("== HITL handoff (R2 intent recovery / R3 rule explicitization) ==\n")
  cat("  For each macro above, write WHAT it computes and WHY (business rule),\n")
  cat("  then turn implicit rules into named R functions + unit tests.\n")
  cat("  Ambiguous intent -> stop and ask (ct-base 22.1); never guess.\n")
  invisible(inv)
}

if (sys.nframe() == 0L) run()

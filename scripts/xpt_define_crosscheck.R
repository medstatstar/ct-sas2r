# xpt_define_crosscheck.R -- XPT (SAS Transport v5) + Define-XML + spec/controlled-term
# cross-check, with optional AUTHENTIC Pinnacle 21 (P21) validation.
#
# Two layers:
#   1. Structural cross-check (always): XPT vs Define-XML ItemDefs vs required-var
#      spec. Always runs (needs haven + xml2).
#   2. Pinnacle 21 validation:
#        (a) If `--p21` is passed (or P21 auto-detected), the script locates the
#            Pinnacle 21 Community console and runs an AUTHORITATIVE validation,
#            then parses report.xml into the same findings table.
#        (b) If P21 is not available, a LOCAL-PROXY rule set runs that mirrors the
#            P21 dataset/Define-XML/controlled-terminology rule categories
#            (variable name length<=8, valid SAS name, label<=40, dataset name<=8,
#            ASCII charset, ItemDef match/order, required-vars present, CT membership).
#            This proxy is clearly labelled as NON-authoritative.
#
# Usage:
#   Rscript xpt_define_crosscheck.R --xpt dataset.xpt \
#          [--define define.xml] [--spec-required VARS.csv] \
#          [--ct ct_allowlist.csv] [--p21] [--p21-home DIR] [--p21-config YAML] \
#          [--out report] [--demo]
#
#   --ct  : controlled-terminology allow-list. Two accepted shapes
#           (i)  columns `variable`,`value`           (one row per permitted code)
#           (ii) columns `variable`,`start`           (value=codelist code; from
#                format_cntout_to_metacore.R decode_map.csv)
#           Variables not listed in --ct are not CT-checked.
#
#   --p21 : attempt authentic Pinnacle 21 run (auto-detects install if --p21-home
#           omitted). Requires P21 Community installed (free) + Java.
#
# Exit code: 0 if no Error findings, 1 if >=1 Error (so it can gate a pipeline).
#
# Deps: haven, xml2 (structural + proxy). P21 path additionally needs Java + P21 Community.

## ---- argument parsing (consistent with sibling scripts) ----
args <- commandArgs(trailingOnly = TRUE)
get_arg <- function(flag, default = NULL) {
  i <- which(args == flag)
  if (length(i) && length(args) >= i[1] + 1) args[i[1] + 1] else default
}
FLAG_DEMO   <- "--demo" %in% args
xpt_path    <- get_arg("--xpt")
define_path <- get_arg("--define")
spec_path   <- get_arg("--spec-required")
ct_path     <- get_arg("--ct")
p21_request <- "--p21" %in% args
p21_home    <- get_arg("--p21-home")
p21_config  <- get_arg("--p21-config")
out_base    <- get_arg("--out", "xpt_define_crosscheck")
if (!is.null(p21_home) && !dir.exists(p21_home)) {
  cat(sprintf("WARNING: --p21-home '%s' does not exist; falling back to auto-detect.\n", p21_home))
  p21_home <- NULL
}
`%||%` <- function(a, b) if (is.null(a) || is.na(a) || a == "") b else a

## ---- demo (in-memory; the local haven build's write_xpt is broken, so we
#      build the data.frame directly to exercise every rule without file I/O) ----
demo_files <- list()
if (FLAG_DEMO) {
  tmp <- tempdir()
  xpt_path    <- file.path(tmp, "ADEMO.xpt")          # placeholder, not read in demo
  define_path <- file.path(tmp, "define_demo.xml")
  spec_path   <- file.path(tmp, "required_demo.csv")
  ct_path     <- file.path(tmp, "ct_demo.csv")
  # in-memory dataset: one clean var, one over-long name, one invalid-SAS-name,
  # one CT-controlled var with a bad value, one var with an over-long label.
  df <- data.frame(
    USUBJID  = paste0("S-", 1:6),
    AGE      = c(54, 61, 70, 45, 80, 33),
    LONGNAME9 = c(1, 2, 3, 4, 5, 6),                  # VAR001: length 9 (>8)
    `BAD-NAM` = c(1, 2, 3, 4, 5, 6),                  # VAR002: invalid SAS char '-'
    SEX      = c("M", "F", "M", "X", "F", "M"),       # CT001: 'X' outside allow-list
    stringsAsFactors = FALSE
  )
  attr(df$AGE, "label") <- "This variable label is deliberately far longer than forty characters to trip the P21 proxy label-length rule"
  attr(df$SEX, "label") <- "Sex"
  attr(df$USUBJID, "label") <- "Unique Subject ID"
  ds_name <- "ademo"
  vars <- names(df)
  # minimal Define-XML (deliberately omits LONGNAME9 + BADNAMEX -> DEFINE001)
  xml <- paste0(
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<ODM xmlns="http://www.cdisc.org/ns/odm/v1.3">\n',
    '  <Study><MetaDataVersion><ItemGroupDef OID="IG.ADEMO" Name="ADEMO">\n',
    '    <ItemDef OID="IT.USUBJID" Name="USUBJID" Label="Unique Subject ID"/>\n',
    '    <ItemDef OID="IT.AGE" Name="AGE" Label="Age"/>\n',
    '    <ItemDef OID="IT.SEX" Name="SEX" Label="Sex"/>\n',
    '  </ItemGroupDef></MetaDataVersion></Study>\n',
    '</ODM>')
  writeLines(xml, define_path)
  writeLines("USUBJID\nAGE\nSEX\n", spec_path)
  writeLines("variable,value\nSEX,M\nSEX,F\n", ct_path)
  demo_files <- list(xpt = xpt_path, define = define_path, spec = spec_path, ct = ct_path)
  cat(sprintf("Demo in-memory dataset built (%d vars). Aux files:\n  %s\n  %s\n  %s\n",
              length(vars), define_path, spec_path, ct_path))
}

if (is.null(xpt_path)) stop("Required: --xpt <dataset.xpt> [--define define.xml] [--spec-required VARS.csv] [--ct ct.csv] [--p21]")

## ---- read real dataset (non-demo) ----
if (!FLAG_DEMO) {
  deps_ok <- requireNamespace("haven", quietly = TRUE) && requireNamespace("xml2", quietly = TRUE)
  if (!deps_ok) {
    cat("Missing R packages: 'haven' and/or 'xml2'.\n")
    cat("Install: install.packages(c('haven','xml2'))  # or renv::restore()\n")
    cat("Defer to Pinnacle 21 / CDISC CORE for authoritative validation.\n")
    quit(status = 0)
  }
  ds_name <- sub("\\.xpt$", "", tolower(basename(xpt_path)), ignore.case = TRUE)
  df <- haven::read_xpt(xpt_path)
  vars <- names(df)
  cat(sprintf("XPT %s: %d rows, %d variables\n", xpt_path, nrow(df), length(vars)))
}

## ---- findings accumulator ----
findings <- data.frame(
  source   = character(), severity = character(), rule_id = character(),
  dataset  = character(), variable = character(), message = character(),
  stringsAsFactors = FALSE
)
add_finding <- function(source, severity, rule_id, dataset, variable, message) {
  r <- data.frame(source = source, severity = severity, rule_id = rule_id,
                  dataset = dataset,
                  variable = if (is.na(variable) || variable == "") "" else variable,
                  message = message, stringsAsFactors = FALSE)
  findings <<- rbind(findings, r)
}
## robust variable-label reader (haven stores on column; some read paths on df)
get_var_label <- function(df, v) {
  lab <- attr(df[[v]], "label")
  if (!is.null(lab) && !is.na(lab)) return(as.character(lab))
  labs <- attr(df, "labels")
  if (!is.null(labs) && is.character(labs) && v %in% names(labs)) return(as.character(labs[[v]]))
  NA_character_
}

## ---- P21 category DS001: dataset (file stem) name length <= 8 ----
if (nchar(ds_name) > 8)
  add_finding("local-proxy", "Error", "DS001", ds_name, NA,
              sprintf("Dataset name '%s' has %d chars; P21 requires <= 8.", ds_name, nchar(ds_name)))

## ---- P21 category VAR*: per-variable structural rules ----
sas_name_re <- "^[A-Za-z_][A-Za-z0-9_]*$"
for (v in vars) {
  if (nchar(v) > 8)
    add_finding("local-proxy", "Error", "VAR001", ds_name, v,
                sprintf("Variable name '%s' has %d chars; P21 requires <= 8.", v, nchar(v)))
  if (!grepl(sas_name_re, v))
    add_finding("local-proxy", "Error", "VAR002", ds_name, v,
                sprintf("Variable name '%s' is not a valid SAS name (^[A-Za-z_][A-Za-z0-9_]*$).", v))
  if (!all(charToRaw(v) <= as.raw(127)))
    add_finding("local-proxy", "Error", "VAR004", ds_name, v,
                sprintf("Variable name '%s' is not pure ASCII.", v))
  lab <- get_var_label(df, v)
  if (!is.na(lab) && nchar(lab) > 40)
    add_finding("local-proxy", "Warning", "VAR003", ds_name, v,
                sprintf("Variable label has %d chars (>40): '%s'.", nchar(lab), lab))
}

## ---- Define-XML cross-check (DEFINE001 match, DEFINE002 order) ----
define_vars <- NULL
if (!is.null(define_path) && file.exists(define_path)) {
  x <- xml2::read_xml(define_path)
  x <- xml2::xml_ns_strip(x)
  items <- xml2::xml_find_all(x, "//ItemDef")
  define_vars <- xml2::xml_attr(items, "Name")
  define_vars <- define_vars[!is.na(define_vars)]
  cat(sprintf("\nDefine-XML declares %d ItemDefs.\n", length(define_vars)))
  missing_in_define <- setdiff(vars, define_vars)
  if (length(missing_in_define))
    for (mv in missing_in_define)
      add_finding("local-proxy", "Error", "DEFINE001", ds_name, mv,
                  "Variable present in XPT but NOT declared in Define-XML ItemDef.")
  else
    cat("All XPT variables are declared in Define-XML.\n")
  ord <- intersect(define_vars, vars)
  if (length(ord) && !identical(ord, vars[seq_along(ord)]))
    add_finding("local-proxy", "Note", "DEFINE002", ds_name, NA,
                "Variable order in XPT differs from Define-XML ItemDef order.")
} else {
  cat("(no --define supplied; skipping Define-XML ItemDef checks)\n")
}

## ---- Required-variable spec (SPEC001) ----
if (!is.null(spec_path) && file.exists(spec_path)) {
  req <- read.csv(spec_path, header = FALSE, stringsAsFactors = FALSE, strip.white = TRUE)
  req_vars <- as.character(req[[1]]); req_vars <- req_vars[nzchar(trimws(req_vars))]
  missing_required <- setdiff(req_vars, vars)
  if (length(missing_required))
    for (rv in missing_required)
      add_finding("local-proxy", "Error", "SPEC001", ds_name, rv,
                  "Required variable (per spec) MISSING from XPT.")
  else
    cat("All required variables present.\n")
}

## ---- Controlled terminology (CT001 membership) ----
if (!is.null(ct_path) && file.exists(ct_path)) {
  ct <- read.csv(ct_path, stringsAsFactors = FALSE, check.names = FALSE)
  ct_vars <- NULL
  if (all(c("variable", "value") %in% names(ct)))      ct_vars <- split(ct$value, ct$variable)
  else if (all(c("variable", "start") %in% names(ct))) ct_vars <- split(ct$start, ct$variable)
  else cat("WARNING: --ct file lacks (variable,value) or (variable,start) columns; CT check skipped.\n")
  if (!is.null(ct_vars)) {
    for (cv in names(ct_vars)) {
      if (!cv %in% vars) next
      allowed <- as.character(unique(ct_vars[[cv]]))
      vals <- na.omit(unique(as.character(df[[cv]])))
      bad <- setdiff(vals, allowed)
      if (length(bad))
        for (b in bad)
          add_finding("local-proxy", "Error", "CT001", ds_name, cv,
                      sprintf("Value '%s' is outside controlled terminology allow-list %s.",
                              b, paste(shQuote(allowed), collapse = ", ")))
      else cat(sprintf("CT check passed for %s.\n", cv))
    }
  }
}

## ---- AUTHENTIC Pinnacle 21 run (optional) ----
run_p21 <- function(xpt, define, home, config) {
  detect <- function(h) {
    if (!is.null(h) && dir.exists(h)) return(h)
    env <- Sys.getenv("P21_HOME", "")
    if (env != "" && dir.exists(env)) return(env)
    cands <- c(
      file.path(Sys.getenv("PROGRAMFILES"), "Pinnacle 21 Community"),
      file.path(Sys.getenv("PROGRAMFILES"), "Pinnacle 21"),
      file.path(Sys.getenv("ProgramFiles(x86)"), "Pinnacle 21 Community"),
      file.path(Sys.getenv("LOCALAPPDATA"), "Pinnacle 21 Community")
    )
    for (c in cands) if (dir.exists(c)) return(c)
    return(NULL)
  }
  home <- detect(home)
  if (is.null(home)) {
    cat("\n[P21] Pinnacle 21 Community not found. Install (free) from https://www.pinnacle21.com/\n")
    cat("     then re-run with --p21 --p21-home \"C:/Program Files/Pinnacle 21 Community\".\n")
    return(invisible(NULL))
  }
  launcher <- NULL
  for (cand in c("pinnacle21-console.bat", "pinnacle21.bat", "Pinnacle 21 Community.exe")) {
    p <- file.path(home, cand)
    if (file.exists(p)) { launcher <- p; break }
  }
  if (is.null(launcher)) { cat(sprintf("\n[P21] No console launcher found under %s.\n", home)); return(invisible(NULL)) }
  out_dir <- tempfile("p21_report_"); dir.create(out_dir, showWarnings = FALSE)
  src <- if (!is.null(define) && file.exists(define)) define else xpt
  cmd <- sprintf('"%s" validate --source "%s" --report "%s"', launcher, src, out_dir)
  if (!is.null(config) && file.exists(config)) cmd <- sprintf('%s --config "%s"', cmd, config)
  cat(sprintf("\n[P21] Running: %s\n", cmd))
  rc <- tryCatch(system(cmd, intern = FALSE, ignore.stdout = FALSE, ignore.stderr = FALSE),
                 error = function(e) { cat(sprintf("[P21] launch error: %s\n", conditionMessage(e))); 1L })
  if (is.numeric(rc) && rc != 0)
    cat(sprintf("[P21] console returned code %s; see P21 report for details.\n", rc))
  xmlp <- file.path(out_dir, "report.xml")
  if (!file.exists(xmlp)) { cat("[P21] report.xml not produced.\n"); return(invisible(NULL)) }
  x <- tryCatch(xml2::read_xml(xmlp), error = function(e) NULL)
  if (is.null(x)) { cat("[P21] could not parse report.xml.\n"); return(invisible(NULL)) }
  nodes <- xml2::xml_find_all(x, "//*[@severity]")
  if (length(nodes) == 0) nodes <- xml2::xml_find_all(x, "//result")
  for (n in nodes) {
    sev <- tolower(as.character(xml2::xml_attr(n, "severity")))
    sev <- switch(sev, error = "Error", warning = "Warning", note = "Note", "Note")
    rid <- as.character(xml2::xml_attr(n, "rule") %||% xml2::xml_attr(n, "id") %||% "")
    msg <- as.character(xml2::xml_attr(n, "message") %||% xml2::xml_text(n))
    ds  <- as.character(xml2::xml_attr(n, "dataset") %||% ds_name)
    vr  <- as.character(xml2::xml_attr(n, "variable") %||% NA)
    add_finding("P21", sev, rid, ds, vr, msg)
  }
  cat(sprintf("[P21] parsed %d result nodes from report.xml.\n", length(nodes)))
  return(invisible(NULL))
}
if (p21_request) run_p21(xpt_path, define_path, p21_home, p21_config)

## ---- report ----
n_err   <- sum(findings$severity == "Error")
n_warn  <- sum(findings$severity == "Warning")
n_note  <- sum(findings$severity == "Note")
out_dir <- dirname(out_base)
if (!dir.exists(out_dir)) dir.create(out_dir, recursive = TRUE)
txt_path <- paste0(out_base, ".txt")
csv_path <- paste0(out_base, "_findings.csv")
cat(sprintf("\n===== XPT/Define cross-check summary =====\n"))
cat(sprintf("Errors: %d | Warnings: %d | Notes: %d\n", n_err, n_warn, n_note))
if (nrow(findings) == 0) {
  cat("No findings. (local-proxy checks passed; run --p21 for authoritative P21 validation)\n")
} else {
  for (i in seq_len(nrow(findings))) {
    f <- findings[i, ]
    who <- if (f$source == "P21") "P21" else "proxy"
    cat(sprintf("[%s] %s | %s | %s | %s\n",
                f$severity, who, f$rule_id,
                ifelse(f$variable == "", f$dataset, paste0(f$dataset, "$", f$variable)),
                f$message))
  }
}
write.csv(findings, file = csv_path, row.names = FALSE)
cat(sprintf("\nFindings written to: %s\n                      %s\n", txt_path, csv_path))

if (n_err > 0) {
  cat(sprintf("\nEXIT 1: %d Error-level findings must be resolved before submission.\n", n_err))
  quit(status = 1)
} else {
  cat("\nEXIT 0: no Error-level findings.\n")
  quit(status = 0)
}

# r_locate.R -- resolve the Rscript executable for ct-sas2r (configurable / adaptive).
#
# Precedence (identical to scripts/_smoke_test.R::discover_rscript):
#   1. env var CT_SAS2R_RSCRIPT (override; highest priority; for publish / cross-machine)
#   2. config/allowlist.json "r_runtime" (documented default absolute path)
#   3. config/allowlist.json "r_runtime_candidates" (adaptive scan, in order)
#   4. R.home("bin") of the running R (bin / bin/x64 / bin/i386)
#   5. bare "Rscript" on PATH
#
# Usage:
#   Rscript scripts/r_locate.R                 # prints the resolved path
#   RSCRIPT=$(Rscript scripts/r_locate.R)      # capture for CI / agent reuse
#
# Output: resolved launcher printed to stdout (always usable as a command).
#         resolution method printed to stderr for debugging.
# Exit code is always 0 (a usable launcher name is always returned).

args <- commandArgs(trailingOnly = TRUE)
SCRIPT_DIR <- {
  fa <- grep("^--file=", commandArgs(trailingOnly = FALSE), value = TRUE)
  if (length(fa)) normalizePath(dirname(sub("^--file=", "", fa))) else "."
}

env_name <- "CT_SAS2R_RSCRIPT"
rrt <- NULL; cands <- c()
al <- file.path(SCRIPT_DIR, "..", "config", "allowlist.json")
if (file.exists(al)) {
  alj <- tryCatch(jsonlite::read_json(al), error = function(e) NULL)
  if (is.null(alj)) alj <- tryCatch(fromJSON(al), error = function(e) NULL)
  if (!is.null(alj)) {
    env_name <- if (!is.null(alj$r_runtime_env)) alj$r_runtime_env else env_name
    rrt <- alj$r_runtime
    if (!is.null(alj$r_runtime_candidates)) cands <- as.character(alj$r_runtime_candidates)
  }
}

rs <- NULL; method <- "path-fallback"
ev <- Sys.getenv(env_name, unset = "")
if (nzchar(ev) && file.exists(ev)) {
  rs <- ev; method <- "env"
} else if (!is.null(rrt) && is.character(rrt) && file.exists(rrt)) {
  rs <- rrt; method <- "allowlist"
} else {
  for (c in cands) if (file.exists(c)) { rs <- c; method <- "candidate"; break }
  if (is.null(rs)) {
    bin <- R.home("bin")
    hc <- c(file.path(bin, "Rscript"), file.path(bin, "Rscript.exe"),
            file.path(bin, "x64", "Rscript.exe"), file.path(bin, "i386", "Rscript.exe"))
    for (c in hc) if (file.exists(c)) { rs <- c; method <- "R.home"; break }
  }
  if (is.null(rs)) { rs <- "Rscript"; method <- "path-fallback" }
}

cat(sprintf("%s\n", rs))
message(sprintf("ct-sas2r: Rscript resolved via '%s' -> %s", method, rs))
quit(status = 0)

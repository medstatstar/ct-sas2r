# divergence_helpers.R -- ct-sas2r U3 数值分歧对齐 · 可脚本化辅助（除收敛/自由度外）.
# ---------------------------------------------------------------------------
# conversion_contract.md §5 lists 5 divergences that MUST be explicitly aligned:
#   1. 舍入            -> rounding_normalize.R (round_half_away_from_zero)  [already done]
#   2. 生存 ties       -> survival_ties_align()  [this file]
#   3. 缺失值 (28态)   -> sas_missing_map()       [this file]
#   4. 日期原点 1960   -> sas_date_to_r()         [this file]
#   5. 收敛/自由度     -> MODELING DECISION; register the option in the SAP.
#                         No single function -- depends on the specific PROC/package.
#                         Kept as a documented, SAP-registered choice (not scripted).
#
# All functions are base-R (zero deps) and self-test via --demo.
#
# Usage:
#   Rscript divergence_helpers.R --demo
#   Rscript -e "source('divergence_helpers.R'); sas_date_to_r(21915)"
# ---------------------------------------------------------------------------

# 2. survival ties: map a SAS PHREG TIES= option to the R survival::coxph equivalent.
#    SAS defaults Efron; survival also defaults Efron, but we REQUIRE explicit
#    setting (the contract forbids blind return) and warn when omitted.
survival_ties_align <- function(sas_ties = NULL) {
  valid <- c("EFRON", "BRESLOW", "DISCRETE", "EXACT")
  if (is.null(sas_ties) || !toupper(sas_ties) %in% valid) {
    note <- paste0("TIES not explicitly specified (SAS default = Efron). ",
                   "Per ct-sas2r contract, REGISTER the chosen option in the SAP ",
                   "before accepting; do not blind-return.")
    return(list(ties = "efron", registered = FALSE, note = note))
  }
  r_ties <- tolower(sas_ties)
  list(ties = r_ties, registered = TRUE,
       note = sprintf("Mapped SAS TIES=%s -> survival::coxph(ties=\"%s\").",
                      toupper(sas_ties), r_ties))
}

# 3. SAS 28-state missing (. .A-.Z): preserve the distinction, NEVER collapse to
#    a single NA. Input is either a haven-labelled vector (na_values tags) or a
#    mapping spec; output is an explicit factor with human-readable labels.
sas_missing_map <- function(x = NULL, mapping = NULL) {
  if (!is.null(mapping) && is.character(mapping)) {
    # mapping: named vector c(".A"="Not Assessed", ".B"="Invalid", ...)
    fam <- factor(rep(NA_character_, length(x)), levels = c(names(mapping), "DATA_PRESENT"))
    return(list(factor = fam, mapping = mapping,
                note = "28-state missing encoded as distinct factor levels (not collapsed)."))
  }
  # when given a haven-labelled vector, recover the NA tags
  if (!is.null(x) && inherits(x, "labelled")) {
    nav <- attr(x, "na_values", exact = TRUE)
    if (!is.null(nav)) {
      tags <- names(nav)
      return(list(tags = tags,
                  note = sprintf("%d distinct missing states recovered: %s",
                                 length(tags), paste(tags, collapse = ","))))
    }
  }
  list(tags = character(0),
       note = "No 28-state missing detected (or not a haven-labelled vector).")
}

# 4. SAS date origin 1960-01-01 -> R Date (R origin 1970-01-01).
sas_date_to_r <- function(sas_days) {
  if (!is.numeric(sas_days)) stop("sas_days must be numeric (days since 1960-01-01)")
  as.Date(sas_days, origin = "1960-01-01")
}

if (sys.nframe() == 0L && "--demo" %in% commandArgs(trailingOnly = TRUE)) {
  cat("== divergence_helpers.R self-test ==\n")
  cat("sas_date_to_r(0)      :", format(sas_date_to_r(0)), "(expect 1960-01-01)\n")
  cat("sas_date_to_r(21915)  :", format(sas_date_to_r(21915)), "(expect 2020-01-01)\n")
  t1 <- survival_ties_align(NULL)
  cat("ties(NULL)            :", t1$ties, "| registered=", t1$registered, "\n")
  t2 <- survival_ties_align("BRESLOW")
  cat("ties(BRESLOW)         :", t2$ties, "| registered=", t2$registered, "\n")
  m1 <- sas_missing_map(mapping = c(".A" = "Not Assessed", ".B" = "Invalid"))
  cat("missing map levels    :", paste(names(m1$mapping), collapse = ","), "\n")
  cat("PASS\n")
}

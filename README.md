# ct-sas2r

SAS→R migration & equivalence hub for clinical-trial statistical programming.

Full usage, positioning, and methodology are in [SKILL.md](./SKILL.md).

## What's inside

- `references/sas_r_equivalence_catalog.md` — SAS↔R algorithm mapping (PROC→package) + known numeric divergences (rounding, survival ties, missing-value types, date origin)
- `references/validation_sop.md` — GxP IQ/OQ/PQ for open-source R (renv/container lock, double programming, Pinnacle 21 cross-check)
- `references/migration_playbook.md` — phased migration playbook + implicit-rule recovery from SAS macro libraries
- `references/conversion_contract.md` — tiered conversion contract: Tier 0/1/2 routing, per-input-type rules (datasets, functions, PROCs, DATA step, formats/CT, TLF, macros), acceptance evidence
- `scripts/` — base-R / low-dep tools:
  - `rounding_normalize.R` (SAS "round half away from zero"), `equivalence_check.R` (double-programming numeric compare)
  - `xpt_define_crosscheck.R` (XPT + Define-XML + spec/CT cross-check; optional authentic Pinnacle 21 via `--p21`)
  - `format_cntout_to_metacore.R` (PROC FORMAT `CNTOUT=` → metacore CT), `report_to_rtables.R` (PROC REPORT → rtables)
  - `dataset_validator.R` (Tier 0 dataset read audit: labels/formats preserved, type map, 28-state missing; `--ref` delegates to equivalence_check.R)
  - `_smoke_test.R` — self-test harness: `Rscript scripts/_smoke_test.R` runs every script's `--demo` + one real equivalence check, prints PASS/FAIL + exit codes.
  - `xpt_define_crosscheck.R` also supports authentic Pinnacle 21 validation via `--p21` (auto-detects the P21 Community console; falls back to a P21-style local proxy rule set DS001/VAR001-004/DEFINE001-002/SPEC001/CT001 when P21 is absent). Output: `<out>.txt` + `<out>_findings.csv`; exit 1 if any Error finding.
- `scripts/format_cntout_to_metacore.R` — PROC FORMAT `CNTOUT=` → metacore controlled-terminology (base-R core; builds metacore `codelist` object when `metacore` is installed)
- `scripts/report_to_rtables.R` — PROC REPORT demographics → rtables layout (base-R table shell always; live rtables build + emitted `report_rtables_generated.R` when `rtables` is installed)
- `config/allowlist.json` — orchestrated CT skills + shared ct-base assets

## Runtime note (sandbox · R path is configurable / adaptive)

R is **not** on the Git-Bash PATH, but the R path is **never hardcoded** — resolution
priority is:
**env `CT_SAS2R_RSCRIPT` → `config/allowlist.json` `r_runtime` (documented default) →
`r_runtime_candidates` (adaptive scan) → running R's `R.home("bin")` → bare `Rscript` on PATH**.
For publishing / cross-machine, change only the env var or allowlist — no script edits needed.

```bash
# 1) optional: override via env (preferred for publish / cross-machine)
export CT_SAS2R_RSCRIPT="C:/Program Files/R/R-4.6.1/bin/x64/Rscript.exe"

# 2) resolve the current Rscript path (handy for CI / agent reuse; scripts/r_locate.R)
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/r_locate.R

# 3) run the scripts (default R comes from allowlist r_runtime / candidates)
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/format_cntout_to_metacore.R --demo
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/report_to_rtables.R --demo
# XPT + Define-XML cross-check (P21-style proxy; --p21 to invoke authentic Pinnacle 21)
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/xpt_define_crosscheck.R --demo
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/xpt_define_crosscheck.R \
  --xpt ae.xpt --define define.xml --spec-required required_vars.csv --ct ct_allowlist.csv \
  --p21 --p21-home "C:/Program Files/Pinnacle 21 Community"
```

Optional pharmaverse packages (`metacore`, `rtables`) enable the live builds; install from a CRAN mirror, e.g. `install.packages(c("metacore","rtables"), repos="https://mirrors.tuna.tsinghua.edu.cn/CRAN/", type="win.binary")`.

See the long-term memory rule: never infer "R not installed" from `command -v Rscript` returning empty.

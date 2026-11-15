# ct-sas2r

SAS→R migration & equivalence hub for clinical-trial statistical programming.

Full positioning and methodology are in [SKILL.md](./SKILL.md).

## What it does

- **SAS↔R algorithm mapping** — which SAS PROC maps to which R package, plus the numeric divergences that actually bite in practice (rounding, survival ties, missing-value types, date origin).
- **Validation SOP for GxP** — IQ/OQ/PQ for an open-source R stack: environment lock, double programming, Pinnacle 21 cross-check.
- **Phased migration playbook** — how to move a study from SAS to R in stages, including recovering the implicit rules buried inside SAS macro libraries.
- **Tiered conversion contract** — what counts as a Tier 0 / 1 / 2 conversion, the rules for each input type (datasets, functions, simple PROCs, statistical PROCs, DATA step, formats & controlled terminology, TLFs, macros), and the acceptance evidence required for each.
- **Cross-check tooling** — XPT + Define-XML + spec / controlled-terminology cross-check (with optional authentic Pinnacle 21 validation), PROC FORMAT → controlled-terminology conversion, PROC REPORT → table-layout conversion, a dataset read audit, and an equivalence check for double programming.

## How to use it

Two ways, and you never need to remember a tool or switch name:

- **In the chat** — say what you want to migrate, e.g. 「把这段 PROC MIXED 迁到 R，并给我等价性验证」/ "migrate this DATA step to R and show me the numeric divergences", or 「帮我盘一下这个宏库的隐式规则」/ "recover the implicit rules in this macro library".
- **On the web workbench** — pick the matching view, fill in the form, and read the structured migration plan it produces.

## The workbench views

| View | What it is for |
|---|---|
| **Migration console** | The general entry point — routes your input by shape (dataset / function / simple PROC / statistical PROC / DATA step / format / TLF / macro) to Tier 0/1/2 and returns a structured migration plan. |
| **Macro migration** | `%macro` is Tier 2: inventory → static scan → intent recovery → human adjudication. Direct translation is deliberately forbidden. |
| **SDTM spec migration** | Dataset / naming-convention / controlled-terminology migration, coordinated with the SDTM skill, including XPT write-back and Define-XML cross-check. |
| **TLF migration** | `PROC REPORT/TABULATE` → `rtables/tern`, `SGPLOT` → `ggplot2`; layout fidelity always needs human review. |
| **Verification** | Ports SAS data-check programs into an R validation framework (dataset audit + double programming + Pinnacle 21 cross-check). |
| **Equivalence catalog** | The authoritative SAS↔R algorithm mapping (searchable) plus the 11 classes of core numeric divergence. |
| **Atomic units** | The U1–U8 capability cards. |
| **Overview & methodology** | Success-criteria red lines, tiering, the 11 divergence classes, and the validation SOP. |
| **History** | Every generated plan is archived automatically — searchable, sortable, deletable. |

Every view produces the same five-part structured plan: plan summary / routing & artifacts / divergence table / validation & acceptance / handover spec — copyable as Markdown and exportable as JSON.

## Safety

- **Local by default.** Migration planning runs on your own machine; no protocol or subject data is transmitted.
- **No silent translation.** Macro and DATA-step constructs that cannot be translated faithfully are flagged for human adjudication rather than guessed.
- **Nothing is claimed equivalent without evidence.** Every equivalence statement carries the check that produced it; unverified items are marked as such.

> 🌐 Other languages: [中文 README](README_zh-CN.md)

---

## Confidentiality Notice

> The CT series consists of 20+ skills, organized into **two tiers — A and B** — by "whether the input contains confidential information", providing full coverage of the new-drug clinical trial lifecycle.
>
> - **Tier A (non-confidential input)**: the input is ordinary data and involves no confidential information. Tier A skills can run after local installation or be used via the Web interface, and all Tier A skills are published openly on GitHub.
> - **Tier B (confidential input)**: the input contains clinical-trial data / protocols / CRFs that pharma sponsors must keep strictly confidential. Tier B skills can either be installed and processed locally (data never leaves your domain) or be used via the Web interface with no installation required (data is de-identified before upload), but Tier B skills themselves are not published openly. For custom / on-prem deployment needs, contact the author.
>

> 🌐 Other languages: [中文 README](README_zh-CN.md)

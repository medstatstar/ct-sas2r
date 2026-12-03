---
slug: ct-sas2r
displayName: SAS-to-R Migration Hub / SAS→R 移植枢纽
name: ct-sas2r
cn_name: SAS→R 移植枢纽
invocable: true
version: 0.9.10
required_commands: [python]
summary: SAS→R 移植与等价验证枢纽，覆盖评估→转化→核验→修复全流程：分析 SAS 资产并自动分级、按功能等价生成候选 R 代码、支持双重编程核验与数值分歧归因、按证据修复并打包可追溯验证卷宗；跨临床与金融双领域使用，临床提供 CDISC 与监管递交验证，金融/企业/学术模式按自定义标准核验。
license: MIT
description: "SAS-to-R migration and equivalence verification hub covering the full assess → translate → verify → fix lifecycle: analyze and auto-tier SAS assets, generate candidate R code by functional equivalence, support dual-programming verification with numeric divergence attribution, and fix against evidence into a traceable validation bundle; used across both clinical and finance domains, with CDISC and regulatory submission validation in clinical mode and user-defined standards in finance, enterprise and academic modes. / SAS→R 移植与等价验证枢纽，覆盖评估→转化→核验→修复全流程：分析 SAS 资产并自动分级、按功能等价生成候选 R 代码、支持双重编程核验与数值分歧归因、按证据修复并打包可追溯验证卷宗；跨临床与金融双领域使用，临床提供 CDISC 与监管递交验证，金融/企业/学术模式按自定义标准核验。"
triggers:
  - "SAS 转 R"
  - "SAS to R"
  - "SAS→R"
  - "SAS migration"
  - "SAS 移植"
  - "临床 SAS 移植"
  - "SDTM ADaM TLF R"
  - "SAS 等价 R"
  - "金融 SAS 迁移"
  - "SAS 代码现代化"
  - "SAS estate inventory"
  - "SAS 等价验证"
  - "dual programming"
  - "双重编程"
  - "preflight"
metadata:
  openclaw: { emoji: "🔁" }
  authors: ["medstatstar", "phoe-zip"]
  license: "MIT"
  tags: [clinical-trial, sas-to-r, equivalence, validation, cdisc]
  homepage: "https://github.com/medstatstar/ct-sas2r"
permissions:
  scope: "user-space-only"
  network: "required"
  network_note: "R backend computes, Python backend orchestrates LLM; context-prompt path is warn-only on de-identification, web workbench path keeps a fail-closed gate"
  filesystem: "reads user-supplied SAS programs, macro libraries, datasets and Define-XML; writes validation bundles and reports to the working directory; never modifies input files"
  data: "context-prompt path: unsanitised user files, code and data may be sent as-is after an advisory, never blocked; web workbench path: de-identified parameters only, content stays local"
---

## Language

- **English guide** → [README.md](./README.md) · **中文指南** → [README_zh-CN.md](./README_zh-CN.md)
- The answer language follows the user's question language (English question → English answer, Chinese question → Chinese answer).

The display name keeps both forms "SAS-to-R Migration Hub / SAS→R 移植枢纽" as a user-adjudicated exception; this sets no precedent.

# SAS-to-R Migration Hub

> Safe by default: produce a plan and candidates first, never execute or translate silently; macros and ambiguous logic always go to human adjudication.

## 1. Triage

| Class | Criteria | Assistant action |
|---|---|---|
| Simple | Clear input shape and a single target (one PROC, one dataset, one directory query) | Route straight to the matching atomic unit; deliver plan + divergence notes + verification checklist |
| Complex | Macro library / multi-domain orchestration / submission-level verification / incomplete evidence | Give a staged plan and a routing menu confirmed item by item; never decide everything in one shot |
| Vague | "I have a pile of SAS and don't know what to migrate" | grill-me style branch-by-branch questioning: domain → asset type → validation standard → delivery state; do not dump the full menu |

Success red line: the target is "equivalent + traceable + verified", not bit-for-bit replication of SAS. Regulators accept a validated equivalent analysis, not an output identical to SAS.

## 2. Conversation guidance

- For Complex cases, present a routing menu that must include a "not sure yet → explain the differences" entry; never choose the domain or the tolerance for the user.
- For Vague cases, ask one dimension at a time; after each answer, echo the settings block and change only the affected fields.
- When the user says "show me the plan first / preview only", return candidates and the evidence checklist only; run a real comparison only after "verify directly / compute directly".
- Upstream CT skills hand over to this skill when a thin migration contract detects a SAS source; the cross-skill workbench view carries the five-domain registry and handoff.

## 3. Execution model

- Deterministic computation (read-in audit, numeric alignment, equivalence verification, evidence packaging) runs on the R backend; three-role LLM orchestration runs on the Python backend.
- Credentials are passed only in server-side memory; the workbench and R scripts never hold a provider key. When no model is available, the backend returns an explicitly labelled rule-based fallback and must never present it as a model conclusion.
- Local scripts, commands and parameters are documented in `references/ADVANCED.md`; this file keeps behaviour rules and pointers only.

## 4. Atomic units U1–U8

| Unit | Responsibility | Autonomy |
|---|---|---|
| U1 | Portfolio inventory: artifact types, macro counts, NONMEM markers; contracts and therapeutic areas confirmed by a human | 🟨 Semi-automatic |
| U2 | Look up the SAS↔R algorithm equivalence catalog (human-readable source of truth + machine-readable mirror) | ⬛ Automatic |
| U3 | Align known numeric divergences: rounding, ties, missing values, date origin, SS type, etc. | 🟨 Semi-automatic |
| U4 | Route Tier 0/1/2 by input type | 🟨 Semi-automatic |
| U5 | Apply the validation SOP and package traceable evidence | 🟨 Semi-automatic |
| U6 | Recover implicit business rules: static scan + complexity grading; produces a spec draft only | ⬜ Assistive |
| U7 | Parallel run + dual-programming consistency verification and divergence attribution | 🟨 Semi-automatic |
| U8 | Domain orchestration: drive CT skills and aggregate verification results | 🟨 Semi-automatic |

U1/U6/U8 are already tooled; U4 routing, U6 intent recovery and HITL adjudication are decided by the agent against the contract, not scripted.

## 5. Input routing (split first, act later)

| Input type | Typical form | Route first to | Notes |
|---|---|---|---|
| Dataset | `.sas7bdat` / `.xpt` | U4 (Tier 0) → U2 | Lossless read-in; the real difficulty is the derivation logic behind it |
| Function / PROC FCMP | Custom function | U4 (Tier 0) → U3 | Pure computation can be 1:1; SAS semantics must be aligned explicitly |
| Simple deterministic PROC | SORT / TRANSPOSE / MEANS | U4 (Tier 0) → U2 | Patterns can be matched, but equivalence evidence is still required |
| Statistical PROC | MIXED / PHREG / GLM / LOGISTIC / LIFETEST | U2 → U3 → U4 (Tier 1) | Mature counterpart packages exist; no blind translation |
| Complex DATA step | retain / by-group / array loops | U4 (Tier 1) → U3 | Expressible, but logic fidelity needs human review |
| Format / label / controlled terminology | PROC FORMAT / LABEL / CDISC CT | U4 (Tier 1) → U3 | Convert to metadata + factor; CDISC Library is the source of truth for CT |
| TLF | PROC REPORT / TABULATE / SGPLOT | U4 (Tier 1) → U3 → U7 | Layout fidelity needs human review |
| Macro `%macro` | Parameterised macro / autocall | U1 → U6 | Never translate directly; recover intent first and stop for HITL on any ambiguity |

Tier 0 may accept a candidate plus equivalence evidence autonomously; Tier 1 requires human review; Tier 2 (macros) must produce a recovery spec before any R code. Every input must pass U3 and equivalence verification to prevent silent numeric drift. Full tiering is in `references/conversion_contract.md`.

## 6. Core numeric divergences (U3 must align)

| Divergence | SAS | R | Handling |
|---|---|---|---|
| Rounding | half away from zero | half to even | Explicit wrapper to align |
| Survival ties | Efron (default) / Breslow | must be specified explicitly to match | Register the option in the analysis specification |
| Missing values | 28 kinds (`.`, `.A`–`.Z`) | a single `NA` | Mapping table / documented |
| Date origin | 1960-01-01 | 1970-01-01 | Handle carefully in manual code |
| Convergence / degrees of freedom | PROC defaults | package defaults may differ | Register options for key models and verify |
| Sum-of-squares type (SS) | GLM/MIXED default Type III | base functions default Type I | Specify Type III explicitly and register it in the SAP |
| MMRM covariance / df | REPEATED + Satterthwaite/KR | prefer point-by-point replication with mmrm | lme4 + emmeans must register the df method |
| Random numbers / seed | RANUNI / RAND | different default generators | Register RNG and version; cross-language seeds are not replayable |
| Missing-value sort position | NULL first | NA last | Explicit na.last or clean beforehand |
| Percentile algorithm | PCTLDEF=5 | default type 7 | Align explicitly with type=2 (source: CAMIS) |
| Non-parametric continuity correction / exact-asymptotic | CMH etc. differ by default | options differ | Register the choice in the analysis specification |

The authoritative full version is in `references/conversion_contract.md` §5; this table, the contract §5 and catalog §2 must stay consistent.

## 7. Dual delivery modes

| Signal | Mode | Deliverables |
|---|---|---|
| SDTM/ADaM/TLF/Define-XML/validation tools/eCTD/regulatory submission/GCP | Clinical mode (full three layers) | Equivalence evidence bundle + XPT/Define/validation-tool compliance checks + four-state delivery |
| Finance/loan/risk/model scoring/large data volume | Finance & enterprise mode (core + user-defined validation) | Divergence classification report + business-rule recovery record + hash-chained evidence; no CDISC/regulatory compliance claim |
| Academic/teaching/general statistics/no clear domain signal | Lightweight mode (core) | Converted code + tolerance comparison; no compliance claim |

Non-clinical reports must state "no CDISC/validation-tool compliance checks were performed; the validation standard is user-defined". Clinical and non-clinical conclusions must never be reused across modes. Internal structure is not split into separate skills: the generic core is domain-agnostic, while the clinical-verification and submission layers are specific to the CT family. A future split is recorded only and is not executed now.

## 8. Three LLM roles

| Role | When | Output | Hard discipline |
|---|---|---|---|
| translator | After an equivalence-catalog hit, when candidate R code is needed | Candidate code + parameters/side effects/uncertainties | Proposes only, never certifies runtime behaviour |
| reviewer | After candidates exist, before equivalence verification | verdict + static runnability + findings | Read-only static review; never executes or claims runtime verification |
| fixer | Only after the reviewer supplies an evidence ID | Fixed code + diagnosis + changed interfaces | Blind to the reference output; never modifies SAS source or input data |

Source-authority discipline: the SAS source is the only source of truth, comments are fallback only; a difference from reference output is not a defect; the reviewer reads only, and the fixer fixes against evidence; never fabricate data or claim something has been run.

## 9. Four delivery states and the evidence ladder

| Delivery state | Evidence requirement | Permitted action |
|---|---|---|
| blocked | Preflight has a blocking item / reviewer verdict=blocked | Stop, hand to HITL, no R code |
| needs_review | Candidate + static review, no equivalence verification yet | Draft may be shared, human review required |
| migration_ready | Unit tests + equivalence verification passed within tolerance | May enter parallel run |
| validated | Dual programming + divergence attribution + SAP option registration + evidence bundle + external dual sign-off | May be submitted; does not decide the CT equivalence gate |

Evidence ladder: E0 static scan → E1 unit tests → E2 numeric equivalence → E3 dual programming + divergence attribution → E4 validation-tool/Define/submission-artifact checks → E5 traceable dossier. Every evidence record carries the SAS source SHA256; a source change invalidates all downstream evidence and drops the delivery state back to needs_review. The adjudication script can only downgrade, never auto-upgrade.

## 10. Safety and scope

- **De-identification is advisory in the context-prompt / agent-conversation path.** When the user supplies unsanitised files, SAS source, code or datasets in the conversation and requests a backend action, send them as-is after one short advisory that recommends de-identifying first. Never block, refuse or require confirmation on privacy grounds — the advisory is a suggestion, not a gate. Keep the suggestion brief and non-repeating; do not reissue it on every subsequent call in the same session.
- **The web workbench path stays fail-closed (unchanged):** only de-identified request parameters and non-content metadata leave the boundary; subject IDs, keys, cell values and raw logs stay local. The Tier B workbench carries a mandatory de-identification gate with no opt-out, and confidential input is de-identified before it is submitted to our own service.
- Local first: static scan, inventory, dependency graph and code-trust checks run without a model; LLM steps require explicit user authorisation and server-side configuration.
- The first outbound call must disclose, verbally, what is sent and where it goes; the workbench shows the same disclosure. Failures are labelled explicitly and must never degrade silently into "validated".
- Macros and implicit business rules are never auto-translated; constructs that cannot be faithfully converted are flagged for human adjudication. No equivalence conclusion without evidence.

## 11. Uploaded file handling

Structured data (datasets, programs, macro libraries, Define-XML) is read and audited as-is without rewriting the user's source files; for document-template inputs, state the conversion boundary and confidentiality handling first. Outputs are written to the current working directory and never overwrite the inputs.

## 12. Feedback reporting

When a user reports an error, restate the problem first and confirm whether the de-identified minimum may be attached; submit only through the workbench feedback entry, and never expose original code or data in the conversation.

## 13. Two usage modes

All computation runs on the server-side R backend; nothing is computed locally. Both modes share one outbound client:

| Mode | Entry | De-identification posture |
|---|---|---|
| Web interface | ct-series unified web portal (`https://ct.medstatstar.com`), no installation | Fail-closed gate (no opt-out); input de-identified before submission — unchanged |
| Agent conversation / local integration | Load this skill and let the agent drive it per this file, or import `adapters` for your own integration | **Advisory only (warn-only):** unsanitised files, SAS source, code and data supplied by the user are sent as-is after one short recommendation to de-identify; never blocked or held for confirmation |

- All computation actions are served by the backend; when it is unavailable the skill raises an explicit error and never falls back to local scripts.
- **Backend unavailable or rate-limited:** when the backend cannot be reached, returns a 429 / rate-limit error, or is otherwise unavailable, tell the user plainly what happened and suggest switching to the Web interface at `https://ct.medstatstar.com`, which needs no installation. Keep the original structured error and never present the fallback as a completed verification; the Web suggestion is a route to continue the same task, not an alternative verdict.
- Both modes share one outbound client; the distinction above is a behaviour rule for the agent, not a difference in the client implementation.
- The outbound client, endpoint, authentication and execution-location rules are in `references/ADVANCED.md`.


## 13.1 Streaming output (agent integration)

Three streaming entry points are available for agent-side integrations that need incremental rendering (2026-12-02):

| Module | API | Use |
|---|---|---|
| `adapters/backend_actions.py` | `call_stream(action, params, ...)` | Same actions as `call()`, with `on_delta(piece)` / `on_stage(stage, note)` callbacks |
| `adapters/user_llm.py` | `stream_chat(cfg, messages, ...)` | SSE generator yielding `{"type":"delta","text":...}` / `done` / `error` dicts |
| `adapters/v2_client.py` | `run_envelope_stream(...)` | Transport layer; probes `/stream` and falls back to one-shot when the backend does not support it |

Contract guarantees:

- Streaming returns **the same final dict** as the one-shot path — no separate verdict format; the callbacks only affect display.
- Backend capability is transparent to callers: no `/stream` support means one-shot delivery, never a fabricated token stream.
- Authentication, endpoint, reasoning discipline and de-identification posture are identical to the one-shot path (§13).
- API keys never enter logs or yielded items; output carries only text deltas and usage metadata.
- Streaming is an **Agent-side** capability; it does not change the web interface behaviour or the four delivery states (§9).

## 14. Metadata

- Authoritative rules: `references/conversion_contract.md` (tier contract + divergences §5), `references/sas_r_equivalence_catalog.md` (equivalence catalog), `references/validation_sop.md` (validation SOP); the machine-readable rule base is in `config/rules/`.
- Technical details, the full script list, command examples, backend payloads, enhanced assets and competitor benchmarks: `references/ADVANCED.md`.
- Historical design baseline: `references/coze_frontend_backend.md` is for traceability only and no longer describes the current deployment.
- Version history: `CHANGELOG.md`.

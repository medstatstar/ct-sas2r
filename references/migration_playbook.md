# 迁移 Playbook（Migration Playbook）

> 分阶段、混合过渡的迁移路径。把迁移当成"代码重写"是预算和时间失控的最常见原因。推荐：**单模块试点 → 平行运行 + 双重编程 → spec 驱动 + 环境锁版 → 混合过渡 → 下线 SAS**。配套 conversion_contract.md（输入路由）、validation_sop.md（验证）。

---

## 阶段 0：组合盘点（Phase 0 — Inventory）
目标：界定范围与风险，决定试点模块与混合期长度。
- [ ] **是否含 popPK/NONMEM**？若有，单独评估 `nlmixr2`/`rxode2`，单独试点（范式转换，风险最高）。
- [ ] **Sponsor 合同是否强制 SAS 交付物**（`.sas7bdat` / XPT / define.xml）？先盘点，避免合同冲突。
- [ ] **治疗领域分布**：选一个代表性领域做试点（如肿瘤疗效 + 安全性一条线）。
- [ ] **SAS 宏库盘点**：扫描宏库，产出"方法 → PROC/宏 → 隐式规则"清单。

## 阶段 1：单模块试点（Phase 1 — Pilot）
- 选一条完整链路（如 SDTM 转换，或 ADaM + TLF 一条线）。
- 完成该模块的等价目录对齐（catalog §1）+ 已知分歧对齐（catalog §2）。
- 产出该模块的 R 版等价对象 + 差异归因报告（初版）。

## 阶段 2：平行运行 + 双重编程（Phase 2 — Parallel Run）
- R 与 SAS **同时跑同一分析**，独立重算。
- 用 `scripts/equivalence_check.R` 做一致性核对，产出**差异归因报告**。
- 逐项标注：等价 / 预期分歧（已在 SAP 登记选项）/ 需复核。

## 阶段 3：spec 驱动 + 环境锁版（Phase 3 — Spec-Driven & Locked）
- 用 `metacore`/`metatools`（或 ct-sdtm 的 spec-as-code）把数据集规范、变量定义、受控术语固化，减少人工漂移。
- 落地 `validation_sop.md` 的 IQ/OQ/PQ：renv 锁版、容器固化、`riskmetric` 评估、测试套件资格。
- 把每个方法的"选项选择"写入 SAP，作为验收依据。

## 阶段 4：混合过渡 → 下线 SAS（Phase 4 — Hybrid → Decommission）
- 过渡期允许 SAS/R 混合产出，逐步把新项目切到 R。
- 建内部 package 库 + 培训，过渡期双语言并行。
- 确认全部在产项目完成平行运行验收后，再下线 SAS。

---

## 分域 Playbook（驱动已有 CT 技能）
| 域 | 驱动技能 | 等价要点 | 验证 |
|---|---|---|---|
| SDTM | `ct-sdtm` | 受控术语 + P21 校验；XPT/Define 用 `xportr` | P21 / CORE |
| ADaM | `ct-adam` + `admiral` | 派生逻辑逐层对齐（`derive_vars_*`） | golden test + P21 |
| TLF | `ct-tlf` + `rtables`/`tern` | NEST 声明式对标 PROC REPORT；舍入语义 | 双重编程 |
| 分析 | `ct-analysis` + `mmrm`/`survival`/`emmeans` | ties/链接/校正须显式；MMRM 用 `mmrm` | golden test + 差异报告 |
| 递交 | `ct-submission` | XPT/Dataset-JSON + Define-XML + eCTD Module 5 | P21 + 监管格式 |

---

## 隐式规则恢复（SAS 宏库 → R 意图）
成熟 SAS 宏库沉淀大量"没人写下来的业务规则"（分母定义、异常数据剔除、公司特有算法）。逐行翻译会丢"为什么"。方法：
1. **静态扫描**：提取宏签名、参数、被调用宏、注释，建调用图。
2. **意图恢复**：对每个宏写一段"它实际在算什么 / 为什么这样算"的自然语言说明（分析工作，常是周期最长一块）。
3. **规则显式化**：把隐式规则变成 R 侧的命名函数 + 单元测试，而非一行行映射。
4. **歧义即停**：无法确定意图处列出待裁定项交用户确认（ct-base §22.1 HITL），禁止 AI 猜测填补。

---

## 第三方 / 工具链对接
- **Pinnacle 21**：XPT/Define 校验；Dataset-JSON v1.1 部分版本未支持，用 XPT 兜底。
- **eCTD 门户 / CDISC 校验工具链**：格式须符合监管要求，复用 `ct-submission` 与 `ct-base` 共享件。

---

## 溯源与合规
- 方法学依据 FDA《Statistical Software Clarifying Statement》、R Consortium Submissions Pilot（1–7 轮对 FDA）、pharmaverse 生态（admiral/sdtm.oak/xportr/rtables/tern/metacore/mmrm/survival/rpact/ggsurvfit）。

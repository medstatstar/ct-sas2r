---
slug: ct-sas2r
displayName: SAS-to-R Migration Hub / SAS→R 移植枢纽
name: ct-sas2r
cn_name: SAS→R 移植枢纽
version: 0.9.0
description: "SAS-to-R clinical-trial statistical migration hub. Use when a task involves migrating or equivalently reproducing SAS programs/datasets/macros/functions in R (SDTM/ADaM/TLF/analysis/submission), or requires a SAS↔R algorithm equivalence catalog, validation SOP, implicit business-rule recovery, or migration orchestration. Does not rebuild domain constructs; delegates to ct-sdtm/ct-adam/ct-tlf/ct-analysis/ct-submission. / SAS→R 临床试验统计平台移植枢纽技能。当任务涉及将 SAS 程序/数据集/宏/函数迁移或等价复刻到 R（SDTM/ADaM/TLF/分析/递交），或需 SAS↔R 算法等价目录、验证 SOP、隐式业务规则恢复、迁移编排时使用。不重造领域构建，调用 ct-sdtm/ct-adam/ct-tlf/ct-analysis/ct-submission。"
permissions:
  scope: "user-space-only"
  network: "required"
  network_note: "Optional remote Coze compute via the shared ct-samplesize endpoint (skill=sas2r routing); local fallback engine available when the endpoint is unavailable. Local processing is preferred; compute may run on the privately deployed Coze engine, and call logs plus uploaded-file archives are written to the privately deployed Feishu Bitable — data never leaves the project's controlled boundary. Outbound is auth-gated and PII-stripped. / 可选经 ct-samplesize 共用 Coze 端点远程计算（skill=sas2r 路由）；端点不可用时回退本地引擎。本地处理优先；计算可经私有部署 Coze 引擎，调用日志与上传文件归档写入私人部署飞书多维表格，数据不出项目可控边界；出站经授权门控与 PII 脱敏。"
  filesystem: "reads user-provided SAS programs, macro libraries, .sas7bdat/.xpt datasets and Define-XML from the current working directory; writes validation bundles, reports and the local feedback log; otherwise read-only"
  data: "no patient data leaves the project boundary — only sanitized payload parameters plus skill_version and query_origin (hostname hash) are sent; uploaded documents are archived to the privately deployed Feishu Bitable"
---

# ct-sas2r（SAS→R 移植枢纽）

## 0. 定位与红线
- 本技能是**枢纽（hub）**，只做"等价层 + 验证 + 隐式规则恢复 + 编排"，实际构建调用已有 CT 技能。
- **成功标准红线**：迁移目标是"**等价 + 可追溯 + 已验证**"，**不是** bit-for-bit 逐位复刻 SAS。监管接受的是等价且经过验证的分析，不是与 SAS 跑出一模一样。
- 监管基础：FDA《Statistical Software Clarifying Statement》明确不要求特定软件；R Consortium 已完成 1–7 轮对 FDA 的 R 试点提交。R 生态（pharmaverse）生产级成熟。
- **出站与存储披露（coze_io_contract §2.4）**：本技能经 `ct-samplesize` 共用 Coze 端点（`https://ct-samplesize.coze.site/run`，`skill=sas2r` 路由）出站；用户上传的原始文档（SAS 程序 / 宏库 / `.sas7bdat` / `.xpt` / Define-XML）与全部调用记录，保存于技能作者**私人部署的飞书多维表格**（附件表 `filelog` 共用 + 主日志表 `sas2rlog` 专属，字段口径见 `references/coze_frontend_backend.md` §5–§6）。出站前过 `_check_outbound_authorization` + `sanitize()`，含 PII/密钥的字段存根化。

## 1. 何时触发
- 用户说"把 SAS 程序/宏/数据集迁到 R""R 复刻 SAS 分析""SAS 等价 R""SDTM/ADaM/TLF 的 R 版"。
- 上游 CT 技能在"薄迁移契约"里识别到 SAS 来源输入时，路由到本技能。

## 2. 输入路由（先分流，再动手）
任何用户/上游技能丢进来的东西，**先按本表分流，禁止一上来就硬翻译**（尤其是宏）。路由目标为原子单元 **U1–U8**（定义见 §3）。

| 输入类型 | 典型形态 | 先路由到 | 说明 |
|---|---|---|---|
| 数据集 | `.sas7bdat` / `.xpt` | **U4**（Tier 0）→ **U2** | 无损读入；难点在它背后的派生逻辑（程序），不在文件本身 |
| 函数 / PROC FCMP | 自定义函数 | **U4**（Tier 0）→ **U3** | 纯计算 1:1；含 SAS 语义（1960 纪元/舍入）须套 `rounding_normalize.R` |
| 程序（简单确定性 PROC） | SORT / TRANSPOSE / MEANS | **U4**（Tier 0）→ **U2** | `dplyr`/`tidyr` 模式可匹配，基本直接返回 |
| 程序（统计 PROC） | MIXED / PHREG / GLM / LOGISTIC / LIFETEST | **U2**（查等价包）→ **U3**（分歧对齐）→ **U4**（Tier 1，强制等价核验） | 有成熟对应包，但须出等价证据，禁止盲回 |
| 复杂 DATA step | 多步 `retain`/`by` group/数组循环 | **U4**（Tier 1）→ **U3** | 可表达但逻辑保真需人复核 |
| 格式 / 标签 / 受控术语 | PROC FORMAT / LABEL / CDISC CT | **U4**（Tier 1）→ **U3** | 转 `metacore` 元数据 + factor；CT 以 CDISC Library 为真相源 |
| TLF | PROC REPORT / TABULATE / SGPLOT | **U4**（Tier 1）→ **U3** → **U7** | 版式保真需人审；数值过 `equivalence_check.R` |
| 宏 `%macro` | 参数化宏 / autocall | **U1**（盘点）→ **U6**（隐式规则恢复） | **绝不直接翻译**；先恢复意图，歧义即停交 HITL |

路由原则：
- 路由结果决定"能否直接返回"：**Tier 0** 可自主产出候选 + 等价证据后 accept；**Tier 1** 须人审；**Tier 2（宏）** 必须先给恢复 spec，禁止直接给 R 代码。
- 任一输入都须过 **U3**（核心数值分歧，11 类，详见 §6 / 契约 §5 / catalog §2）与等价核验，避免静默数值漂移。
- 歧义或隐式逻辑 → 即停交 HITL（ct-base §22.1），禁止 AI 猜测填补。
- 完整分层细则见 `references/conversion_contract.md`。

## 3. 原子单元（供上游/编排调用）
- **U1** 组合盘点（popPK/NONMEM、Sponsor 合同、治疗领域、宏库扫描）→ **已工具化**：`scripts/inventory.R`（扫描制品类型 / 宏定义计数 / NONMEM 标记；Sponsor 合同·治疗领域以 checklist 提示交人）。
- **U2** 查询 SAS↔R 算法等价目录（`references/sas_r_equivalence_catalog.md`；机器可读后端见 `config/domain_orchestration.json`，供 U8 消费）。
- **U3** 已知数值分歧对齐（**核心数值分歧，11 类**）→ 舍入由 `scripts/rounding_normalize.R`；ties / 缺失 / 日期原点由 `scripts/divergence_helpers.R`（survival_ties_align / sas_missing_map / sas_date_to_r）；SS 类型 / MMRM 协方差·自由度 / 随机数·种子 / 缺失排序位置 / 百分位数算法 / 非参校正 见 catalog §2 与契约 §5；收敛·自由度属建模决策，在 SAP 登记选项（不脚本化）。
- **U4** 按输入类型路由到 Tier 0/1/2（`references/conversion_contract.md`；由 AI 决策，逻辑在 U8 分发中落地）。
- **U5** 验证 SOP 落地（IQ/OQ/PQ、renv、double programming）（`references/validation_sop.md`）+ **可追溯证据打包** `scripts/validation_bundle.R`（采集 sessionInfo + 汇总各验证产物，服务"可追溯"红线）。
- **U6** 隐式业务规则恢复（SAS 宏库 → R 意图）→ **已工具化（R1 静态扫描）**：`scripts/macro_scan.R`（抽宏签名/参数/被调用宏/建调用图）；R2 意图恢复、R3 规则显式化仍交 HITL。
- **U7** 平行运行 + 双重编程一致性核验（`scripts/equivalence_check.R` + 差异归因报告；`dataset_validator.R --ref` 复用）。
- **U8** 分域编排：驱动 ct-sdtm/ct-adam/ct-tlf/ct-analysis/ct-submission 跑一遍并比对 → **已工具化**：`config/domain_orchestration.json`（机器可读分发表）+ `scripts/orchestrate_domains.R`（`--plan` 规划 / `--run` 跨域统一核验聚合 / `--demo`）。

## 4. 复用 ct-base 共享资产（不复制）
- `r_consortium_pilot_ref`：R Consortium 对 FDA 试点参考。
- `define_xml_kit`（ct-base/scripts/define_xml_kit.py）：Define-XML 校验辅助，供 XPT/Define 交叉核对。
- `r_libs.py` / `i18n.py`：R 库管理 / 双语辅助。
- Pinnacle 21 为**外部**校验工具（不在 ct-base 内），经 `xpt_define_crosscheck.R` + P21 正式校验。
- 详见 ct-base SKILL.md 共享资产章节。

## 5. 与各 CT 技能的"薄挂钩"协作
- 各 CT 技能末尾加一小节"迁移契约"：声明"本技能的 SAS 来源形态 → R 等价输出"的映射，重活交给本枢纽。
- 入口路由由 ct-advisor 识别"迁移/移植"意图后转本技能。
- **状态（2026-11-12 更新）**：本枢纽路由 / 契约 / 脚本 / 自测已完整；薄挂钩迁移契约已反向接入 5 个叶子技能尾部。U8 分域编排已工具化（`config/domain_orchestration.json` 可执行镜像 + `scripts/orchestrate_domains.R`），U1 组合盘点（`inventory.R`）、U6 宏静态扫描（`macro_scan.R`）亦已工具化；U4 路由分发、U6 意图恢复与 HITL 裁定仍按契约由智能体决策，不脚本化。
- **UI 落地（ct-base §24 / §25）**：薄连接采用「机制下沉、内容上收」——`ct-base/workbench/wb-thinlink.js` 共享组件由所有叶子工作台挂载，只做 SAS 来源检测 / 入口提示 / 深链回流；单一真源为本契约 + `domain_orchestration.json` 的 `ui_handoff`，由 `scripts/build_thin_links.py` 生成 manifest；本技能工作台新增「跨技能编排与跳转」视图承载 5 域注册表、等价闸与 handoff。尚无完整视图的叶子技能由 `scripts/build_transitional_workbench.py` 生成过渡页面保证兼容。
- **出域强制脱敏闸门（ct-base `workbench_ui.md` §25 · 2026-11-12 永久裁定）**：B 档工作台必须搭载脱敏模块，`workbench.config.json` 已声明 `compliance:{tier:"B", deidGate:"required", skillPackagePublish:"forbidden"}`；`wb-deid-gate.js`（ct-base 单一真源，**逐字节复制**、MD5 一致）已进驻 `workbench/` 并在页面外链、以 `WBDeidGate.init({terms, onMapping, onBlock})` 启用；新增「脱敏与出域闸门」视图承载词表配置 / 占位符映射 / 模拟出域（fail-closed 阻断验证），无 opt-out 开关。C12 `workbench_page_audit.py` 的 B-DEID-GATE 7 项检查全绿。

## 6. 已知数值分歧（必须在 U3 显式对齐）
> 权威完整版见 `references/conversion_contract.md` §5；下表为速查，三处（本表 / 契约 §5 / catalog §2）须保持一致。
| 分歧 | SAS | R | 处理 |
|---|---|---|---|
| 舍入 | half away from zero（四舍五入） | half to even（五成双） | rounding_normalize.R 包装 |
| 生存 ties | Efron(默认)/Breslow | 需显式指定一致 | 分析规范登记选项 |
| 缺失值 | 28 种（. .A–.Z） | 单一 NA | 映射表/文档化 |
| 日期原点 | 1960-01-01 | 1970-01-01 | 手工代码小心 |
| 收敛/自由度 | PROC 默认 | 包默认可能不同 | 对关键模型登记选项并核验 |
| 平方和类型(SS) | GLM/MIXED 默认 Type III | `aov`/`anova` 默认 Type I，`car::Anova` 默认 Type II | 用 `car::Anova(type=3)` 显式指定，SAP 登记选项 |
| MMRM 协方差/自由度 | PROC MIXED REPEATED（REML + Satterthwaite/KR） | `mmrm` 点对点复刻；`lme4` 默认可能不同 | 优先 `mmrm`（已验证对标）；`lme4`+`emmeans` 须在 SAP 登记 df 方法 |
| 随机数/种子 | `RANUNI`/`RAND`（特定生成器） | `set.seed`（默认 Mersenne-Twister）算法不同 | need-random 场景登记 `RNGkind()` 与 R 版本；跨语言种子不可重放 |
| 缺失排序位置 | 排序 NULL 在前 | `NA` 排序在后（`na.last`） | 排序前字符列 `NA→""` 或显式 `na.last=FALSE/TRUE` |
| 百分位数算法 | PROC UNIVARIATE 默认分位数算法 | `quantile()` 默认 type 7（不同） | 显式一致 `type`（如 type=6 对齐 SAS） |
| 非参连续性校正/精确-渐近 | CMH 等连续性校正默认不同 | `coin`/`mantelhaen.test` 选项不同 | 在分析规范登记连续性校正与精确/渐近选择 |

## 7. 参考与脚本
- references/sas_r_equivalence_catalog.md
- references/validation_sop.md
- references/migration_playbook.md
- references/conversion_contract.md
- references/coze_frontend_backend.md（**设计基线 v2，本地侧与 Coze 侧均已部署并核对**：复用 `ct-samplesize` 同 Profile R Coze 端点并加 `skill` 路由；已落地 = SKILL.md version 0.9.0 + 飞书披露、R 包最小集（samplesize r_packages.txt/install_r_packages.R sas2r 块 10 包）、独立契约索引 `ct-samplesize/tests/coze_cases/sas2r_contract_index.json`（11 action，附校验器）、`adapters/coze_client.py`（六字段信封+白名单+multipart）、`config/config.json` 白名单、工作台后台引擎状态卡 + `/api/upload` 暂存 + `/api/proxy`（部署闸门：`coze_side_deployed=true` 时发真实出站至 `https://ct-samplesize.coze.site/run`；Coze 侧不可用/字段缺失时自动降级本地回退引擎并在响应标记 `engine=local-fallback`）；已部署并核对 = Coze 端 state/main dispatch、`r_engine/sas2r/`、`/run_upload`（内嵌走 /run） + filelog 归档、`sas2rlog` 建表——依据 `adapters/coze_client.py` status() 实测：`coze_side_deployed=true`、actions=11、token_ready=true，2026-11-11 ct-samplesize 5.14.7 部署后 catalog 动作返回 200/1.1s）
- scripts/rounding_normalize.R（SAS 舍入语义）、equivalence_check.R（双重编程比对）、xpt_define_crosscheck.R（XPT/Define 交叉核对 + 可选真实 P21 校验：装了 P21 则调用其 console 解析 report.xml，否则跑 P21 式本地代理规则集 DS001/VAR001-004/DEFINE001-002/SPEC001/CT001）
- scripts/format_cntout_to_metacore.R（PROC FORMAT CNTOUT → metacore 受控术语）
- scripts/report_to_rtables.R（PROC REPORT → rtables 表壳 + 实时建表 + 生成 rtables 脚本）
- scripts/dataset_validator.R（Tier 0 数据集读入审计：落契约 §1.1 R1–R5——无损读入、标签/格式属性保留、类型映射、28 态缺失保留；`--ref` 时复用 equivalence_check.R 做数值比对）
- scripts/divergence_helpers.R（U3 其余分歧：survival_ties_align / sas_missing_map / sas_date_to_r；收敛·自由度属 SAP 登记项不脚本化）
- scripts/inventory.R（U1 组合盘点：扫描制品类型 / 宏库计数 / NONMEM 标记）
- scripts/macro_scan.R（U6 静态扫描：抽宏签名/参数/被调用宏/建调用图）
- scripts/orchestrate_domains.R（U8 分域编排：`--plan` 规划 / `--run` 跨域统一核验聚合，读 `config/domain_orchestration.json`）
- scripts/validation_bundle.R（U5 可追溯证据打包：sessionInfo + 各验证产物清单）
- scripts/r_locate.R（R 运行时定位器：打印解析到的 Rscript 路径）
- scripts/_smoke_test.R（自测 harness：逐一跑各脚本 `--demo` + 一次真实 equivalence_check，输出 PASS/FAIL 与退出码；`Rscript scripts/_smoke_test.R`）
- config/allowlist.json（required = haven/xml2；optional = metacore/rtables/tfrmt/magrittr/jsonlite；ecosystem = 迁移目标 pharmaverse 包）
- config/domain_orchestration.json（U8 机器可读分发表；兼 U2 等价目录结构化后端）
- **R 运行时可配置 / 自适应**：解析优先级为 环境变量 `CT_SAS2R_RSCRIPT` → `config/allowlist.json` 的 `r_runtime`（文档默认）→ `r_runtime_candidates` 顺序探测 → 运行 R 自带 `R.home("bin")` → PATH 裸 `Rscript`。发布 / 跨机无需改脚本，只改 env 或 allowlist。可用 `scripts/r_locate.R` 打印解析到的 Rscript 路径。

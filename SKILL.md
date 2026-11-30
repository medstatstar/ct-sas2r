---
slug: ct-sas2r
displayName: SAS-to-R Migration Hub / SAS→R 移植枢纽
name: ct-sas2r
cn_name: SAS→R 移植枢纽
invocable: true
version: 0.9.5
required_commands: [Rscript, python]
summary: SAS→R 移植与等价验证枢纽，覆盖评估→转化→核验→修复全流程：分析 SAS 资产并自动分级、按功能等价生成候选 R 代码、支持双重编程核验与数值分歧归因、按证据修复并打包可追溯验证卷宗；跨临床与金融双领域使用，临床提供 CDISC 与监管递交验证，金融/企业/学术模式按自定义标准核验。
license: MIT
description: SAS-to-R migration and equivalence verification hub covering the full assess → translate → verify → fix lifecycle: analyze and auto-tier SAS assets, generate candidate R code by functional equivalence, support dual-programming verification with numeric divergence attribution, and fix against evidence into a traceable validation bundle; used across both clinical and finance domains, with CDISC and regulatory submission validation in clinical mode and user-defined standards in finance, enterprise and academic modes. / SAS→R 移植与等价验证枢纽，覆盖评估→转化→核验→修复全流程：分析 SAS 资产并自动分级、按功能等价生成候选 R 代码、支持双重编程核验与数值分歧归因、按证据修复并打包可追溯验证卷宗；跨临床与金融双领域使用，临床提供 CDISC 与监管递交验证，金融/企业/学术模式按自定义标准核验。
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
  network_note: "确定性计算经 R 后端，大模型编排经 Python 后端；出站经授权门控与脱敏，调用日志写入自有数据库。"
  filesystem: "读取用户提供的 SAS 程序、宏库、数据集与 Define-XML；在工作目录写入验证包与报告"
  data: "仅脱敏后的请求参数与请求元数据出站；受试者级数据不离开项目边界"
---

## Language

- **English guide** → [README.md](./README.md) · **中文指南** → [README_zh-CN.md](./README_zh-CN.md)

按用户输入语言响应；本文件为面向 Agent 的中文执行规则（B 档未发布技能豁免英文正文，§4）。命名保留「SAS-to-R Migration Hub / SAS→R 移植枢纽」为用户裁定的特例，不设先例。

# SAS→R 移植枢纽

> 安全默认：先给方案与候选，不静默执行、不静默翻译；宏与含混逻辑一律交人工裁定。

## 1. Triage（ct-base §5.2）

| 类别 | 判定 | 助手动作 |
|---|---|---|
| Simple | 输入形态明确、目标单一（一段 PROC、一份数据集、一个目录查询） | 直接路由到对应原子单元，给方案 + 分歧提示 + 验证清单 |
| Complex | 宏库 / 多域编排 / 提交级核验 / 证据不齐 | 给分阶段计划，弹路由菜单逐项确认，禁止一次性拍板 |
| Vague | 「我有一堆 SAS，不知道要迁什么」 | grill-me 式逐分支追问：领域 → 资产类型 → 验证标准 → 交付态；不甩全量菜单 |

成功标准红线：目标是「等价 + 可追溯 + 已验证」，不是逐位复刻 SAS。监管接受经过验证的等价分析，而非与 SAS 输出一模一样。

## 2. 对话引导

- Complex 场景弹路由菜单，菜单必须含「还拿不准 → 详细解释差异」入口；不替用户选领域、不替用户定容差。
- Vague 场景逐分支追问，一次只问一个维度；用户回答后回显设定块，只改变化字段。
- 用户说「先看方案 / 只看预览」时只给候选与证据清单；说「请直接核验 / 请直接计算」才执行真实比对。
- 上游 CT 技能在薄迁移契约中识别到 SAS 来源时转入本技能；工作台跨技能视图承载 5 域注册表与 handoff。

## 3. 执行形态

- 确定性计算（读入审计、数值对齐、等价核验、证据打包）走 R 后端；大模型三角色编排走 Python 后端。
- 凭据只在服务端内存态传递，工作台与 R 脚本不持有 provider key；无可用模型时后端返回规则回退结果并显式标注，不得冒充大模型结论。
- 本地脚本、命令与参数一律见 `references/ADVANCED.md`；本文件只保留行为规则与指针。

## 4. 原子单元 U1–U8

| 单元 | 职责 | 自治度 |
|---|---|---|
| U1 | 组合盘点：制品类型、宏计数、NONMEM 标记；合同与治疗领域交人确认 | 🟨 半自动 |
| U2 | 查询 SAS↔R 算法等价目录（人读真源 + 机器可读镜像） | ⬛ 自动 |
| U3 | 已知数值分歧对齐：舍入、ties、缺失、日期原点、SS 类型等 | 🟨 半自动 |
| U4 | 按输入类型路由 Tier 0/1/2 | 🟨 半自动 |
| U5 | 验证 SOP 落地与可追溯证据打包 | 🟨 半自动 |
| U6 | 隐式业务规则恢复：静态扫描 + 复杂度分级；只产 spec 草稿 | ⬜ 辅助 |
| U7 | 平行运行 + 双重编程一致性核验与差异归因 | 🟨 半自动 |
| U8 | 分域编排：驱动 CT 技能并聚合核验结果 | 🟨 半自动 |

U1/U6/U8 已工具化；U4 路由分发、U6 意图恢复与 HITL 裁定由智能体按契约决策，不脚本化。

## 5. 输入路由（先分流，再动手）

| 输入类型 | 典型形态 | 先路由到 | 说明 |
|---|---|---|---|
| 数据集 | `.sas7bdat` / `.xpt` | U4（Tier 0）→ U2 | 无损读入；难点在背后的派生逻辑 |
| 函数 / PROC FCMP | 自定义函数 | U4（Tier 0）→ U3 | 纯计算可 1:1；SAS 语义须显式对齐 |
| 简单确定性 PROC | SORT / TRANSPOSE / MEANS | U4（Tier 0）→ U2 | 模式可匹配，仍需等价证据 |
| 统计 PROC | MIXED / PHREG / GLM / LOGISTIC / LIFETEST | U2 → U3 → U4（Tier 1） | 有成熟对应包，禁止盲回 |
| 复杂 DATA step | retain / by 组 / 数组循环 | U4（Tier 1）→ U3 | 可表达但逻辑保真须人复核 |
| 格式 / 标签 / 受控术语 | PROC FORMAT / LABEL / CDISC CT | U4（Tier 1）→ U3 | 转元数据 + factor；CT 以 CDISC Library 为真相源 |
| TLF | PROC REPORT / TABULATE / SGPLOT | U4（Tier 1）→ U3 → U7 | 版式保真需人审 |
| 宏 `%macro` | 参数化宏 / autocall | U1 → U6 | 绝不直接翻译；先恢复意图，歧义即停交 HITL |

Tier 0 可自主产候选 + 等价证据后接受；Tier 1 须人审；Tier 2（宏）必须先给恢复 spec，禁止直接给 R 代码。任一输入都须过 U3 与等价核验，避免静默数值漂移。完整分层见 `references/conversion_contract.md`。

## 6. 核心数值分歧（U3 必对齐）

| 分歧 | SAS | R | 处理 |
|---|---|---|---|
| 舍入 | half away from zero | half to even | 显式包装对齐 |
| 生存 ties | Efron（默认）/ Breslow | 需显式指定一致 | 分析规范登记选项 |
| 缺失值 | 28 种（. .A–.Z） | 单一 NA | 映射表 / 文档化 |
| 日期原点 | 1960-01-01 | 1970-01-01 | 手工代码小心 |
| 收敛/自由度 | PROC 默认 | 包默认可能不同 | 关键模型登记选项并核验 |
| 平方和类型(SS) | GLM/MIXED 默认 Type III | 基础函数默认 Type I | 显式指定 Type III，SAP 登记 |
| MMRM 协方差/自由度 | REPEATED + Satterthwaite/KR | 优先 mmrm 点对点复刻 | lme4 + emmeans 须登记 df 方法 |
| 随机数/种子 | RANUNI / RAND | 默认生成器不同 | 登记 RNG 与版本；跨语言种子不可重放 |
| 缺失排序位置 | NULL 在前 | NA 在后 | 显式 na.last 或先清洗 |
| 百分位数算法 | PCTLDEF=5 | 默认 type 7 | 显式 type=2 对齐（出处 CAMIS） |
| 非参连续性校正/精确-渐近 | CMH 等默认不同 | 选项不同 | 在分析规范登记选择 |

权威完整版见 `references/conversion_contract.md` §5；本表、契约 §5、catalog §2 三处须一致。

## 7. 双交付模式

| 判定信号 | 模式 | 交付物 |
|---|---|---|
| SDTM/ADaM/TLF/Define-XML/校验工具/eCTD/监管递交/GCP | 临床模式（完整三层） | 等价证据包 + XPT/Define/校验工具合规校验 + 四态交付 |
| 财务/贷款/风控/模型评分/大数据量 | 金融·企业模式（内核 + 用户自定义验证） | 差异分类报告 + 业务规则恢复记录 + 哈希链证据；不作 CDISC/监管合规声明 |
| 学术/教学/通用统计/无明确领域信号 | 轻量模式（内核） | 转换代码 + 容差对照；无合规声明 |

非临床报告必须标注「未做 CDISC/校验工具合规校验，验证标准由用户自定义」；临床与非临床结论不得互相复用。内部结构不拆技能：通用内核层领域无关，临床验证层与递交层为 CT 家族专用。未来拆分接口仅记录、当前不执行。

## 8. 大模型三角色

| 角色 | 何时用 | 输出 | 硬纪律 |
|---|---|---|---|
| translator | 等价目录命中后需候选 R 代码 | 候选代码 + 参数/副作用/不确定项 | 只提案，不认证运行时 |
| reviewer | 候选产出后、等价核验前 | verdict + 静态可运行性 + findings | 只读静态，禁止执行或声称运行时验证 |
| fixer | 仅当 reviewer 给出证据 ID 后 | 修复代码 + 诊断 + 改动接口 | 对参考输出不可见，不改 SAS 源与输入数据 |

源权威硬纪律：SAS 源是唯一真源，注释仅作 fallback；reference 输出差异不是缺陷；reviewer 只读、fixer 按证据修复；不臆造数据、不声称已运行。

## 9. 交付四态与证据阶梯

| 交付态 | 证据要求 | 允许动作 |
|---|---|---|
| blocked | 预检有 blocking 项 / reviewer verdict=blocked | 停止，交 HITL，禁止产出 R 代码 |
| needs_review | 候选 + 静态复核，尚无等价核验通过 | 可给草稿，须人审 |
| migration_ready | 单测 + 等价核验在容差内通过 | 可进入平行运行 |
| validated | 双重编程 + 差异归因 + SAP 选项登记 + 证据包 + 外部双签 | 可提交；不替 CT 等价闸下结论 |

证据阶梯：E0 静态扫描 → E1 单测 → E2 数值等价 → E3 双重编程 + 差异归因 → E4 校验工具/Define/提交物校验 → E5 可追溯卷宗。每个证据记录挂 SAS 源 SHA256；源变更即下游证据失效、交付态回落 needs_review。裁定脚本只降级、不自动升级。

## 10. 安全与作用域

- 内部涉密数据不得出站：只发送脱敏后的请求参数与非内容元数据；受试者 ID、键值、单元格值、原始日志留本地。
- 本地优先：静态扫描、盘点、依赖图与代码可信度检查在无模型环境可跑；需要大模型时走用户明确授权与服务端配置。
- 首次出站须口头披露发送内容、去向与拒绝后的回退；工作台可见披露，失败显式标记，不得静默降级为「已验证」。
- B 档工作台搭载脱敏闸门，无 opt-out；涉密输入先脱敏再提交自有服务。
- 宏与隐式业务规则不自动翻译；无法忠实转换的构造标出交人工裁定。没有证据就不下等价结论。

## 11. 上传文件处理

结构化数据（数据集、程序、宏库、Define-XML）按原样读取并审计，不改写用户源文件；文档模板类输入先提示转换边界与保密处理。输出产物写入当前工作目录，不覆盖输入。

## 12. 反馈上报

用户报告错误时先复述问题、确认是否允许携带脱敏后的最小信息；仅通过工作台反馈入口提交，不在对话中泄露原始代码或数据。

## 13. 两种使用形态与后端调用（单一真源）

本技能计算全在服务器 R 后端，本地不含计算引擎。两种使用形态共用**同一份**发信客户端：

| 形态 | 入口 | 如何调后端 |
|---|---|---|
| 网页端 | CT 系列统一入口网页（`https://ct.medstatstar.com`），免安装 | 页面经其后端转发到 R 后端 `/run`；`workbench/` 不随技能包发布 |
| Agent 对话 / 本地集成 | 安装本技能后由智能体按本文件驱动，或 import `adapters` 自行集成 | 统一 `adapters/v2_client.py` 的 `run_envelope()` 发 V2 信封到 `https://ct.medstatstar.com/backend/r/run` |

- **唯一计算入口**：`adapters/v2_client.py`（`run_envelope` / `health` / `available`）。网页端 `workbench/server.py` 与 Agent 端 `adapters/backend_actions.py` 均 import 这一份，无第二套发信实现、无本地降级；端点用 `CT_S2R_V2_ENDPOINT` 可覆盖，鉴权 token 可选（公网端点当前无需 token，如需则设 `CT_R_BEARER_TOKEN`）。
- **薄兼容层**：`adapters/coze_client.py` 的 `run` / `run_upload` 委托给同一 v2_client，仅为向后兼容保留；`build_envelope` 等纯本地构造/探测工具不变。
- **无需本地 scripts**：所有计算 action 由服务端承载，权威清单见 `references/ADVANCED.md`「执行位置判定」；后端不可用时显式报错，不回退本地脚本。

## 14. 元信息

- 权威规则：`references/conversion_contract.md`（Tier 契约 + 分歧 §5）、`references/sas_r_equivalence_catalog.md`（等价目录）、`references/validation_sop.md`（验证 SOP）；机器可读规则库在 `config/rules/`。
- 技术细节、完整脚本清单、命令示例、后端载荷、增强资产与竞品对标：`references/ADVANCED.md`。
- 历史设计基线：`references/coze_frontend_backend.md` 仅作追溯，不再作为现行部署披露。
- 版本记录：`CHANGELOG.md`。本技能为 B 档技能：以 Web 页面免安装使用为主，技能代码默认不对外公开发布；例外发布须作者明确授权（定制 / 本地部署 / 逐技能审批）。

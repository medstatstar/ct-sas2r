# ct-sas2r 前后台架构与 Coze 存储设计基线（v2）

> 状态：**设计基线 v2，本地侧与 Coze 侧均已部署并核对**。依据 `../adapters/coze_client.py` status() 实测：2026-11-11 ct-samplesize 5.14.7 部署后 Coze 端 dispatch 上线、sas2rlog 建表、`/run_upload` 内嵌走 /run 落地，catalog 动作实测返回 200/1.1s，`coze_side_deployed` 置 true。v1 2026-11-11 依据 ct-base §23 / §20.16 / `coze_io_contract.md`
> 对照 `ct-sdtm` 线上实现做出分层判定；**v2 同日修订**：按用户提案重新核对 `ct-samplesize`
> Coze 后端，把「Coze 端点 / 镜像」判定由「另起」改为「复用同 Profile R 端点」。
> 落地涉及对既有生产端点的触版改造与新建飞书表，须获用户明确授权后方可执行。
> 本文只定架构与契约，不改 `ct-sas2r/workbench/server.py`，也不改 `ct-samplesize/adapters/coze/` 任何代码，
> 不触发任何部署或发布。

---

## 0. v2 修订说明：先纠正 v1 的一处误引

v1 §1 / §8 判定「另起专属端点」，理由是「§23.1.2 禁把两种后端形态塞进同一工作流」，
并把 ct-sdtm + ct-adam 共用端点解释为「同为 Python 引擎所以能共用、R 不能塞进去」。
**逐字核对规范后，该论证不成立**：

| 项 | 规范原文 | 实际含义 |
|---|---|---|
| §23.1.2 铁律 1 | `docs/14-front-backend-architecture.md:32`：「新技能（或既有技能的新 coze 端点）接入前后端架构时，必须完整落地 Profile R 或 Profile P 的一种…混合场景（如「检索 + 计算」）按 §23.6 决策树拆分落地，不得混成单块」 | 约束的是**架构形态**，不是端点数量 |
| §23.6 决策树 | 同文件 `:273-283`：「禁把两种后端形态塞进同一个 coze 工作流」 | 针对**检索 + 计算**这类跨 Profile 混装 |
| §23.1.1 | 同文件 `:21-24`：Profile R 范本 = `ct-samplesize` / `meta-analysis`；Profile P 范本 = `ct-advisor` | sas2r 与 samplesize **同为 Profile R**，不构成「两种后端形态」 |

**家族已有同端点多技能先例**（反证）：
`ct-sdtm/adapters/coze/coze_contract.md` §1 明文「同一端点、同一镜像项目承载 **sdtm/adam** 两个技能
（skill 路由，2026-10-18）」，信封顶层即 `"skill": "sdtm | adam"`（缺省 sdtm，向后兼容）。
所以「同 Profile 共端点 + `skill` 路由」不是要走捷径，而是家族已验证的合规范式。

**结论：用户提案成立，v1 的端点判定过保守，予以修订。** 但「直接复用」不等于「零改造」——
samplesize 端点当前没有 `skill` 路由位、没有 R 包、没有上传归档通道，详见 §2。

---

## 1. 结论（v2）：按层判定，端点与运行时共用，审计按技能分

| 层 | v1 判定 | **v2 判定** | 依据 |
|---|---|---|---|
| 架构 Profile | 另起 Profile R | **Profile R 不变；沿用 ct-samplesize 的 Profile R 实现** | §23.1.1 指定 ct-samplesize 为 Profile R 范本 |
| Coze 端点 / 镜像项目 | 另起专属端点 | **复用 `https://ct-samplesize.coze.site/run`（同一项目、同一进程）**，按 sdtm/adam 范式加 `skill` 路由 | §23.1.2 不禁止同 Profile 共端点；sdtm/adam 先例 |
| R 运行时 / 服务脚手架 | 另起 | **复用**（R 4.6.1 解释器、FastAPI `/run` 族、`rscript_resolver` 三级解析、限流 / 反盗调 / 计费） | `adapters/coze/docker/Dockerfile.runtime`、`src/main.py`、`src/tools/r_executor.py` |
| **R 包镜像** | （未单列） | **扩镜像，不复用现成包** | 两技能依赖几乎零交集，见 §2.2 |
| 凭据 / 白名单 | 另起 | **复用**：同一 endpoint blob、同一 `auto_approve_endpoints` URL | §23.2 R3；`ct-samplesize/config/config.json` |
| 飞书附件表（原始文档归档） | 共用 | **共用** `tblIyYIU5dSc7GsQ`（不变） | §20.16.6 已由 ct-advisor 建、ct-sdtm 复用；带 `skillname` 列 |
| 飞书主日志表（调用需求 / 结果） | 另起 `sas2rlog` | **另起 `sas2rlog`（不变）+ 按 `skill` 分流写表** | §20.16.1 双表模型 + §20.16.7 按 `skillname` 找源表 |
| 契约索引 | 本技能自建 | **samplesize 项目内新增 sas2r 分区（建议独立索引文件）** | §23.3.5 契约索引单一真相源 |
| 信封 / 门控 / 脱敏 / 限流 | 共用规范 | **共用机制 + 加 `skill` 路由位** | `coze_io_contract.md` + §23.2 R3–R7 |

**一句话**：端点与 R 运行时共用，审计表按技能分，R 包镜像扩容，规范全复用。

---

## 2. 证据盘点

### 2.1 可以直接复用的部分（逐条落点）

| 可复用件 | 位置 | 备注 |
|---|---|---|
| 端点 + 公共凭据 | `ct-samplesize/adapters/coze_token_embedded.py:42` → `https://ct-samplesize.coze.site/run`；备用 `:41` → `https://xj34hpzqg.coze.site/run` | env `CTSS_COZE_ENDPOINT` 可覆盖；R3 唯一存放处 |
| 出站白名单 | `ct-samplesize/config/config.json` 已含该端点 + `ct-bugreport` | sas2r 沿用同一 URL，不新增白名单项 |
| R 4.6.1 运行时 | `adapters/coze/docker/Dockerfile.runtime`、`pack_native_mirror.sh`、`scripts/restore_r_environment.sh`、`scripts/setup_r_environment.sh` | 镜像构建 / 恢复链路完整，不必重建 |
| 服务端点族 | `src/main.py`：`/run`、`/stream_run`、`/async_run`、`/task/{id}`、`/cancel/{run_id}`、`/node_run/{node_id}`、`/v1/chat/completions`、`/health` | §23.3.1 全家标准 |
| Rscript 三级解析 | `src/tools/rscript_resolver.py` + `r_executor.py` | §23.3.2 规则 2，sas2r 引擎可直接挂 |
| 日志纯函数 | `src/graphs/nodes/feishu_write_node.py`（`build_querystr` / `build_resultstr` / `write_feishu_log`） | 已有 `skillname` 形参，但默认值写死，见 §2.3 |
| 限流 / 反盗调 / 计费 / 批量 | §23.2 R5、§20.18、§20.12；`src/antiscrape.py`、`state.py` 的 `account_id` / `billing_token` / `batch` | 共用基础设施 |

### 2.2 不能「直接」复用的：R 包几乎零交集（本方案最大成本）

`ct-samplesize/adapters/coze/docker/r_packages.txt` 现有 12 个包：
`jsonlite, pwr, TrialSize, rpact, PowerTOST, powerSurvEpi, simr, lme4, survival, svglite, presize`
+ svglite 依赖树 `systemfonts / gdtools / cpp11`。

`ct-sas2r/config/allowlist.json` 与 `scripts/*.R` 实依：

| 类别 | 包 |
|---|---|
| required | `haven`, `xml2` |
| optional | `metacore`, `rtables`, `tfrmt`, `magrittr`, `jsonlite` |
| 脚本实依（grep `library()/::`） | `dplyr`, `tibble`, `digest`, `magrittr`, `haven`, `xml2`, `jsonlite`, `rtables`, `tfrmt`, `metacore`, `renv`, `survival`, `utils` |
| ecosystem（迁移目标 pharmaverse） | `tern`, `admiral`, `xportr`, `mmrm`, `emmeans`, `ggsurvfit`, `riskmetric`, `sdtm.oak`, `metafor`, `rpact`, `brms`, `nlmixr2`, `rxode2` 等 |

**交集只有 `jsonlite` 与 `survival`。** 因此「复用 R 环境」的准确含义是：
复用 **R 解释器 + 镜像构建/恢复脚本 + Python 调度层**，**不是**复用一套现成可用的包。
必须扩 `docker/r_packages.txt` 与 `scripts/install_r_packages.R`，重打 native mirror
（`pack_native_mirror.sh`）并 `check_mirror_completeness.sh` 校验后重新部署。
这一步**必然触发 samplesize 触版**，无法绕开。

### 2.3 共端点必须改造的四个点

1. **缺 `skill` 路由位**
   `src/graphs/state.py` 的 `GraphInput` / `GlobalState` 只有 `test, mode, params, locale, ...`；
   `coze_contract.md` §2 顶层信封为 `{test, params, mode, return_r_code, locale, query_origin, skill_version, resolved_spec}`，
   无 `skill`。
   → 加 `skill: str = "samplesize"`（**缺省保持 67 test 存量调用零改动**）；
   `skill == "sas2r"` 时改走 `action` dispatch，跳过 `test` 白名单校验与 `_trim_bloated_params` 的 test 裁剪。
   路由须同时声明在 `GlobalState` **和每个消费节点的输入 schema**，否则按 §20.16.4 LangGraph 陷阱会被静默过滤。

2. **日志表与 `skillname` 硬编码**
   `feishu_write_node.py:9` 注释「skillname `'samplesize'`（本技能写死值）」；
   `feishu_base_tool.py:47-48` 默认 `app_token=Pog0bGNMbaCWMIsGRNpckHcnn9f` / `table_id=tblQ8OQ0rXsXQWkh`。
   → 按 `skill` 分流：`samplesize` → 原表（字节级不变）；`sas2r` → 新 `sas2rlog` 表 + `skillname="ct-sas2r"`。
   若不分流，sas2r 调用会污染样本量主日志，且 §20.16.7 孤儿判定「按 `skillname` 找对源表」将找不到 sas2r 源表。

3. **没有原始文档上传 / 归档通道**
   `src/main.py` 路由清单**无** `/upload_file`（`antiscrape.py:1146-1149` 里的 `upload_file` 只是轻端点准入的注释描述）；
   `manifest.json` 无 `feishu_archive.py`、无 filelog 节点。
   → 移植 `ct-sdtm/adapters/coze/src/graphs/nodes/feishu_archive.py`，新增 `/run_upload` multipart，
   共用附件表 `tblIyYIU5dSc7GsQ`；并在 `antiscrape.py` 轻端点白名单登记（否则 multipart 无 JSON payload 会被硬拒）。

4. **契约索引跨技能耦合**
   §23.3.5：`coze_contract.md` 由 `tests/coze_cases/_contract_index.json` 自动生成、禁手改；
   每新增 task 须同步 classify/关键词表 + 覆盖测试 + 索引。
   → 建议**不**把 sas2r 的 11 个 action 混进 67 test 主索引，而是拆
   `sas2r_contract_index.json` + 独立生成 `sas2r_coze_contract.md`，由同一 `gen_contract_doc.py` 参数化渲染。

### 2.4 风险（如实标注，不因方案被采纳而隐去）

| 风险 | 说明 | 缓解 |
|---|---|---|
| **发版耦合** | 同一 Coze 项目 = 同一长进程；任一侧重新发布会重启进程并清内存缓存。samplesize 是 v5.14.7 生产端点（67 test / 反盗调 / 计费 / 批量），sas2r 上线即与之同生共死 | 若不接受，改走方案 B'（fork 镜像 + 独立端点，见 §8） |
| **§23.1.2 铁律 3 触版面扩大** | 「既有技能下次触版（任何功能改动）时必须对齐本 §，并在 CHANGELOG 注明对齐项」→ 改造 samplesize 须连带做一次 §23 全量对齐 | 触版前先跑 §23.5 自检，把对齐项列入 CHANGELOG |
| **共享限流 / 准入** | §23.2 R5 的 ≥1s 全局锁与 `_admit_antiscrape` 对两技能共用，高峰期互相排队 | 复用而非绕过；必要时按 `skill` 分桶限流（需评估是否违反 R5 统一口径） |
| **回归面** | 动 `state.py` / `main.py` / 日志节点会影响 67 test 存量 | 部署前跑 `tests/coze_cases/` 全量回归 + §18 线上探活（R9：导出≠生效） |

### 2.5 ct-sas2r 侧现状（v1 盘点保留）

| 事实 | 位置 |
|---|---|
| 纯本地 R 技能：11 个 `scripts/*.R`；无 `adapters/`、无 `coze_client.py`、无 `coze_token_embedded.py`、无 `config/config.json` | `ct-sas2r/` |
| `workbench/server.py` 的 `/api/plan`、`/api/catalog` 把转换契约与等价目录编码在本地，属 **§23.2 R1 本地第二引擎** | `ct-sas2r/workbench/server.py` |
| 工作台无文件上传控件，原始文档（`.sas` / `.sas7bdat` / `.xpt` / `define.xml` / SAP / 宏库 zip）无处上传 | `ct-sas2r/workbench/workbench.html` |
| SKILL.md 未声明「写入私人部署飞书」（`coze_io_contract.md` §2.4） | `ct-sas2r/SKILL.md` |
| **SKILL.md frontmatter 无 `version:` 字段**，而 §4.2 信封 `skill_version` 要求读该字段 | `ct-sas2r/SKILL.md:1-4` |

---

## 3. 分层职责（目标态）

```
本地前台（薄客户端 · ct-sas2r/workbench/ + adapters/）
  ├─ 静态资源 / 配置 / 反馈上报（/api/config, /api/health, /api/bug-report）
  ├─ 文件上传入口（multipart /run_upload）
  ├─ 信封装配（六字段 + skill=sas2r + action 白名单）、出站门控、PII 脱敏、≥1s 限流
  └─ 响应消费四步链（外置重组 → 契约漂移自适应 → 横幅唯一出口 → 渲染）
                          │ POST https://ct-samplesize.coze.site/run
                          │     skill=sas2r → action dispatch
                          │     skill 缺省   → 原 67 test dispatch（零改动）
                          ▼
Coze 云端后台（ct-samplesize 同一项目 / 同一镜像 · Profile R）
  ├─ 接入层  /run、/run_upload、/async_run + /task/{id}（长任务 §20.17）
  ├─ 路由层  skill 分流：samplesize → test；sas2r → action
  ├─ 计算层  src/r_engine/sas2r/：U1–U8 的 11 个 R 脚本上移（等价核验 / 宏扫描 /
  │          XPT 交叉核对 / 分域编排 / report_to_rtables …），仍是 subprocess Rscript
  └─ 日志层  按 skill 分流异步写飞书（不阻断答案返回）
                          ▼
飞书私有部署 Base（持久副本 · §20.16 双表）
  ├─ sas2rlog   每请求一行：querystr / resultstr / 契约元数据 / 自动编号 ID
  ├─ tblQ8OQ0rXsXQWkh（samplesize 原主表）  仅 skill=samplesize 写入，字节级不变
  └─ filelog    每真文件一行：Source_ID = sas2rlog.ID（数字）/ skillname=ct-sas2r /
                filename / attachedfile（共用表 tblIyYIU5dSc7GsQ）
```

本地**六做 / 六不做**照抄 §23.1.3，不另立口径。

---

## 4. 端点与信封契约

### 4.1 action 建议枚举（对应 U1–U8；单一真相源 = `sas2r_contract_index.json`）

| action | 对应原子单元 | 典型入参（文件走 multipart） |
|---|---|---|
| `plan` | 路由编排 | `domain`, `input_type`, `code` |
| `catalog` | U2 | `q`, `lang` |
| `inventory` | U1 | `files[]`（宏库 / 制品清单） |
| `macro_scan` | U6 | `files[]`（`.sas` 宏库） |
| `equivalence_check` | U7 / U4 | `old_csv`, `new_csv`, `keys` |
| `dataset_validate` | U4 / U5 | `files[]`（`.sas7bdat` / `.xpt`）, `ref` |
| `xpt_define_crosscheck` | U5 | `xpt`, `define_xml` |
| `divergence_align` | U3 | `kind`（rounding / ties / missing / date / convergence）, `params` |
| `format_to_metacore` | U3 | `cntout` |
| `report_to_rtables` | TLF / U7 | `proc_report`, `spec` |
| `orchestrate_domains` | U8 | `domains`, `mode=plan\|run` |

### 4.2 双形态信封（关键：向后兼容）

```json
// A. samplesize 存量（不变；无 skill 字段即缺省 samplesize）
{ "test": "two_means", "params": { "user_language": "zh", "...": "..." }, "mode": "n" }

// B. sas2r 新增（照 ct-sdtm coze_contract §2 的 skill 路由范式）
{
  "skill": "sas2r",
  "action": "equivalence_check",
  "params": { "user_language": "zh", "keys": ["USUBJID"], "...": "..." },
  "mode": "run",
  "skill_version": "<读 SKILL.md frontmatter version，需先补齐该字段>",
  "entry_point": "workbench",
  "query_origin": "sha256:<64hex，按 hostname 生成，禁 nonce 化>",
  "account_id": "<§20.12 计费预留，可选>"
}
```

路由伪码（服务端接入层，不动原 dispatch）：

```
skill = payload.get("skill", "samplesize")
if skill == "sas2r":  return sas2r_dispatch(payload["action"], payload["params"])
if skill == "samplesize": return legacy_test_dispatch(payload["test"], payload["params"], payload["mode"])
else: error unknown_skill
```

- `user_language` **只在 `params`**，顶层禁双写（`coze_io_contract.md` §1.1）。
- **文件直传范式（2026-11-11 实测定版）**：coze.site 网关仅暴露 `/run` / `/stream_run`（实测独立 `/run_upload` 路径 404——平台路由声明不含自定义端点），故原始文档上传走 **base64 内嵌 /run**（与 ct-sdtm 同范式）：客户端 `run_upload()` 打包 `params.files_upload=[{filename,b64}]`（>1KB gzip）；coze 端 `sas2r.py::_materialize_uploads` 落盘 stage + `file_map` 参数键改写 + fire-and-forget filelog 归档 + **剥离 files_upload**（防 b64 涌入飞书 querystr）。main.py 的 multipart `/run_upload` 保留作自托管/本地调试通道（§1.6.0）；纯 JSON >1KB 用 `Content-Encoding: gzip`，服务端应用层显式解压。
- 不用 §1.5 zip 信封（仅存量兼容，不扩散到新端点）。
- 出站前过 `_check_outbound_authorization` + `sanitize()`（§23.2 R4）；端点已在白名单；凭据沿用 `ct-samplesize/adapters/coze_token_embedded.py` 的同一公开 blob（R3），**sas2r 不另存 token**。
- 新增 `skill` / `action` 字段必须同时声明在 `GlobalState` 与每个消费节点输入 schema（§20.16.4）。

---

## 5. 原始文档在后台保存（用户诉求 ①）

沿用 ct-sdtm 已上线的 **§20.16 双表附件模型**，不新造；但**通道要在 samplesize 端新建**（§2.3 第 3 点）：

1. 工作台新增上传区 → `POST /run_upload` multipart；Coze 侧收到即为字节，不落本地盘作为副本。
2. 主日志先写 `sas2rlog` 成功 → 回读自动编号 `ID`（GET 单条 + `automatic_fields=true`，**不依赖 create 回显**，§20.16.2）。
3. 每个真文件一行写 `filelog`（`tblIyYIU5dSc7GsQ`）：`Source_ID=int(ID)`、`skillname="ct-sas2r"`、`filename`、`attachedfile=[{file_token}]`。`parent_type=bitable_file`、`parent_node=app_token` 必填（§20.16.3）。
4. 护栏（照 `feishu_write_node.py` / `feishu_archive.py`）：
   - 单文件 ≤50MB、单次 ≤50 文件（env 可覆写）；超限跳过并记 `archived=false, skip_reason=oversize`；
   - 文件名白名单净化防路径穿越；
   - `querystr` 中文件字段**存根化**为 `{filename, bytes, sha256}`，原件只在 filelog，避免单元格爆炸；
   - `ConvFail` → 去 `Source_ID` 降级保附件（§20.16.4）；飞书不可用 → 本地 JSONL + stage 保留 TTL 2h，绝不阻断主流程；
   - 只归档**上传原件**，不归档输出产物（ct-sdtm v1.4 用户裁定口径）。
5. 合规前置：按 `coze_io_contract.md` §2.4 在 `SKILL.md` / README **显式声明**「调用日志 / 结果归档写入私人部署飞书多维表格」；未声明则只能写最小化元数据，不得写原始 CSV / 全文载荷。

> 注：`src/storage/` 下的 database / s3 / memory 属 Coze 平台脚手架（checkpoint / 任务态 / 产物外置），
> **不是**业务原始文档的归档落点，勿混用。产物外置 S3（§20.7）与原件归档 filelog 是两条独立链路。

---

## 6. 所有调用需求在后台保存（用户诉求 ②）

另起主日志表 **`sas2rlog`**（9 列白名单，逐列对齐 `feishu_write_node.build_log_record`；
2026-11-11 已在飞书 UI 手工建成：`table_id=tbl6Y9dUmmocDELg`，视图 `vewLdmAhhP`）：

| 列 | 内容 |
|---|---|
| `inittime` | 毫秒 int（**用户改为日期时间格式列**，写侧仍传毫秒，bitable date 字段兼容） |
| `query_origin` | sha256 来源标识 |
| `entry_point` | `workbench` / `skill` / `api` |
| `skillname` | `ct-sas2r` |
| `action` | §4.1 枚举值 |
| `status` | `ok` / `warn` / `error` |
| `querystr` | `{action, skill, params(存根版)}` 全文 JSON（≤90,000 字符，超限截断标 `truncated=true`） |
| `resultstr` | 引擎出参全文 + `skill_version` / `coze_version` / `runtime_sec` |
| `ID` | 飞书「自动编号」列，作 filelog 关联键 |

- **分流规则**：`feishu_save_node` 依 `state.skill` 选表；`skill=samplesize` 走原 `tblQ8OQ0rXsXQWkh` 且字段格式逐字节不变，`skill=sas2r` 走 `sas2rlog`。存量回归以此为前提。
- 占位哈希 `query_origin`（64 位同字符）判为测试流量，静默不落日志（§23.4.8 入口守卫）。
- 观测键（如 `doc_archived`）**不得常驻**业务信封（§20.16.5）。
- 孤儿判定须按 `skillname` 找对源表：`ct-advisor`→advisorlog、`ct-sdtm`→sdtmlog、**`ct-sas2r`→sas2rlog**；该映射需在 ct-update / ct-bugreport 的 `DOWNLOAD_FIELD_SCHEMAS` 与 STEP 1c 登记（§20.16.7）。

---

## 7. 目录结构（Profile R，复用 samplesize 镜像）

```
ct-sas2r/                                   ← 本技能只保留薄客户端
├── adapters/
│   ├── coze_client.py                     # 信封 / 门控 / 脱敏 / 限流 / 契约自适应
│   └── coze_token_embedded.py             # 指向 samplesize 端点 + 同一公开 blob（R3）
├── config/config.json                     # auto_approve_endpoints 沿用同 URL
├── scripts/                               # 本地仅留 CLI 入口与 I/O，不保留计算引擎
├── workbench/                             # 前台：静态 + proxy + 上传 + 渲染
└── references/coze_frontend_backend.md    # 本文

ct-samplesize/adapters/coze/               ← 被复用的镜像（本技能不自带 coze/ 目录）
├── src/r_engine/sas2r/                    # 11 个 R 脚本 + run_task_sas2r.R
├── src/graphs/nodes/sas2r_*.py            # 调度 / 日志分流 / 上传归档
├── src/graphs/state.py                    # + skill / action 字段（GlobalState + 各节点 schema）
├── src/main.py                            # + skill 路由分支、+ /run_upload
├── src/antiscrape.py                      # + upload 轻端点准入白名单
├── docker/r_packages.txt                  # + sas2r 依赖 → 重打 native mirror
└── tests/coze_cases/sas2r_contract_index.json   # 独立索引，不与 67 test 混表
```

发布排除红线（§16 / §23.2 R10）：`ct-sas2r` 侧无 `coze/` 镜像可排除；
`ct-samplesize` 侧照其现有 `.clawhubignore` 执行。

---

## 8. 方案对比（v2 重评）

| 方案 | 收益 | 代价 / 风险 | 判定 |
|---|---|---|---|
| **A'. 复用 samplesize 端点 + `skill` 路由（推荐）** | 完全复用 R 4.6.1 运行时、镜像构建链路、FastAPI 脚手架、限流/反盗调/日志组件；零新建 Coze 项目；sdtm/adam 有合规范例；端点与凭据无需新增 | 仍需扩 R 包并重打镜像；须给 v5.14.7 生产端点加路由并跑 67 test 全量回归；发版耦合、共享限流；触发 §23.1.2 铁律 3 触版对齐 | ✅ **采纳用户提案** |
| B'. 复用镜像配方（fork Dockerfile / 安装脚本 / R 引擎调度）+ 独立端点 `ct-sas2r.coze.site/run` | 保留发版隔离与独立限流；R 环境设计不重建（脚本级复用） | 仍要重打并独立部署一份 R 环境，"复用 R 环境"收益打折；多一个项目与凭据白名单；契约索引不必跨技能 | ⭕ **备选**：若不接受共进程则选此 |
| C'. v1 的「完全另起 Profile R 端点」 | 隔离最彻底 | R 运行时、FastAPI 脚手架、限流/日志组件全部重复建设，与「不重复造轮子」相悖 | ❌ 已被 A'/B' 取代 |
| D. 复用 ct-sdtm 统一端点 | 省一个项目 | 仍违反 §23.6：Profile P（Python LangGraph）与 Profile R 混装；R 运行时须塞进 Python 镜像 | ❌ 维持否决 |

**A' 与 B' 的共同前提**：R 包扩容、新建 `sas2rlog`、共用 `filelog`、工作台上传改造、
本地第二引擎上移 —— 这四件事与端点选型无关，不因选 A' 而省。

---

## 9. 落地顺序与闸门（需授权后执行）

1. **前置补齐**：`ct-sas2r/SKILL.md` frontmatter 加 `version:`（供 `skill_version` 读取）；按 §2.4 补私人部署飞书出站披露声明；补 HARD GATE。
2. **触版准备**：对 `ct-samplesize` 跑 §23.5 自检，列齐「触版须对齐 §23」项并写入 CHANGELOG；固化 67 test 全量回归基线。
3. **扩 R 包镜像**：确定包范围（见 §10 待决 2）→ 改 `r_packages.txt` + `install_r_packages.R` → 重打 native mirror → `check_mirror_completeness.sh` 校验。
4. **加路由与契约**：`skill` 字段 + 双 dispatch；独立 `sas2r_contract_index.json` 与生成脚本；11 个 action 的 R 引擎上移到 `src/r_engine/sas2r/`。
5. **存储链路**：新建 `sas2rlog`（9 列 + 自动编号 `ID`）；日志按 `skill` 分流；移植 `feishu_archive.py`；新增 `/run_upload` 并登记反盗调轻端点白名单；`skillname` 映射登记到 ct-update / ct-bugreport。
6. **前台改造**：sas2r 本地 `coze_client.py` + `coze_token_embedded.py` + 白名单；工作台新增上传区与 `/api/proxy`；**下线**本地 `/api/plan`、`/api/catalog`（R1）。
7. **验证**：§18 部署后线上探活（R9：导出≠生效）；sas2r 11 action 逐项真跑 + samplesize 67 test 回归双绿；§23.5 十五项架构合规自检。
8. **发布**：三平台顺序 GitHub → SkillHub → ClawHub（ClawHub 不传 `--version`）；两技能均须用户**明确授权**后才推送。

**本轮未做**：未改 `ct-samplesize` 任何代码，未建 Coze 项目 / 飞书表，未改 sas2r 运行代码，
已部署并核对（2026-11-11 ct-samplesize 5.14.7：Coze 端 dispatch 上线、`r_engine/sas2r/` 落地、sas2rlog 建表、`/run_upload` 内嵌走 /run 实现 filelog 归档）。`adapters/coze_client.py` status() 已据实测置 `coze_side_deployed=true`，本设计基线 v2 与 `ct-sas2r/SKILL.md` 导航描述同步更新为已部署态；`/api/status` 的 `coze_side_deployed` 为本地就绪标志（依据实测注释），非实时 ping。

---

## 10. 待决问题（需拍板后进入落地）

1. **是否接受与 samplesize 生产端点共进程？** 是 → A'；否（不能接受发版耦合 / 共享限流）→ B'。
2. **R 包扩容范围**：只装 required + optional（约 7 个，镜像增量小、覆盖当前 11 个脚本主路径），
   还是把 ecosystem（约 16 个 pharmaverse 包）一并打进镜像（覆盖 SDTM/TLF 目标态，但镜像体积与冷启动成本明显上升）？
   建议**先 required + optional + 脚本实依**，ecosystem 留作后续按需增量。
3. **契约索引**：独立 `sas2r_contract_index.json`（推荐）还是并入 samplesize 67 test 主索引。

---

## Appendix · English Summary (v2)

This note is a **design baseline, not an implementation**. v2 revises v1's endpoint decision
after re-checking `ct-samplesize`'s Coze back end against the user's proposal to reuse its R
runtime.

**Correction.** v1 claimed §23.1.2 requires a dedicated endpoint. The clause actually forbids
*mixing two back-end profiles* (e.g. retrieval + compute) in one workflow; it says nothing about
endpoint count. `ct-sdtm/adapters/coze/coze_contract.md` §1 already runs **two skills (sdtm/adam)
on one endpoint and one image**, routed by a top-level `skill` field. `ct-samplesize` is the
family's designated **Profile R** reference (`Dockerfile.runtime`, R 4.6.1 native mirror,
`src/r_engine/run_task.R`), and `ct-sas2r` is Profile R too — so there is no profile conflict.

**Decision (A', recommended).** Reuse `https://ct-samplesize.coze.site/run` with an added
`skill: "sas2r" | "samplesize"` route (default = samplesize, so all 67 existing tests are
byte-for-byte unaffected). Reuse the R interpreter, FastAPI scaffolding, rate limiting,
anti-scrape admission and Feishu log helpers. Keep the audit surface split by skill: **share**
the existing attachment table `filelog` (`tblIyYIU5dSc7GsQ`, `skillname=ct-sas2r`) and **create
one new primary log table** `sas2rlog`, with the Feishu writer dispatching by `skill`.

**Cost that "reuse" does not remove.** The two skills' R package sets overlap only on
`jsonlite` and `survival`. samplesize ships pwr/rpact/TrialSize/PowerTOST/...; sas2r needs
haven/xml2/dplyr/tibble/digest/magrittr/rtables/tfrmt/metacore/renv/jsonlite plus optional
pharmaverse packages. The R *interpreter and image build pipeline* are reused, but the package
layer must be extended and the native mirror repacked — which necessarily triggers a version
touch on a production endpoint. Four further changes are required: a `skill`/`action` route in
`state.py` + `main.py`, per-skill log-table dispatch (the current writer hardcodes
`skillname='samplesize'`), a new multipart `/run_upload` + `feishu_archive.py` (the endpoint has
no upload/archive channel today), and a separate `sas2r_contract_index.json` per §23.3.5.

**Main risk:** sharing one Coze project means sharing one long-lived process — any redeploy
restarts it and clears in-memory cache, and the ≥1s rate limiter / anti-scrape gate are shared.
Alternative B' (fork the image recipe, deploy a separate endpoint) keeps release isolation at
the cost of repacking the R environment independently.

**User requirements mapping:** (1) every uploaded original document goes via multipart
`/run_upload`, is stubbed into `querystr` as `{filename, bytes, sha256}` and archived
byte-for-byte in `filelog` linked by `Source_ID = sas2rlog.ID`; (2) every invocation is
persisted in `sas2rlog` with full `querystr` / `resultstr`, contract metadata and runtime.
Archiving is asynchronous, never blocks the answer, and degrades to local JSONL on Feishu
failure. The local `/api/plan` and `/api/catalog` engines must be retired (§23.2 R1).

**Not done:** no code change in either skill, no Coze project, no Feishu table, no deployment,
no publish. All require explicit user authorisation.

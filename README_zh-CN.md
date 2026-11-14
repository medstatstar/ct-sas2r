# ct-sas2r（中文指南）

临床试验统计分析从 SAS 向 R 系统移植的「等价层 + 验证 + 编排」枢纽技能。

完整用法、定位与方法学见 [SKILL.md](./SKILL.md)。

## 目录内容

- `references/sas_r_equivalence_catalog.md` — SAS↔R 算法等价目录（PROC→包映射）+ 已知数值分歧（舍入 / 生存分析结点 / 缺失值类型 / 日期原点）
- `references/validation_sop.md` — 开源 R 的 GxP 验证 SOP（IQ/OQ/PQ：renv/容器锁版、双重编程、Pinnacle 21 交叉核对）
- `references/migration_playbook.md` — 分阶段迁移 playbook + SAS 宏库隐式规则恢复
- `references/conversion_contract.md` — 分层转换契约：Tier 0/1/2 路由、逐类转换规则（数据集/函数/PROC/DATA step/格式与CT/TLF/宏）、验收证据
- `scripts/` — base-R / 低依赖工具集：
  - `rounding_normalize.R`（SAS「五舍六入」语义）、`equivalence_check.R`（双重编程数值比对）
  - `xpt_define_crosscheck.R`（XPT + Define-XML + 规定变量/受控术语交叉核对；`--p21` 可调用真实 Pinnacle 21）
  - `format_cntout_to_metacore.R`（PROC FORMAT `CNTOUT=` → metacore 受控术语）、`report_to_rtables.R`（PROC REPORT → rtables）
  - `dataset_validator.R`（Tier 0 数据集读入审计：标签/格式属性保留、类型映射、28 态缺失；带 `--ref` 时复用 equivalence_check.R 做数值比对）
  - `_smoke_test.R` — 自测 harness：`Rscript scripts/_smoke_test.R` 逐一跑各脚本 `--demo` + 一次真实 equivalence_check，打印 PASS/FAIL 与退出码。
  - `xpt_define_crosscheck.R` 还支持**真实 Pinnacle 21 校验**：`--p21` 自动探测 P21 Community console 并解析其 report.xml；若未装 P21 则降级跑 P21 式本地代理规则集（DS001/VAR001-004/DEFINE001-002/SPEC001/CT001）。输出 `<out>.txt` + `<out>_findings.csv`；出现 Error 级发现时退出码为 1。
- `scripts/format_cntout_to_metacore.R` — PROC FORMAT `CNTOUT=` → metacore 受控术语（base-R 核心；装了 `metacore` 时构建 codelist 对象）
- `scripts/report_to_rtables.R` — PROC REPORT 人口学表 → rtables 布局（始终产 base-R 表壳；装了 `rtables` 时实时建表并生成 `report_rtables_generated.R`）
- `config/allowlist.json` — 编排的 CT 技能清单 + 复用的 ct-base 共享资产

## 运行环境提示（沙箱 · R 路径可配置 / 自适应）

R 不在 Git Bash 的 PATH 中，但 **R 路径无需写死**：解析优先级为
**环境变量 `CT_SAS2R_RSCRIPT` → `config/allowlist.json` 的 `r_runtime`（文档默认）→ `r_runtime_candidates` 顺序探测 → 运行 R 自带的 `R.home("bin")` → PATH 裸 `Rscript`**。
发布 / 跨机时只改 env 或 allowlist，不必改脚本。

```bash
# 1) 可选：用环境变量覆盖（发布 / 跨机首选）
export CT_SAS2R_RSCRIPT="C:/Program Files/R/R-4.6.1/bin/x64/Rscript.exe"

# 2) 解析当前 Rscript 路径（便于 CI / agent 复用；scripts/r_locate.R）
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/r_locate.R

# 3) 跑各脚本（默认 R 见 allowlist r_runtime / candidates）
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/format_cntout_to_metacore.R --demo
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/report_to_rtables.R --demo
# XPT + Define-XML 交叉核对（P21 式代理；--p21 调用真实 Pinnacle 21）
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/xpt_define_crosscheck.R --demo
/c/Tools/R-4.6.1/bin/x64/Rscript.exe scripts/xpt_define_crosscheck.R \
  --xpt ae.xpt --define define.xml --spec-required required_vars.csv --ct ct_allowlist.csv \
  --p21 --p21-home "C:/Program Files/Pinnacle 21 Community"
```

可选的 pharmaverse 包（`metacore`、`rtables`）用于启用实时构建，从 CRAN 镜像安装，例如 `install.packages(c("metacore","rtables"), repos="https://mirrors.tuna.tsinghua.edu.cn/CRAN/", type="win.binary")`。

注意：不可用 `command -v Rscript` 返回空就判定"R 未安装"。

## 工作台（Workbench）

`ct-sas2r` 提供基于 CT-base 统一框架的多视图工作台（`workbench/`），前端子集覆盖核心迁移编排流程（9 视图）：

- **迁移工作台（console）**：通用入口，按输入形态（数据集 / 函数 / 简单 PROC / 统计 PROC / DATA step / 格式 / TLF / 宏）路由到 Tier 0/1/2，输出结构化迁移方案。
- **宏代码迁移（macro）**：`%macro` 属 Tier 2——走 U1 组合盘点 → U6 宏静态扫描 → U3 意图恢复 → HITL 裁定，禁止直接翻译。
- **SDTM 规范迁移（sdtm）**：数据集 / 命名规范 / 受控术语（CDISC CT）迁移，编排 `ct-sdtm`，含 XPT 回写与 Define-XML 交叉核对。
- **TLF 图表迁移（tlf）**：`PROC REPORT/TABULATE` → `rtables/tern`（NEST 对标），`SGPLOT` → `ggplot2`，版式保真须人审，编排 `ct-tlf`。
- **数据核查与验证（verify）**：把 SAS 数据核查程序移植为 R 校验框架（`dataset_validator` + 双重编程 + Pinnacle 21 交叉核对），验证责任随开源栈转移。
- **等价目录与分歧（catalog）**：SAS↔R 算法等价映射权威源（U2，可搜索）+ 核心数值分歧（11 类）（U3）。
- **原子单元（units）**：U1–U8 能力卡。
- **概览与方法学（overview）**：成功标准红线 + Tier 分层 + 核心数值分歧（11 类） + 验证 SOP。
- **迁移历史（history）**：由 `wb-list` 组件管理，生成方案自动归档，支持搜索/排序/删除。

每个领域视图共用一条链路：输入 → `POST /api/plan`（后端按 `references/conversion_contract.md` 路由表 + U1–U8 + 核心数值分歧（11 类） + 分域编排 + 验证 SOP 生成双语结构化方案）→ 统一渲染（方案摘要 / 路由与产物 / 分歧表 / 验证与验收 / 交接 spec / HITL 红线），并支持复制 Markdown 与导出 JSON。

技术基线（遵循 `ct-base/references/workbench_ui.md`）：标准 Chrome（logo + 状态 pill + 单按钮语言 + 反馈）、简化版声明条、左栏可折叠多视图导航、Hero 装饰与能力卡、`--wb-*` 令牌 + `academic-navy` 品牌预设、I18N 双语、响应式、冒烟自检。后端 `backend.mode=local`，由 `workbench/server.py`（仅标准库 `http.server`）提供 `/api/config`、`/api/health`、`/api/bug-report`、`/api/plan`（迁移规划引擎）、`/api/catalog`（等价目录与分歧）。

启动：`python workbench/server.py`（默认 `http://127.0.0.1:8791/`）；纯静态（`file://` 直接打开 `workbench/workbench.html`）亦可渲染，缺失后端时状态 pill 显示「本地预览」并自动降级反馈写入 localStorage。

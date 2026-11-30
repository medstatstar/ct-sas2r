# SAS↔R 算法等价目录（SAS↔R Equivalence Catalog）

> 全 CT 族唯一的 SAS↔R 算法映射权威来源。新增方法请在此登记，并标注默认值分歧与验证方式。配套 conversion_contract.md（输入路由）、validation_sop.md（验证）。

---

## 1. PROC / 功能 → R 包映射

| SAS | R（包/函数） | 等价度 | 备注 |
|---|---|---|---|
| PROC MIXED（MMRM） | `mmrm` | 高（点对点复刻） | 少数真正对标 PROC MIXED 的包 |
| PROC PHREG（Cox） | `survival::coxph` | 高 | ties 须显式一致（Efron/Breslow） |
| PROC GLM / REG | `lm` + `emmeans` | 高 | 交互/边际均值用 emmeans |
| PROC LOGISTIC | `glm(family=binomial)` + `emmeans` | 高 |  odds/OR 用 emmeans 取 |
| PROC LIFETEST（KM） | `survival` + `ggsurvfit` | 高 | 含 risk table、p 值 |
| PROC TTEST | `t.test` | 高 | 方差齐性选项对齐 |
| PROC FREQ | `fisher.test` / `chisq.test` | 高 | 确切检验选项对齐 |
| PROC UNIVARIATE | `summary` / `describe`(Hmisc) | 中 | 分位数算法略有差异 |
| PROC MEANS | `dplyr::summarise` / `skimr` | 高 | 简单汇总直接对标 |
| PROC SORT | `dplyr::arrange` | 高 | by + descending 映射 |
| PROC TRANSPOSE | `tidyr::pivot_longer/ wider` | 高 | 长/宽互换 |
| PROC SQL | `dbplyr` / `sqldf` / `dplyr` | 高 | 复杂 join 优先 dplyr |
| PROC REPORT / TABULATE | `rtables` + `tern` | 中-高 | 声明式 NEST 对标；复杂 COMPUTE 需复核 |
| PROC SGPLOT 等 | `ggplot2` + `ggsurvfit` | 高 | 图形语法 1:1 |
| PROC FORMAT | `metacore` 元数据 + `factor` | 中 | R 无原生 format，见 conversion_contract §1 |
| PROC IMPORT/EXPORT | `readr` / `haven` | 高 | XPT 用 `xportr` |
| 群体药代 NONMEM | `nlmixr2` / `rxode2` | 中（范式转换） | **单独评估、单独试点** |
| PROC COMPARE（数据集 QC） | `diffdf` | 高 | R 对应 SAS PROC COMPARE，变量/取值级 diff，双编 QC 核心 |
| PROC ANOVA / GLM（SS 类型） | `car::Anova(type=3)` / `aov` | 中-高 | SAS 默认 Type III；R `aov` 默认 Type I，须显式 `car::Anova(type=3)` |
| PROC GLIMMIX（广义混合） | `glmmTMB` / `lme4`+`emmeans` | 中 | 含随机效应的广义模型；优化器/链接函数须对齐 |
| PROC GENMOD（广义线性/GEE） | `glm` / `geepack::geeglm` | 高 | GEE 用 `geeglm`；聚集相关结构须对齐 |
| PROC FREQ（CMH / 分层） | `vcdExtra::CMHtest` / `mantelhaen.test` | 中 | 连续性校正 / 精确 vs 渐近默认不同，须登记 |
| PROC NPAR1WAY（非参） | `coin`（exact/asymptotic） | 中 | 精确 vs 渐近 p 值、连续性校正默认不同 |
| PROC FACTOR / PRINCOMP | `psych::fa` / `prcomp` / `factanal` | 中 | 提取/旋转算法与收敛默认需核对 |
| ADaM 数据集构建 | `admiral`（ADaM in R 资产库） | 高 | 模块化派生函数，替换 sponsor 自定义宏库 |
| SDTM 映射 | `sdtm.oak` + `metatools` | 中-高 | 声明式 raw→SDTM；`metatools` 做变量/CT/排序核对 |
| 分组序贯设计（GSD） | `gsDesign` / `rpact` | 中 | O'Brien-Fleming/Pocock 边界小数位可能分歧 |
| Table 1（基线表） | `tableone` / `gtsummary` | 高 | 连续+分类变量一次性汇总 |
| 贝叶斯 / 自适应设计 | `brms` / `rstan` / `gsDesign` / `rpact` | 高（R 领先） | SAS 受限，R 强项 |
| RTF / DOCX 表格输出 | `r2rtf` / `gt` / `flextable` / `tplyr` | 高 | CSR 级版式；`tplyr` 用稳定 rounding 消浮点差异 |
| PROC TABULATE / REPORT（ARD 汇总） | `cardx`（CDISC ARD 标准输出） | 中-高 | 源码来源 pharmaverse-tutorials §25–27：把汇总结果输出为符合 CDISC ARD 的结构；与 `rtables`/`tern` 互补 |
| FDA safety 汇总（AE/实验室） | `cardinal`（pharmaverse FDA safety 工作流） | 中-高 | 源码来源 pharmaverse-tutorials §30–31；`cardx` 产出 ARD → `cardinal` 组装 safety 图表 |
| SDTM 域级校验（补充） | `sdtmchecks` | 中-高 | 源码来源 pharmaverse-tutorials §11；与 `metatools`/`sdtm.oak` 组成 SDTM 三件套 |

---

## 2. 已知数值分歧（必须在 conversion/U3 显式对齐）
> 权威完整版与验收口径见 `conversion_contract.md` §5；本表为速查，与 SKILL.md §6、契约 §5 三处须一致。

| 分歧 | SAS 行为 | R 行为 | 处理 |
|---|---|---|---|
| 舍入 | half away from zero（0.5→1） | half to even（0.5→0） | `ct-r-backend/lib/rounding_normalize.R` 复刻 SAS 语义 |
| 生存 ties | Efron 默认可选 Breslow | `survival` 默认 Efron，须显式 | 在分析规范登记同一选项 |
| 缺失值 | 28 种（`.`,`.A`–`.Z`） | 单一 `NA` | 映射表/文档化；勿静默塌缩 |
| 日期原点 | 1960-01-01 | 1970-01-01（Excel 又不同） | 手工日期代码小心 |
| 收敛/自由度 | PROC 默认 | 包默认可能不同 | 对关键模型登记选项并核验 |
| 平方和类型(SS) | GLM/MIXED 默认 Type III | `aov`/`anova` 默认 Type I，`car::Anova` 默认 Type II | 用 `car::Anova(type=3)` 显式指定，SAP 登记选项 |
| MMRM 协方差/自由度 | PROC MIXED REPEATED（REML + Satterthwaite/KR） | `mmrm` 点对点复刻；`lme4` 默认可能不同 | 优先 `mmrm`（已验证对标）；`lme4`+`emmeans` 须在 SAP 登记 df 方法 |
| 随机数/种子 | `RANUNI`/`RAND`（特定生成器） | `set.seed`（默认 Mersenne-Twister）算法不同 | need-random 场景登记 `RNGkind()` 与 R 版本；跨语言种子不可重放 |
| 缺失排序位置 | 排序 NULL 在前 | `NA` 排序在后（`na.last`） | 排序前字符列 `NA→""` 或显式 `na.last=FALSE/TRUE` |
| 百分位数算法 | PROC UNIVARIATE 默认 PCTLDEF=5 | `quantile()` 默认 type 7（不同） | 显式 `type=2` 对齐 SAS 默认（PCTLDEF=5 ↔ type=2；type=6 对应 PCTLDEF=4；出处 CAMIS `r-sas-summary-stats.html`） |
| 非参连续性校正/精确-渐近 | CMH 等连续性校正默认不同 | `coin`/`mantelhaen.test` 选项不同 | 在分析规范登记连续性校正与精确/渐近选择 |

---

### 2b. SAS 跨行（across）函数语义（新增，源码来源 cycologist/sas-to-r）
> `ct-r-backend/lib/divergence_helpers.R` 提供以下 helper，供 `apply(df, 1, sas_row_*)` 使用：

| SAS 函数 | R 默认行为 | SAS 语义 | 处理 |
|---|---|---|---|
| `sum(of x1-xn)` | `sum()` 遇 NA 返回 NA | 忽略 NA；全缺失返回 **0** | `sas_row_sum()`（先滤 NA 再 sum） |
| `mean(of x1-xn)` | `mean(na.rm=FALSE)` 返回 NA | 忽略 NA；全缺失返回缺失 | `sas_row_mean()`（全缺失→NA） |
| `min/max(of x1-xn)` | NA 传播 | 忽略 NA；全缺失返回缺失 | `sas_row_min()` / `sas_row_max()` |
| `std(of x1-xn)` | `sd(5)` 返回 **NA** | 单值非缺失返回 **0**；n−1 分母 | `sas_row_sd()`（n==1→0） |
| `var(of x1-xn)` | `var(5)` 返回 **NA** | 单值非缺失返回 **0**；n−1 分母 | `sas_row_var()`（n==1→0） |
| `n(of x1-xn)` | 无直接对应 | 非缺失个数 | `sas_row_n()` |

> **注意**：SAS 的 `std/var` 单值返回 0 是最容易踩的坑——直接用 R `sd()/var()` 会静默产生 NA，导致整列下游差异。所有跨行统计须显式走上述 helper。

---

## 3. 验证方法
- **Golden test**：用公开数据集（如 CDISC PILOT、FDA 试点）跑 SAS 结果与 R 结果，登记为基准。
- **Double programming**：独立 R 重算 vs 翻译产物，diff 出"差异归因报告"（`ct-r-backend/lib/equivalence_check.R`）。
- **主流校验工具 交叉核对**：XPT/Define 经 `ct-r-backend/lib/xpt_define_crosscheck.R` 预检 + 主流校验工具 正式校验。
- **数值分歧脚本化对齐**：舍入用 `ct-r-backend/lib/rounding_normalize.R`；ties / 28 态缺失 / 日期原点用 `ct-r-backend/lib/divergence_helpers.R`（`survival_ties_align` / `sas_missing_map` / `sas_date_to_r`）；分位数 `type` 与缺失排序位置（`na.last`）亦可在 `divergence_helpers.R` 增补 helper；SS 类型（`car::Anova(type=3)`）/ MMRM 协方差·自由度（优先 `mmrm`）/ 随机数·种子（`RNGkind`）/ 非参连续性校正属建模决策，在 SAP 登记选项（不脚本化）。
- 详见 `validation_sop.md`。

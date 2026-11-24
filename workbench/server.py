#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ct-sas2r 工作台本地后端（仅标准库）。

职责（§7.3 轻量本地预览）：
  - 提供工作台静态资源（workbench.html / tokens.css / wb-list.* / icon.svg）。
  - 提供规划引擎端点：/api/plan（迁移方案）、/api/catalog（等价目录+分歧）——
    **本地回退引擎**（R1：Coze 端 action 上线后须下线，见 references/coze_frontend_backend.md §9.6）。
  - 提供 /api/proxy（转发 Coze 共用端点 skill=sas2r，adapters/coze_client.py 承载）
    与 /api/status（后台就绪态探测，不发真实请求）。
  - 提供 /api/config /api/health /api/bug-report（反馈归档）。
  - 提供 /api/llm（用户自带大模型直连：系统选项页「测试连接 / 问模型」），
    及 /api/proxy 的用户模型覆盖（llm_config 优先直连，Coze 默认回退）。

本后端是「枢纽」前端的规划/分析服务：真实 R 代码产出由 AI 智能体 / Coze 侧完成
（符合 SKILL.md 定位——枢纽只做等价层+验证+编排，实际构建调用已有 CT 技能）。
所有文本走 {zh,en} 元组，由 lang 参数选择，满足工作台双语要求。
"""

import json
import hashlib
import os
import re
import sys
import uuid
from http.server import HTTPServer, SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(HERE, "workbench.config.json")
FEEDBACK_PATH = os.path.join(HERE, "feedback_log.jsonl")
SKILL_DIR = os.path.dirname(HERE)
for _p in (SKILL_DIR, os.path.join(SKILL_DIR, "adapters")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

try:
    import coze_client  # ct-sas2r/adapters/coze_client.py
except Exception:  # pragma: no cover
    coze_client = None

try:
    import user_llm  # ct-sas2r/adapters/user_llm.py（用户自带大模型直连，ct-base §29.13 注入副本）
except Exception:  # pragma: no cover
    user_llm = None


# ---------------------------------------------------------------------------
# 用户自带大模型 · action → 提示词翻译层（技能特有，外置到本文件；§29.13 单一真源）
# 内核 user_llm 只持有通用兜底，叶子注册本技能翻译层后 build_messages_from_action 即走此逻辑。
# ---------------------------------------------------------------------------
def _sas2r_translate(action: str, params: dict, lang: str = "zh") -> list:
    """把结构化 action + params 翻译为 OpenAI 消息（ct-sas2r 领域提示词）。"""
    zh = lang == "zh"
    sys_msg = ("你是 SAS→R 迁移专家，服务于临床试验统计编程的等价迁移。"
               if zh else
               "You are a SAS→R migration expert for clinical-trial statistical programming, "
               "focused on equivalence migration.")
    if action == "plan":
        domain = (params or {}).get("domain") or "generic"
        itype = (params or {}).get("input_type") or "dataset"
        code = (params or {}).get("code") or ""
        if zh:
            user = (f"请为以下 SAS→R 迁移生成结构化方案。\n领域(domain): {domain}\n"
                    f"输入形态(input_type): {itype}\n"
                    + (f"参考代码/描述:\n{code}\n" if code else "")
                    + "\n请覆盖：路由与产物、Tier 分层与自主度、须核验的核心数值分歧、"
                      "验证 SOP、交接 spec（供智能体执行）、HITL 红线。")
        else:
            user = ("Generate a structured SAS→R migration plan.\n"
                    f"domain: {domain}\ninput_type: {itype}\n"
                    + (f"reference code/description:\n{code}\n" if code else "")
                    + "\nCover: route & artifacts, Tier & autonomy, numeric divergences "
                      "to verify, validation SOP, handoff spec, HITL red lines.")
    elif action == "catalog":
        q = (params or {}).get("q") or ""
        user = (f"请回答 SAS↔R 算法等价目录相关查询。{('查询: ' + q) if q else ''}"
                if zh else
                f"Answer a SAS↔R algorithm equivalence catalog query. {('query: ' + q) if q else ''}")
    else:
        user = (f"请处理 action={action} 的 SAS→R 迁移请求，参数：{json.dumps(params or {}, ensure_ascii=False)}"
                if zh else
                f"Handle SAS→R migration request action={action}, params: "
                f"{json.dumps(params or {}, ensure_ascii=False)}")
    return [{"role": "system", "content": sys_msg}, {"role": "user", "content": user}]


if user_llm:
    user_llm.set_action_translator(_sas2r_translate)


# ---------------------------------------------------------------------------
# 静态资源严格白名单（§25 C14）
# ---------------------------------------------------------------------------
# 防后端源码 / 上传文档泄露：仅放行工作台前端资产，其余路径一律 404。
# 新增页面资产务必同步此处，由 ct-base/scripts/workbench_page_audit.py
# 第 11 项 STATIC-ASSETS 机检守护（漏登记 → 页面 404 退化；闸门脚本漏装 → 放开 B 档红线）。
STATIC_ALLOW = {
    "workbench.html", "icon.svg", "workbench.config.json",
    "tokens.css", "wb-list.css", "wb-thinlink.css",
    "wb-list.js", "wb-deid.js", "wb-deid-gate.js", "wb-deid-page.js",
    "wb-capabilities.js", "wb-deid-i18n.js", "wb-deid-status.js",
    "wb-settings-page.js",
    "thin-links.js", "wb-thinlink.js",
    "wb-system-options.js",
}
_STATIC_MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
}


# ---------------------------------------------------------------------------
# 双语助手
# ---------------------------------------------------------------------------

def T(d, lang):
    """从 {zh,en} 元组取语言；非元组原样返回。"""
    if isinstance(d, dict) and ("zh" in d or "en" in d):
        return d.get(lang) or d.get("zh") or d.get("en")
    return d


# ---------------------------------------------------------------------------
# 核心数值分歧（11 类，所有 Tier 必经 equivalence_check.R 核验，conversion_contract §5）
# ---------------------------------------------------------------------------

DIVERGENCES = [
    {
        "id": "rounding",
        "name": {"zh": "舍入（四舍五入）", "en": "Rounding (half/rounding)"},
        "sas": {"zh": "half away from zero（0.5→1）", "en": "half away from zero (0.5→1)"},
        "r": {"zh": "half to even（0.5→0）", "en": "half to even (0.5→0)"},
        "handling": {"zh": "经 rounding_normalize.R 复刻 SAS 语义，禁止裸用 R 默认",
                     "en": "wrap with rounding_normalize.R; never use R default"},
    },
    {
        "id": "ties",
        "name": {"zh": "生存 ties", "en": "Survival ties"},
        "sas": {"zh": "Efron(默认)/Breslow", "en": "Efron (default) / Breslow"},
        "r": {"zh": "须显式指定一致", "en": "must be set explicitly to match"},
        "handling": {"zh": "survival_ties_align() 显式化 + 在 SAP 登记同一选项",
                     "en": "survival_ties_align() + register the same option in SAP"},
    },
    {
        "id": "missing",
        "name": {"zh": "缺失值（28 态）", "en": "Missing values (28 states)"},
        "sas": {"zh": "28 种（. .A–.Z）", "en": "28 states (. .A–.Z)"},
        "r": {"zh": "单一 NA", "en": "single NA"},
        "handling": {"zh": "sas_missing_map() 28 态显式化，绝不塌缩为单一 NA",
                     "en": "sas_missing_map() keeps 28 states explicit; never collapse"},
    },
    {
        "id": "date_origin",
        "name": {"zh": "日期原点", "en": "Date origin"},
        "sas": {"zh": "1960-01-01", "en": "1960-01-01"},
        "r": {"zh": "1970-01-01（Excel 又不同）", "en": "1970-01-01 (Excel differs)"},
        "handling": {"zh": "sas_date_to_r() 转换，手工日期代码小心",
                     "en": "sas_date_to_r() conversion; careful with hand-written dates"},
    },
    {
        "id": "convergence",
        "name": {"zh": "收敛 / 自由度", "en": "Convergence / DF"},
        "sas": {"zh": "PROC 默认", "en": "PROC default"},
        "r": {"zh": "包默认可能不同", "en": "package default may differ"},
        "handling": {"zh": "对关键模型在 SAP 登记选项并核验（建模决策，不脚本化）",
                     "en": "register in SAP for key models (modeling decision, not scripted)"},
    },
    {
        "id": "ss_type",
        "name": {"zh": "平方和类型 (SS)", "en": "Sums-of-squares type"},
        "sas": {"zh": "GLM/MIXED 默认 Type III", "en": "GLM/MIXED default Type III"},
        "r": {"zh": "aov/anova 默认 Type I；car::Anova 默认 Type II", "en": "aov/anova default Type I; car::Anova default Type II"},
        "handling": {"zh": "用 car::Anova(type=3) 显式指定，SAP 登记选项",
                     "en": "use car::Anova(type=3) explicitly; register in SAP"},
    },
    {
        "id": "mmrm_cov_df",
        "name": {"zh": "MMRM 协方差 / 自由度", "en": "MMRM covariance / DF"},
        "sas": {"zh": "PROC MIXED REPEATED（REML + Satterthwaite/KR）", "en": "PROC MIXED REPEATED (REML + Satterthwaite/KR)"},
        "r": {"zh": "mmrm 点对点复刻；lme4 默认可能不同", "en": "mmrm 1:1; lme4 default may differ"},
        "handling": {"zh": "优先 mmrm（已验证对标）；lme4+emmeans 须在 SAP 登记 df 方法",
                     "en": "prefer mmrm (validated); lme4+emmeans must register DF method in SAP"},
    },
    {
        "id": "rng_seed",
        "name": {"zh": "随机数 / 种子", "en": "Random number / seed"},
        "sas": {"zh": "RANUNI/RAND（特定生成器）", "en": "RANUNI/RAND (specific generator)"},
        "r": {"zh": "set.seed（默认 Mersenne-Twister）算法不同", "en": "set.seed (default Mersenne-Twister) differs"},
        "handling": {"zh": "need-random 场景登记 RNGkind() 与 R 版本；跨语言种子不可重放",
                     "en": "register RNGkind() & R version when randomness needed; seeds not portable"},
    },
    {
        "id": "na_sort",
        "name": {"zh": "缺失排序位置", "en": "Missing sort position"},
        "sas": {"zh": "排序 NULL 在前", "en": "NULL sorts first"},
        "r": {"zh": "NA 排序在后（na.last）", "en": "NA sorts last (na.last)"},
        "handling": {"zh": "排序前字符列 NA→\"\" 或显式 na.last=FALSE/TRUE",
                     "en": "before sort, NA→\"\" for char cols or set na.last=FALSE/TRUE"},
    },
    {
        "id": "quantile_algo",
        "name": {"zh": "百分位数算法", "en": "Quantile algorithm"},
        "sas": {"zh": "PROC UNIVARIATE 默认分位数算法", "en": "PROC UNIVARIATE default quantile algo"},
        "r": {"zh": "quantile() 默认 type 7（不同）", "en": "quantile() default type 7 (different)"},
        "handling": {"zh": "显式一致 type（如 type=6 对齐 SAS）",
                     "en": "set matching type explicitly (e.g. type=6 to match SAS)"},
    },
    {
        "id": "cc_exact",
        "name": {"zh": "非参连续性校正 / 精确-渐近", "en": "Nonparametric CC / exact-asymptotic"},
        "sas": {"zh": "CMH 等连续性校正默认不同", "en": "CMH continuity correction defaults differ"},
        "r": {"zh": "coin/mantelhaen.test 选项不同", "en": "coin/mantelhaen.test options differ"},
        "handling": {"zh": "在分析规范登记连续性校正与精确/渐近选择",
                     "en": "register continuity correction & exact/asymptotic choice in SAP"},
    },
]

DIV_APPLIES = {
    "macro": {"rounding", "missing", "date_origin", "ties", "convergence"},
    "sdtm": {"missing", "date_origin", "rounding"},
    "tlf": {"rounding", "missing", "date_origin", "ties"},
    "adam": {"rounding", "missing", "date_origin"},
    "analysis": {"rounding", "missing", "date_origin", "ties", "convergence"},
    "submission": {"missing", "date_origin", "rounding"},
    "verify": {"missing", "date_origin", "rounding"},
    "generic": {
        "dataset": {"missing", "date_origin", "rounding"},
        "function": {"rounding", "missing", "date_origin"},
        "simple_proc": {"rounding", "missing", "date_origin"},
        "stat_proc": {"rounding", "missing", "date_origin", "ties", "convergence"},
        "data_step": {"rounding", "missing", "date_origin"},
        "format": {"missing", "date_origin"},
        "tlf": {"rounding", "missing", "date_origin", "ties"},
        "macro": {"rounding", "missing", "date_origin", "ties", "convergence"},
    },
}


# ---------------------------------------------------------------------------
# 等价目录（sas_r_equivalence_catalog.md §1，权威 SAS↔R 算法映射）
# ---------------------------------------------------------------------------

CATALOG = [
    {"sas": "PROC MIXED（MMRM）", "r": "mmrm", "eq": {"zh": "高（点对点复刻）", "en": "High (point-to-point)"},
     "note": {"zh": "少数真正对标 PROC MIXED 的包", "en": "one of few mirroring PROC MIXED"}},
    {"sas": "PROC PHREG（Cox）", "r": "survival::coxph", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "ties 须显式一致（Efron/Breslow）", "en": "ties set explicitly"}},
    {"sas": "PROC GLM / REG", "r": "lm + emmeans", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "交互/边际均值用 emmeans", "en": "interactions/marginals via emmeans"}},
    {"sas": "PROC LOGISTIC", "r": "glm(family=binomial) + emmeans", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "odds/OR 用 emmeans 取", "en": "odds/OR via emmeans"}},
    {"sas": "PROC LIFETEST（KM）", "r": "survival + ggsurvfit", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "含 risk table、p 值", "en": "with risk table, p-value"}},
    {"sas": "PROC TTEST", "r": "t.test", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "方差齐性选项对齐", "en": "align variance-equality option"}},
    {"sas": "PROC FREQ", "r": "fisher.test / chisq.test", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "确切检验选项对齐", "en": "align exact-test option"}},
    {"sas": "PROC UNIVARIATE", "r": "summary / Hmisc::describe", "eq": {"zh": "中", "en": "Medium"},
     "note": {"zh": "分位数算法略有差异", "en": "quantile algorithm slightly differs"}},
    {"sas": "PROC MEANS", "r": "dplyr::summarise / skimr", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "简单汇总直接对标", "en": "simple summaries map directly"}},
    {"sas": "PROC SORT", "r": "dplyr::arrange", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "by + descending 映射", "en": "by + descending mapping"}},
    {"sas": "PROC TRANSPOSE", "r": "tidyr::pivot_longer/wider", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "长/宽互换", "en": "long/wide interchange"}},
    {"sas": "PROC SQL", "r": "dbplyr / sqldf / dplyr", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "复杂 join 优先 dplyr", "en": "prefer dplyr for complex joins"}},
    {"sas": "PROC REPORT / TABULATE", "r": "rtables + tern", "eq": {"zh": "中-高", "en": "Med-High"},
     "note": {"zh": "声明式 NEST 对标；复杂 COMPUTE 需复核", "en": "declarative NEST maps; complex COMPUTE review"}},
    {"sas": "PROC SGPLOT 等", "r": "ggplot2 + ggsurvfit", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "图形语法 1:1", "en": "grammar of graphics 1:1"}},
    {"sas": "PROC FORMAT", "r": "metacore 元数据 + factor", "eq": {"zh": "中", "en": "Medium"},
     "note": {"zh": "R 无原生 format", "en": "R has no native format"}},
    {"sas": "PROC IMPORT/EXPORT", "r": "readr / haven", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "XPT 用 xportr", "en": "use xportr for XPT"}},
    {"sas": "群体药代 NONMEM", "r": "nlmixr2 / rxode2", "eq": {"zh": "中（范式转换）", "en": "Medium (paradigm shift)"},
     "note": {"zh": "单独评估、单独试点", "en": "evaluate and pilot separately"}},
    {"sas": "PROC COMPARE（数据集 QC）", "r": "diffdf", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "R 对应 SAS PROC COMPARE，变量/取值级 diff，双编 QC 核心", "en": "R counterpart of PROC COMPARE; variable/value-level diff; dual-programming QC core"}},
    {"sas": "PROC ANOVA / GLM（SS 类型）", "r": "car::Anova(type=3) / aov", "eq": {"zh": "中-高", "en": "Med-High"},
     "note": {"zh": "SAS 默认 Type III；R aov 默认 Type I，须显式 car::Anova(type=3)", "en": "SAS default Type III; R aov default Type I; use car::Anova(type=3)"}},
    {"sas": "PROC GLIMMIX（广义混合）", "r": "glmmTMB / lme4+emmeans", "eq": {"zh": "中", "en": "Medium"},
     "note": {"zh": "含随机效应的广义模型；优化器/链接函数须对齐", "en": "Generalized mixed model; optimizer/link must align"}},
    {"sas": "PROC GENMOD（广义线性/GEE）", "r": "glm / geepack::geeglm", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "GEE 用 geeglm；聚集相关结构须对齐", "en": "GEE via geeglm; cluster correlation must align"}},
    {"sas": "PROC FREQ（CMH / 分层）", "r": "vcdExtra::CMHtest / mantelhaen.test", "eq": {"zh": "中", "en": "Medium"},
     "note": {"zh": "连续性校正 / 精确 vs 渐近默认不同，须登记", "en": "Continuity correction / exact-asymptotic defaults differ; register"}},
    {"sas": "PROC NPAR1WAY（非参）", "r": "coin（exact/asymptotic）", "eq": {"zh": "中", "en": "Medium"},
     "note": {"zh": "精确 vs 渐近 p 值、连续性校正默认不同", "en": "Exact vs asymptotic p; continuity correction defaults differ"}},
    {"sas": "PROC FACTOR / PRINCOMP", "r": "psych::fa / prcomp / factanal", "eq": {"zh": "中", "en": "Medium"},
     "note": {"zh": "提取/旋转算法与收敛默认需核对", "en": "Extraction/rotation algo & convergence defaults to verify"}},
    {"sas": "ADaM 数据集构建", "r": "admiral（ADaM in R 资产库）", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "模块化派生函数，替换 sponsor 自定义宏库", "en": "Modular derivation fns; replaces sponsor macro libs"}},
    {"sas": "SDTM 映射", "r": "sdtm.oak + metatools", "eq": {"zh": "中-高", "en": "Med-High"},
     "note": {"zh": "声明式 raw→SDTM；metatools 做变量/CT/排序核对", "en": "Declarative raw→SDTM; metatools for var/CT/sort checks"}},
    {"sas": "分组序贯设计（GSD）", "r": "gsDesign / rpact", "eq": {"zh": "中", "en": "Medium"},
     "note": {"zh": "O'Brien-Fleming/Pocock 边界小数位可能分歧", "en": "O'Brien-Fleming/Pocock boundary decimals may differ"}},
    {"sas": "Table 1（基线表）", "r": "tableone / gtsummary", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "连续+分类变量一次性汇总", "en": "Continuous+categorical summary in one pass"}},
    {"sas": "贝叶斯 / 自适应设计", "r": "brms / rstan / gsDesign / rpact", "eq": {"zh": "高（R 领先）", "en": "High (R leads)"},
     "note": {"zh": "SAS 受限，R 强项", "en": "Limited in SAS; strong in R"}},
    {"sas": "RTF / DOCX 表格输出", "r": "r2rtf / gt / flextable / tplyr", "eq": {"zh": "高", "en": "High"},
     "note": {"zh": "CSR 级版式；tplyr 用稳定 rounding 消浮点差异", "en": "CSR-grade layout; tplyr uses stable rounding to kill float drift"}},
]


# ---------------------------------------------------------------------------
# 分域编排（domain_orchestration.json 可执行镜像，U8）
# ---------------------------------------------------------------------------

DOMAIN_DISPATCH = {
    "SDTM": {"skill": "ct-sdtm", "verify": "xpt_define", "method": {"zh": "P21 / CDISC CORE", "en": "P21 / CDISC CORE"}},
    "ADaM": {"skill": "ct-adam", "verify": "equivalence", "method": {"zh": "golden test + P21", "en": "golden test + P21"}},
    "TLF": {"skill": "ct-tlf", "verify": "equivalence", "method": {"zh": "双重编程", "en": "double programming"}},
    "分析": {"skill": "ct-analysis", "verify": "equivalence", "method": {"zh": "golden test + 差异归因报告", "en": "golden test + diff report"}},
    "递交": {"skill": "ct-submission", "verify": "xpt_define", "method": {"zh": "P21 正式校验", "en": "P21 formal"}},
}

# 验证 SOP 步骤（validation_sop.md）
SOP_STEPS = [
    {"zh": "环境固化（renv.lock 锁版 + sessionInfo 留痕）", "en": "Env freeze (renv.lock + sessionInfo)"},
    {"zh": "IQ 安装确认：来源可信 + 版本/哈希核对", "en": "IQ: trusted source + version/hash"},
    {"zh": "OQ 运行确认：testthat 通过 + riskmetric + golden test", "en": "OQ: testthat + riskmetric + golden test"},
    {"zh": "PQ 性能确认：冻结数据端到端一致", "en": "PQ: end-to-end on frozen data"},
    {"zh": "双重编程：独立 R 重算 vs 翻译产物，出差异归因报告", "en": "Double programming: independent R vs translated"},
    {"zh": "P21 交叉核对：xpt_define_crosscheck.R 预检 + P21 正式", "en": "P21 crosscheck: xpt_define_crosscheck.R + P21"},
]


# ---------------------------------------------------------------------------
# 各 domain 的规划模板（SKILL.md §3 / conversion_contract §0.3）
# ---------------------------------------------------------------------------

def _divs_for(domain, input_type):
    if domain == "generic":
        ids = DIV_APPLIES["generic"].get(input_type or "dataset", set())
    else:
        ids = DIV_APPLIES.get(domain, set())
    out = []
    for d in DIVERGENCES:
        item = dict(d)
        item["applies"] = d["id"] in ids
        out.append(item)
    return out


DOMAIN_PLANS = {
    "macro": {
        "tier": "2",
        "summary": {"zh": "宏 %macro 迁移：绝不直接翻译。先做组合盘点(U1)与宏静态扫描(U6)，恢复意图(U3)，显式化规则，歧义即停交 HITL 裁定，裁定后才实现 R。",
                    "en": "%macro migration: never translate directly. Inventory (U1) + static scan (U6), recover intent (U3); stop at ambiguity for HITL; implement R only after sign-off."},
        "units": ["U1", "U6", "U3", "U4"],
        "target_skill": None,
        "r_artifacts": [{"zh": "恢复 spec（自然语言 + 规则清单）", "en": "recovery spec (prose + rule list)"},
                        {"zh": "R 包函数 + 单元测试（HITL 后）", "en": "R package functions + unit tests (post-HITL)"}],
        "scripts": ["inventory.R", "macro_scan.R"],
        "acceptance": [{"zh": "恢复 spec 经人确认", "en": "recovery spec confirmed by human"},
                       {"zh": "R 函数附单元测试通过", "en": "R functions pass unit tests"},
                       {"zh": "HITL 裁定记录归档", "en": "HITL decision records archived"}],
        "method": {"zh": "HITL 裁定 + 单测", "en": "HITL decision + unit tests"},
        "handoff": [{"zh": "提交宏源码 / autocall 库", "en": "submit macro source / autocall library"},
                    {"zh": "U1 组合盘点：扫描宏定义计数、被调用宏、NONMEM 标记", "en": "U1 inventory: macro defs, called macros, NONMEM markers"},
                    {"zh": "U6 宏静态扫描：抽签名/参数/调用图", "en": "U6 static scan: signatures/params/call graph"},
                    {"zh": "U3 意图恢复：写『实际在算什么 / 为什么』", "en": "U3 intent recovery: 'what it computes / why'"},
                    {"zh": "规则显式化 → 命名函数 + 单测", "en": "make rules explicit → named functions + tests"},
                    {"zh": "歧义处列待裁定项交 HITL（禁止 AI 猜测填补）", "en": "list open items for HITL (no AI guessing)"}],
        "hitl": [{"zh": "任何无法确定意图/无文档逻辑处 → 即停交 HITL 裁定", "en": "any undecidable intent / undocumented logic → stop for HITL"},
                 {"zh": "禁止直接给出 R 代码，须先交付恢复 spec", "en": "never emit R code first; deliver recovery spec first"}],
    },
    "sdtm": {
        "tier": "0",
        "summary": {"zh": "SDTM 规范迁移：经 U8 编排驱动 ct-sdtm，输出合规 XPT + Define-XML。受控术语以 CDISC CT 为真相源。",
                    "en": "SDTM spec migration: U8 orchestrates ct-sdtm → compliant XPT + Define-XML. CDISC CT is source of truth."},
        "units": ["U4", "U2", "U8"],
        "target_skill": "ct-sdtm",
        "r_artifacts": [{"zh": "*.xpt（xportr 回写，带标签/格式）", "en": "*.xpt (xportr, with labels/formats)"},
                        {"zh": "define.xml", "en": "define.xml"}],
        "scripts": ["xpt_define_crosscheck.R"],
        "acceptance": [{"zh": "读取无损 + 标签/格式挂载核对", "en": "lossless read + label/format mount check"},
                       {"zh": "全部取值在 CDISC CT 允许集内", "en": "all values within CDISC CT permitted set"},
                       {"zh": "XPT/Define 经 xpt_define_crosscheck.R + P21 通过", "en": "XPT/Define pass xpt_define_crosscheck.R + P21"}],
        "method": {"zh": "P21 / CDISC CORE", "en": "P21 / CDISC CORE"},
        "handoff": [{"zh": "识别 SAS 来源形态（.sas7bdat/.xpt/PROC/%macro/PROC FORMAT CNTOUT）", "en": "identify SAS source form (.sas7bdat/.xpt/PROC/%macro/CNTOUT)"},
                    {"zh": "U4 路由：数据集→Tier0；格式→Tier1；宏→Tier2", "en": "U4 route: dataset→Tier0; format→Tier1; macro→Tier2"},
                    {"zh": "U8 编排 ct-sdtm 跑一遍并比对", "en": "U8 orchestrate ct-sdtm and compare"},
                    {"zh": "xportr 回写 XPT + 生成 Define-XML", "en": "xportr rewrite XPT + generate Define-XML"},
                    {"zh": "xpt_define_crosscheck.R 预检 + P21 正式校验", "en": "xpt_define_crosscheck.R gate + P21 formal"}],
        "hitl": [{"zh": "PROC FORMAT 范围/非双射格式 → 显式切点逻辑，禁止朴素查表", "en": "range/non-bijective formats → explicit cut logic, no naive lookup"}],
    },
    "tlf": {
        "tier": "1",
        "summary": {"zh": "TLF/图表迁移：经 U8 编排 ct-tlf，PROC REPORT/TABULATE→rtables/tern（NEST 对标），SGPLOT→ggplot2。版式保真需人审。",
                    "en": "TLF/chart migration: U8 orchestrates ct-tlf; REPORT/TABULATE→rtables/tern (NEST), SGPLOT→ggplot2. Layout needs review."},
        "units": ["U4", "U7", "U8"],
        "target_skill": "ct-tlf",
        "r_artifacts": [{"zh": "*.rtf（tfrmt 控制字体/边框/分页）", "en": "*.rtf (tfrmt controls font/border/page)"},
                        {"zh": "*.csv / 图（ggplot2/ggsurvfit）", "en": "*.csv / figures (ggplot2/ggsurvfit)"}],
        "scripts": ["report_to_rtables.R", "equivalence_check.R"],
        "acceptance": [{"zh": "数值过 equivalence_check.R 容差内一致", "en": "numbers within tolerance via equivalence_check.R"},
                       {"zh": "TLF diff checklist 逐项比对（计数/顺序/分母/脚注/分页/着色/坐标轴）", "en": "TLF diff checklist (counts/order/denom/footnote/page/color/axis)"},
                       {"zh": "提交物 RTF/PDF 视觉复审", "en": "submission RTF/PDF visual review"}],
        "method": {"zh": "双重编程", "en": "double programming"},
        "handoff": [{"zh": "提交 SAS 输出（PROC REPORT/TABULATE/SGPLOT 源码或成品）", "en": "submit SAS output (REPORT/TABULATE/SGPLOT source or artifact)"},
                    {"zh": "U4 路由：REPORT/TABULATE→rtables NEST；SGPLOT→ggplot2", "en": "U4 route: REPORT/TABULATE→rtables NEST; SGPLOT→ggplot2"},
                    {"zh": "report_to_rtables.R 生成 rtables 表壳 + 建表脚本", "en": "report_to_rtables.R builds rtables shell + script"},
                    {"zh": "分母/参考人群显式化（admiral/tern 辅助函数）", "en": "denominator/ref population explicit (admiral/tern)"},
                    {"zh": "舍入经 rounding_normalize.R；KM ties 与 SAS 一致", "en": "rounding via rounding_normalize.R; KM ties match SAS"},
                    {"zh": "U7 平行运行 + 双重编程差异归因", "en": "U7 parallel run + double-programming diff"}],
        "hitl": [{"zh": "版式/视觉差异（分页、着色、字体）标记为预期差异并文档化，不静默修复", "en": "layout/visual diffs documented as expected, not silently 'fixed'"}],
    },
    "adam": {
        "tier": "0",
        "summary": {"zh": "ADaM 规范迁移：经 U8 编排驱动 ct-adam，admiral derive_vars_* 逐层对齐派生逻辑，golden test + P21 核验。",
                    "en": "ADaM migration: U8 orchestrates ct-adam; admiral derive_vars_* aligned stepwise, golden test + P21."},
        "units": ["U4", "U2", "U7", "U8"],
        "target_skill": "ct-adam",
        "r_artifacts": [{"zh": "ADSL/ADAE 等 *.xpt（admiral 派生）", "en": "ADSL/ADAE *.xpt (admiral derived)"},
                        {"zh": "golden test 比对报告", "en": "golden test comparison report"}],
        "scripts": ["equivalence_check.R", "dataset_validator.R"],
        "acceptance": [{"zh": "派生变量逐层对齐（中间结果比对，不只比终态）", "en": "derived vars aligned stepwise (intermediate, not only final)"},
                       {"zh": "CHG/PCHG 等数值经 equivalence_check.R 容差内一致", "en": "CHG/PCHG within tolerance via equivalence_check.R"},
                       {"zh": "golden test + P21 通过", "en": "golden test + P21 pass"}],
        "method": {"zh": "golden test + P21", "en": "golden test + P21"},
        "handoff": [{"zh": "识别 SAS 来源形态（ADaM 生成程序 / .sas7bdat / .xpt）", "en": "identify SAS source (ADaM generator / .sas7bdat / .xpt)"},
                    {"zh": "U4 路由：确定性派生→Tier0；含隐式规则→Tier1/2", "en": "U4 route: deterministic→Tier0; implicit rules→Tier1/2"},
                    {"zh": "U8 编排 ct-adam 用 admiral 重跑派生链", "en": "U8 orchestrates ct-adam to rerun derivation chain"},
                    {"zh": "U7 双重编程比对 CHG/PCHG 与基线标记", "en": "U7 double programming on CHG/PCHG and baseline flags"},
                    {"zh": "过 equivalence_check.R 出等价证据并归档", "en": "produce equivalence evidence via equivalence_check.R"}],
        "hitl": [{"zh": "任何无文档派生规则 → 交 HITL 确认语义", "en": "any undocumented derivation rule → HITL confirmation"}],
    },
    "analysis": {
        "tier": "0",
        "summary": {"zh": "统计分析迁移：经 U8 编排驱动 ct-analysis，MIXED→mmrm / PHREG→survival / GLM·LOGISTIC→lm·glm / LIFETEST→ggsurvfit；默认值分歧须显式登记。",
                    "en": "Analysis migration: U8 orchestrates ct-analysis; MIXED→mmrm, PHREG→survival, GLM/LOGISTIC→lm/glm, LIFETEST→ggsurvfit; defaults must be registered."},
        "units": ["U2", "U3", "U4", "U7", "U8"],
        "target_skill": "ct-analysis",
        "r_artifacts": [{"zh": ".R 分析脚本 + 结构化估计表", "en": ".R analysis script + structured estimates"},
                        {"zh": "golden test + 差异归因报告", "en": "golden test + diff attribution report"}],
        "scripts": ["equivalence_check.R", "divergence_helpers.R"],
        "acceptance": [{"zh": "ties（Efron/Breslow）、链接函数、收敛判据/自由度显式登记并与 SAS 一致", "en": "ties, link, convergence/DF explicitly registered and matched to SAS"},
                       {"zh": "估计值/SE/p 值/CI 经 equivalence_check.R 容差内一致", "en": "estimates/SE/p/CI within tolerance via equivalence_check.R"},
                       {"zh": "超容差即差异归因并登记 SAP 选项", "en": "out-of-tolerance → diff attribution + SAP option registration"}],
        "method": {"zh": "golden test + 差异归因", "en": "golden test + diff attribution"},
        "handoff": [{"zh": "提交 SAS 分析程序（PROC MIXED/PHREG/GLM/LOGISTIC/LIFETEST）", "en": "submit SAS analysis programs (MIXED/PHREG/GLM/LOGISTIC/LIFETEST)"},
                    {"zh": "U2 查等价目录，确定 R 包与调用形态", "en": "U2 equivalence catalog for R package mapping"},
                    {"zh": "U3 核心数值分歧对齐（survival_ties_align / 舍入垫片）", "en": "U3 align core divergences (ties / rounding shim)"},
                    {"zh": "U8 编排 ct-analysis 重跑模型并结构化提取结果", "en": "U8 orchestrates ct-analysis rerun + structured extraction"},
                    {"zh": "U7 双重编程 + golden test 差异归因", "en": "U7 double programming + golden test diff"}],
        "hitl": [{"zh": "收敛失败/自由度争议等建模决策 → SAP 登记并交人裁定", "en": "convergence/DF modeling decisions → SAP registration + human decision"}],
    },
    "submission": {
        "tier": "1",
        "summary": {"zh": "递交物迁移：经 U8 编排驱动 ct-submission，xportr 生成 XPT / Dataset-JSON + Define-XML + eCTD Module 5，P21 正式校验。",
                    "en": "Submission migration: U8 orchestrates ct-submission; xportr XPT/Dataset-JSON + Define-XML + eCTD Module 5, P21 formal validation."},
        "units": ["U4", "U5", "U7", "U8"],
        "target_skill": "ct-submission",
        "r_artifacts": [{"zh": "*.xpt / Dataset-JSON（xportr）", "en": "*.xpt / Dataset-JSON (xportr)"},
                        {"zh": "define.xml + eCTD Module 5 目录", "en": "define.xml + eCTD Module 5 tree"}],
        "scripts": ["xpt_define_crosscheck.R", "validation_bundle.R"],
        "acceptance": [{"zh": "标签/类型/格式与 Define-XML 一致", "en": "labels/types/formats consistent with Define-XML"},
                       {"zh": "xpt_define_crosscheck.R 预检 + P21 正式校验通过", "en": "xpt_define_crosscheck.R precheck + P21 formal pass"},
                       {"zh": "validation_bundle.R 打包可追溯证据", "en": "validation_bundle.R traceable evidence bundle"}],
        "method": {"zh": "P21 正式校验 + 监管格式合规", "en": "P21 formal + regulatory format"},
        "handoff": [{"zh": "提交 SAS 递交物（.xpt / define.xml / Dataset-JSON）", "en": "submit SAS submission artifacts (.xpt / define.xml / Dataset-JSON)"},
                    {"zh": "U4 路由：数据集→Tier0；元数据+显示格式→Tier1", "en": "U4 route: dataset→Tier0; metadata+display→Tier1"},
                    {"zh": "U8 编排 ct-submission 用 xportr 回写合规 XPT", "en": "U8 orchestrates ct-submission xportr rewrite"},
                    {"zh": "xpt_define_crosscheck.R 交叉核对 + P21 正式校验", "en": "xpt_define_crosscheck.R crosscheck + P21 formal"},
                    {"zh": "U5 打包 IQ/OQ/PQ + 双重编程证据", "en": "U5 bundle IQ/OQ/PQ + double programming evidence"}],
        "hitl": [{"zh": "监管格式差异须文档化并经人确认，不静默修复", "en": "regulatory format diffs documented + human confirmed, not silently fixed"}],
    },
    "verify": {
        "tier": "0",
        "summary": {"zh": "数据核查/验证功能迁移：把 SAS 数据 QC 程序迁移到 R 验证框架（U5 验证 SOP + U7 双重编程 + dataset_validator），责任从 SAS 厂商转移到贵司。",
                    "en": "Data verification migration: port SAS data-QC to R validation framework (U5 SOP + U7 double programming + dataset_validator); verification responsibility shifts from SAS vendor to you."},
        "units": ["U5", "U7", "U4"],
        "target_skill": None,
        "r_artifacts": [{"zh": "数据审计脚本（dataset_validator.R）", "en": "data audit script (dataset_validator.R)"},
                        {"zh": "差异归因报告（equivalence_check.R）", "en": "diff report (equivalence_check.R)"},
                        {"zh": "验证证据包（validation_bundle.R）", "en": "validation bundle (validation_bundle.R)"}],
        "scripts": ["dataset_validator.R", "equivalence_check.R", "xpt_define_crosscheck.R", "validation_bundle.R"],
        "acceptance": [{"zh": "数据集审计 R1–R5 通过（无损读入/属性保留/类型映射/28 态缺失保留）", "en": "dataset audit R1–R5 (lossless/attrs/types/28-state missing)"},
                       {"zh": "等价比对在容差内一致", "en": "equivalence compare within tolerance"},
                       {"zh": "P21 交叉核对通过", "en": "P21 crosscheck pass"}],
        "method": {"zh": "IQ/OQ/PQ + 双重编程 + P21", "en": "IQ/OQ/PQ + double programming + P21"},
        "handoff": [{"zh": "梳理 SAS 数据核查程序（PROC COMPARE / 自定义 checks / P21 式校验）", "en": "catalog SAS data-verification programs (PROC COMPARE / custom / P21-style)"},
                    {"zh": "映射到 R：dataset_validator.R 读入审计，equivalence_check.R 双重编程比对", "en": "map to R: dataset_validator.R audit, equivalence_check.R compare"},
                    {"zh": "建立 golden test（CDISC PILOT / FDA 试点公开集）作基准", "en": "establish golden test (CDISC PILOT / FDA pilot) as baseline"},
                    {"zh": "U5 固化环境（renv.lock + sessionInfo）并跑 IQ/OQ/PQ", "en": "U5 freeze env (renv.lock + sessionInfo); run IQ/OQ/PQ"},
                    {"zh": "xpt_define_crosscheck.R 预检 + P21 正式校验", "en": "xpt_define_crosscheck.R gate + P21 formal"},
                    {"zh": "validation_bundle.R 打包可追溯证据", "en": "validation_bundle.R bundles traceable evidence"}],
        "hitl": [{"zh": "任何无文档的核查规则 → 交 HITL 确认语义", "en": "any undocumented check rule → confirm via HITL"}],
    },
}

# generic 路由表（conversion_contract §0.3）
GENERIC_ROUTES = {
    "dataset": {"tier": "0", "units": ["U4", "U2"], "target": None, "scripts": ["dataset_validator.R", "xpt_define_crosscheck.R"],
                "summary": {"zh": "数据集 .sas7bdat/.xpt：无损读入（haven/xportr），保留标签/格式/28 态缺失，经 xpt_define_crosscheck.R + P21 回写合规 XPT。",
                            "en": "Dataset .sas7bdat/.xpt: lossless read (haven/xportr), keep labels/formats/28-state missing; xpt_define_crosscheck.R + P21 for compliant XPT."},
                "artifacts": [{"zh": "*.rds（内部）/ *.xpt（提交）", "en": "*.rds (internal) / *.xpt (submission)"}],
                "acceptance": [{"zh": "读取行数/变量数一致；标签/格式挂载核对", "en": "row/col counts match; label/format mount check"},
                               {"zh": "回写 XPT 经 P21 通过", "en": "rewritten XPT passes P21"}]},
    "function": {"tier": "0", "units": ["U4", "U3"], "target": None, "scripts": ["rounding_normalize.R"],
                 "summary": {"zh": "函数 / PROC FCMP：纯计算 1:1；含 SAS 语义（1960 原点/舍入）须套 rounding_normalize.R，附 testthat 单测。",
                             "en": "Function / PROC FCMP: pure compute 1:1; SAS-semantic wrapped by rounding_normalize.R; add testthat."},
                 "artifacts": [{"zh": ".R 函数文件 + 单测", "en": ".R function + unit tests"}],
                 "acceptance": [{"zh": "testthat 单测通过（含边界与缺失值用例）", "en": "testthat passes (incl. boundary & missing cases)"}]},
    "simple_proc": {"tier": "0", "units": ["U4", "U2"], "target": None, "scripts": ["equivalence_check.R"],
                    "summary": {"zh": "简单确定性 PROC（SORT/TRANSPOSE/MEANS）：dplyr/tidyr 直接对标，结果可复现，直接 accept。",
                                "en": "Simple deterministic PROC (SORT/TRANSPOSE/MEANS): dplyr/tidyr direct map, reproducible, accept directly."},
                    "artifacts": [{"zh": ".R 脚本", "en": ".R script"}],
                    "acceptance": [{"zh": "行数 / 汇总值比对一致", "en": "row counts / summary values match"}]},
    "stat_proc": {"tier": "0", "units": ["U4", "U2", "U3", "U7"], "target": None, "scripts": ["equivalence_check.R"],
                  "summary": {"zh": "统计 PROC（MIXED/PHREG/GLM/LOGISTIC/LIFETEST）：有成熟对应包，但须过 equivalence_check.R 出等价证据，默认值分歧须登记。",
                              "en": "Statistical PROC: mature R packages, but must pass equivalence_check.R; default divergences registered."},
                  "artifacts": [{"zh": ".R 分析脚本 + 结果表 + 等价报告", "en": ".R script + result tables + equivalence report"}],
                  "acceptance": [{"zh": "必过 equivalence_check.R（容差内一致；超容差即差异归因并登记 SAP 选项）", "en": "must pass equivalence_check.R (within tolerance; else diff + SAP option)"}]},
    "data_step": {"tier": "1", "units": ["U4", "U3"], "target": None, "scripts": ["equivalence_check.R"],
                  "summary": {"zh": "复杂 DATA step（多步 retain/by group/数组循环）：dplyr/data.table 表达，逻辑保真需人复核，禁止只比终态。",
                              "en": "Complex DATA step: dplyr/data.table; fidelity needs review; never compare only final state."},
                  "artifacts": [{"zh": ".R 草稿 + 差异清单", "en": ".R draft + diff list"}],
                  "acceptance": [{"zh": "草稿 + 中间步骤比对差异清单 + 人工 accept", "en": "draft + intermediate-step diff + human accept"}]},
    "format": {"tier": "1", "units": ["U4", "U3"], "target": None, "scripts": ["format_cntout_to_metacore.R"],
               "summary": {"zh": "格式/标签/受控术语（PROC FORMAT/LABEL/CDISC CT）：转 metacore 元数据 + factor；CT 以 CDISC Library 为真相源，28 态缺失不塌缩。",
                           "en": "Format/label/CT: metacore metadata + factor; CT source = CDISC Library; 28-state missing not collapsed."},
               "artifacts": [{"zh": "metacore 元数据 + factor 化数据 + 解码映射 CSV + XPT", "en": "metacore + factor data + decode CSV + XPT"}],
               "acceptance": [{"zh": "逐变量标签一致；全部取值在 CT 允许集内", "en": "per-variable labels match; all values in CT set"}]},
    "tlf": {"tier": "1", "units": ["U4", "U7"], "target": "ct-tlf", "scripts": ["report_to_rtables.R", "equivalence_check.R"],
            "summary": {"zh": "TLF（REPORT/TABULATE/SGPLOT）：rtables/tern NEST 对标，SGPLOT→ggplot2；版式保真需人审。",
                        "en": "TLF (REPORT/TABULATE/SGPLOT): rtables/tern NEST, SGPLOT→ggplot2; layout needs review."},
            "artifacts": [{"zh": "*.rtf / *.csv / 图", "en": "*.rtf / *.csv / figures"}],
            "acceptance": [{"zh": "数值过 equivalence_check.R；TLF diff checklist 逐项 accept", "en": "numbers via equivalence_check.R; TLF diff checklist accept"}]},
    "macro": {"tier": "2", "units": ["U1", "U6", "U3", "U4"], "target": None, "scripts": ["inventory.R", "macro_scan.R"],
              "summary": {"zh": "宏 %macro：绝不直接翻译。U1 盘点 + U6 静态扫描 + U3 意图恢复，歧义即停交 HITL。",
                          "en": "%macro: never translate directly. U1 inventory + U6 scan + U3 intent recovery; stop for HITL."},
              "artifacts": [{"zh": "恢复 spec + R 包函数（HITL 后）", "en": "recovery spec + R functions (post-HITL)"}],
              "acceptance": [{"zh": "恢复 spec 经人确认 + R 函数单测", "en": "recovery spec confirmed + R unit tests"}]},
}


def build_plan(domain, input_type, lang):
    """构造结构化迁移方案（双语）。"""
    if domain == "generic":
        route = GENERIC_ROUTES.get(input_type or "dataset", GENERIC_ROUTES["dataset"])
        tier = route["tier"]; units = route["units"]; target = route.get("target")
        summary = route["summary"]; artifacts = route["artifacts"]
        acceptance = route["acceptance"]; scripts = route["scripts"]
        if input_type in ("stat_proc", "tlf", "data_step", "format"):
            method = {"zh": "golden test + 双重编程 + P21", "en": "golden test + double programming + P21"}
        else:
            method = {"zh": "golden test + P21", "en": "golden test + P21"}
        handoff = [
            {"zh": "识别输入形态并 U4 路由到 Tier " + tier, "en": "identify input form and U4 route to Tier " + tier},
            {"zh": "按契约逐类细则转换（conversion_contract §1/§2）", "en": "convert per contract class rules (§1/§2)"},
            {"zh": "过 equivalence_check.R 出等价证据（核心数值分歧）", "en": "produce equivalence evidence via equivalence_check.R (core divergences)"},
            {"zh": "Tier0 直接 accept；Tier1 复核后 accept；Tier2 交 HITL", "en": "Tier0 accept; Tier1 review-then-accept; Tier2 HITL"},
        ]
        hitl = [{"zh": "任何歧义/无文档逻辑 → 即停交 HITL（ct-base §22.1）", "en": "any ambiguity → stop for HITL (ct-base §22.1)"}]
    else:
        plan = DOMAIN_PLANS.get(domain, DOMAIN_PLANS["verify"])
        tier = plan["tier"]
        if domain == "sdtm" and input_type == "macro":
            tier = "2"; units = ["U1", "U6", "U3", "U4"]; target = None
            scripts = ["inventory.R", "macro_scan.R"]
            summary = {"zh": "SDTM 规范迁移（宏来源）：宏态须先恢复意图(U6/U3)再编排 ct-sdtm，禁止直接翻译。",
                       "en": "SDTM migration (macro source): recover intent (U6/U3) before ct-sdtm; no direct translation."}
        else:
            units = plan["units"]; target = plan.get("target_skill")
            scripts = plan["scripts"]; summary = plan["summary"]
        artifacts = plan["r_artifacts"]; acceptance = plan["acceptance"]
        method = plan["method"]; handoff = plan["handoff"]; hitl = plan["hitl"]

    autonomy = {
        "0": {"zh": "可直接 accept（高置信 + 等价证据）", "en": "accept directly (high confidence + evidence)"},
        "1": {"zh": "AI 起草，需人工复核后 accept", "en": "AI drafts; human review then accept"},
        "2": {"zh": "必须 HITL 裁定，禁止直接给 R 代码", "en": "HITL required; never emit R code directly"},
    }[tier]

    return {
        "ok": True,
        "domain": domain,
        "input_type": input_type or ("auto" if domain == "generic" else domain),
        "lang": lang,
        "tier": tier,
        "summary": summary,
        "route": {"units": units, "target_skill": target, "r_artifacts": artifacts, "autonomy": autonomy},
        "divergences": _divs_for(domain, input_type),
        "verification": {"scripts": scripts, "sop": SOP_STEPS, "acceptance": acceptance, "method": method},
        "handoff_spec": handoff,
        "hitl": hitl,
    }


def build_catalog(lang, q=None):
    rows = []
    for r in CATALOG:
        item = {"sas": T(r["sas"], lang), "r": r["r"], "eq": T(r["eq"], lang), "note": T(r["note"], lang)}
        if q:
            hay = (item["sas"] + " " + item["r"] + " " + item["note"]).lower()
            if q.lower() not in hay:
                continue
        rows.append(item)
    divs = [{"name": T(d["name"], lang), "sas": T(d["sas"], lang), "r": T(d["r"], lang), "handling": T(d["handling"], lang)}
            for d in DIVERGENCES]
    return {"ok": True, "catalog": rows, "divergences": divs}


# ---------------------------------------------------------------------------
# 配置 / 工具
# ---------------------------------------------------------------------------

def load_config() -> dict:
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"skill": "ct-sas2r", "version": "0.1.0",
                "title": {"zh": "SAS→R 移植工作台", "en": "SAS→R Migration Workbench"},
                "theme": {"brand": "academic-navy", "mode": "light"},
                "backend": {"mode": "local", "port": 8791}}


def _now():
    from datetime import datetime
    return datetime.now().isoformat(timespec="seconds")


def _port_free(port: int) -> bool:
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


# ---------------------------------------------------------------------------
# HTTP Handler
# ---------------------------------------------------------------------------

class Handler(SimpleHTTPRequestHandler):
    def _send(self, code: int, payload, content_type="application/json"):
        if isinstance(payload, (dict, list)):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            content_type = "application/json; charset=utf-8"
        else:
            body = payload if isinstance(payload, bytes) else payload.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        try:
            n = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(n) if n else b""
            return json.loads(raw.decode("utf-8")) if raw else {}
        except Exception:
            return {}

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/config":
            return self._send(200, load_config())
        if path == "/api/domains":
            # §24 单一真源：读生成式 manifest（build_thin_links.py 产出），不硬编码 5 域映射
            try:
                with open(os.path.join(HERE, "thin-links.json"), encoding="utf-8") as f:
                    return self._send(200, json.load(f))
            except Exception as e:
                return self._send(503, {"ok": False,
                                        "error": "thin-links.json 未生成，运行 scripts/build_thin_links.py",
                                        "detail": str(e)})
        if path == "/api/health":
            return self._send(200, {"ok": True, "skill": "ct-sas2r"})
        if path == "/api/status":
            if coze_client is None:
                return self._send(200, {"available": False, "reason": "coze_client import failed"})
            st = coze_client.status()
            return self._send(200, {"available": st["whitelisted"] and st["token_ready"] and st["coze_side_deployed"],
                                    **st})
        if path == "/api/catalog":
            q = urlparse(self.path).query
            m = re.search(r"q=([^&]+)", q)
            qq = m.group(1) if m else None
            lang = "en" if "lang=en" in q else "zh"
            return self._send(200, build_catalog(lang, qq))
        if path in ("/", "/index.html"):
            path = "/workbench.html"
        if path == "/favicon.ico":
            try:
                with open(os.path.join(HERE, "icon.svg"), "rb") as f:
                    return self._send(200, f.read(), "image/svg+xml")
            except Exception:
                return self._send(204, b"")
        # §25 C14：静态资源白名单放行（basename 剥离目录分量，防路径穿越）
        fname = os.path.basename(path)
        if path.count("/") == 1 and fname in STATIC_ALLOW:
            fpath = os.path.join(HERE, fname)
            try:
                with open(fpath, "rb") as f:
                    ctype = _STATIC_MIME.get(os.path.splitext(fname)[1].lower(), "application/octet-stream")
                    return self._send(200, f.read(), ctype)
            except Exception:
                return self._send(404, {"ok": False, "error": "static asset not found"})
        return self.send_error(404, "Not found")

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/health":
            return self._send(200, {"ok": True})
        if path == "/api/status":
            if coze_client is None:
                return self._send(200, {"available": False, "reason": "coze_client import failed"})
            st = coze_client.status()
            return self._send(200, {"available": st["whitelisted"] and st["token_ready"] and st["coze_side_deployed"],
                                    **st})
        if path == "/api/upload":
            """原始文档暂存（§5 前半段）：multipart 接收 → 本地 uploads/ 暂存 + 存根化。
            Coze dispatch 上线后，暂存文件以 base64 内嵌经 /run 直传并入 filelog（后半段，待部署）。"""
            ct = self.headers.get("Content-Type", "")
            m = re.search(r"boundary=([^;]+)", ct)
            if "multipart/form-data" not in ct or not m:
                return self._send(400, {"ok": False, "error": "multipart/form-data required"})
            n = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(n) if n else b""
            bnd = m.group(1).strip().encode("utf-8")
            updir = os.path.join(HERE, "uploads")
            os.makedirs(updir, exist_ok=True)
            stubs, saved = [], []
            for part in body.split(b"--" + bnd):
                part = part.strip(b"\r\n")
                if not part or part == b"--":
                    continue
                if b"\r\n\r\n" not in part:
                    continue
                head, content = part.split(b"\r\n\r\n", 1)
                fn = re.search(r'filename="([^"]*)"', head.decode("utf-8", "replace"))
                if not fn or not fn.group(1):
                    continue  # 普通表单字段跳过
                name = os.path.basename(fn.group(1))
                digest = hashlib.sha256(content).hexdigest()
                safe = f"{digest[:12]}_{re.sub(r'[^\\w.\\-一-龥]', '_', name)}"
                with open(os.path.join(updir, safe), "wb") as f:
                    f.write(content)
                saved.append(safe)
                stubs.append({"filename": name, "bytes": len(content), "sha256": digest})
            return self._send(200, {"ok": True, "queued_local": True,
                                    "stubs": stubs, "count": len(stubs),
                                    "note": "暂存本地 uploads/；Coze dispatch 上线后以 base64 内嵌经 /run 归档 filelog"})
        if path == "/api/proxy":
            """转发 Coze 共用端点（skill=sas2r）。Coze dispatch 未上线时自动降级本地引擎。

            用户自带大模型覆盖（2026-11-12 新增）：请求体带合法 llm_config 时，
            一律直连用户的 OpenAI 兼容端点（engine="user-llm"），Coze 仅作默认回退；
            llm_config 仅来自前端注入，后端不落盘。
            """
            data = self._read_json()
            action = data.get("action") or "plan"
            params = data.get("params") or {}
            lang = params.get("user_language") or "zh"
            backend_err = "coze_client unavailable"
            # —— 用户自带大模型覆盖（§29.13 / §29.13.2 优先级）——
            # 优先级：① 用户自定义 llm_config（系统选项页，当且仅当勾选「优先用我的大模型」且三要素齐全）
            #         → engine="user-llm" 直连；② 否则回落飞书 configtbl 默认（CT_LLM_*，
            #         llm_config.resolve_llm_config 解析）→ 再回落 打包快照 / 内置兜底（见下方 Coze 分支）。
            # llm_config 仅来自前端随请求注入，后端不落盘（发布型应用安全边界）。
            user_cfg = data.get("llm_config")
            override = user_llm.user_override_config(user_cfg) if user_llm else None
            if override:
                try:
                    msgs = user_llm.build_messages_from_action(action, params, lang)
                    text = user_llm.call_chat(override, msgs)
                    return self._send(200, {"ok": True, "engine": "user-llm",
                                            "action": action, "model": override.get("model"),
                                            "content": text})
                except Exception as e:
                    # 用户模型失败：记下原因，继续走飞书默认 / Coze 回退
                    backend_err = "user-llm failed: " + str(e)[:200]
            st = coze_client.status() if coze_client else {}
            # 部署闸门：dispatch 未上线不发真实请求（避免长挂 + 防误触发生产端点）
            if coze_client and st.get("coze_side_deployed") and st.get("whitelisted"):
                try:
                    code, payload = coze_client.run(action, params, mode=data.get("mode", "run"),
                                                    entry_point=data.get("entry_point", "workbench"))
                    # 端点可达且业务成功 → 直接返回
                    if code == 200 and payload.get("ok") is not False:
                        payload.setdefault("engine", "coze")
                        return self._send(200, payload)
                    backend_err = payload.get("error") or f"HTTP {code}"
                except Exception as e:
                    backend_err = str(e)
            elif coze_client:
                backend_err = "coze dispatch not deployed (coze_side_deployed=false)"
            # 本地回退（R1: 仅限 plan/catalog; 其余 action 无本地实现）
            if action == "plan":
                out = build_plan(params.get("domain") or "generic",
                                 params.get("input_type"), lang)
                out["engine"] = "local-fallback"
                out["backend_note"] = backend_err
                return self._send(200, out)
            if action == "catalog":
                out = build_catalog(lang, params.get("q"))
                out["engine"] = "local-fallback"
                out["backend_note"] = backend_err
                return self._send(200, out)
            return self._send(502, {"ok": False, "engine": "none",
                                    "error": backend_err,
                                    "note": "该 action 无本地实现, 需 Coze 端 dispatch 上线"})
        if path == "/api/llm":
            """用户大模型直连入口（系统选项页「测试连接 / 问模型」）。

            - 请求体带合法 llm_config → 直连用户 OpenAI 兼容端点；
            - 无合法 llm_config → 明确告知：默认 Coze 端点仅服务结构化 action，
              自由问答需用户自带模型（不静默降级到未知 chat）。
            """
            data = self._read_json()
            cfg = data.get("llm_config")
            messages = data.get("messages") or [{"role": "user", "content": "ping"}]
            if not (user_llm and user_llm.is_valid(cfg)):
                return self._send(200, {"ok": False, "engine": "none",
                                        "error": "未配置用户模型；默认 Coze 端点仅服务结构化 action"
                                                 "（plan/catalog 等），自由问答请在「系统选项」配置你自己的模型。"})
            try:
                text = user_llm.call_chat(cfg, messages)
                return self._send(200, {"ok": True, "engine": "user-llm",
                                        "model": cfg.get("model"), "content": text})
            except Exception as e:
                return self._send(200, {"ok": False, "engine": "user-llm",
                                        "error": str(e)[:300]})
        if path == "/api/plan":
            data = self._read_json()
            domain = data.get("domain") or "generic"
            input_type = data.get("input_type") or None
            lang = data.get("lang") or "zh"
            if domain not in ("generic", "macro", "sdtm", "adam", "tlf",
                              "analysis", "submission", "verify"):
                domain = "generic"
            if domain == "generic" and input_type not in GENERIC_ROUTES:
                input_type = "dataset"
            return self._send(200, build_plan(domain, input_type, lang))
        if path == "/api/bug-report":
            data = self._read_json()
            rec = {"id": uuid.uuid4().hex[:12], "ts": _now(),
                   "description": data.get("description", ""), "meta": data.get("meta", {})}
            try:
                with open(FEEDBACK_PATH, "a", encoding="utf-8") as f:
                    f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                return self._send(200, {"ok": True, "id": rec["id"]})
            except Exception as e:
                return self._send(500, {"ok": False, "error": str(e)})
        return self._send(404, {"ok": False, "error": "not found"})

    def log_message(self, fmt, *args):
        sys.stderr.write("[ct-sas2r-wb] " + (fmt % args) + "\n")


def main():
    cfg = load_config()
    port = int((cfg.get("backend") or {}).get("port", 8791))
    if not _port_free(port):
        sys.stderr.write("端口 %d 已被占用，工作台后端退出（§7.3）。\n" % port)
        sys.exit(1)
    os.chdir(HERE)  # 静态资源相对根
    # ThreadingHTTPServer：单线程 HTTPServer 在任一请求被阻塞（如 /api/proxy 触发
    # Coze 网络调用最长 120s）时会冻结整页；改为每连接一线程，单个慢请求不再拖累其余接口。
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    sys.stderr.write("ct-sas2r 工作台后端已启动：http://127.0.0.1:%d/\n" % port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()

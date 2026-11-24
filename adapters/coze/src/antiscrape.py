"""
ct-advisor Coze 适配器 · P0 反盗调中间件（ct-base §5.x / §20.12 合并规范草案落地）

设计要点（与 ct-base-anti-abuse-merged-spec-draft.md 对齐）：
  §3.1 服务端加盐 IP 哈希限流 + 拒止（核心执法层）
  §3.2 query_origin 降级软归因（仅遥测，不作封禁键）
  §3.3 匿名全局配额（并发 / 包体 / 日总额度）
  §3.4 飞书异步遥测 + 拒止表飞书真相源（热路径不调飞书）

两层防护分工（2026-10-19 用户口径：拒止表须所有 Coze 调用共享、镜像重启不失效）：
  - **单点限流 = 纯内存即时层**：滑动窗口在进程内，命中即 429，零外部依赖、重启后
    数秒内随窗口重建恢复约束；
  - **拒止表 = 飞书真相源 + 内存缓存**：真相源为飞书多维表格（env 指定），后台线程
    周期性重载进内存 set；热路径只查内存（<1ms），飞书不可达时 fail-open 放行；
  - **自动提升桥**：同一 pseudoid 连续触发限流达阈值 → 即时写本地拒止表（本实例
    下一请求即封，零延迟）+ 异步写飞书（其余实例 ≤刷新间隔同步），条目带 TTL 防误伤。

本模块**不依赖 fastapi / coze_workload_identity**，纯标准库实现：
  - 可被独立单测（无需启动 Coze 运行时）；
  - 飞书写入在 flush 线程内惰性 import，token 不可用时优雅降级到本地 JSONL + 日志，不阻断主流程。
  - 调用方（main.py）只拿到 (body, status, reason, pseudoid) 元组或 None，自行构造 Response。

身份锚点纪律（ct-base §02）：
  - 客户端自报 query_origin 一律不可信、绝不作封禁键，只用于软归因；
  - 执法键只有「服务端观测到的源 IP」哈希（pseudoid），客户端无法通过改名/换机轮换；
  - 原始源 IP 不落盘、不出参，仅存 SHA256(SERVER_SALT ‖ src_ip)。

⚠️ 共识上限（见草案 §7）：代理/VPN/Tor 轮换出口会绕过 pseudoid；P0 是减速带 + 测量，根治靠 P1（§20.12 签名 billing_token）。
"""
from __future__ import annotations

import hashlib
import hmac
import inspect
import json
import logging
import os
import queue
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Any, Dict, List, NamedTuple, Optional

logger = logging.getLogger("antiscrape")

# ───────────────────────────── 配置 ─────────────────────────────
# 所有配置从环境变量读取，默认值偏「宽松 + 不阻断」，符合 P0 止血 + 测量的定位。
# 生产环境务必经环境变量注入 CT_ANTISCRAPE_SALT（不进发布包），否则每次重启 pseudoid 变化、拒止表失效。

def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, "").strip() or default)
    except ValueError:
        return default

def _env_bool(name: str, default: bool = False) -> bool:
    v = os.environ.get(name, "").strip().lower()
    if not v:
        return default
    return v in ("1", "true", "yes", "on")

# ── 全家族共享飞书默认值（2026-10-19 定稿；遥测表 2026-11-04 补齐；非机密——无凭证读不了表，公开无害）──
# env 仍可覆盖（特殊项目指向别的表）。换 Base/表 = 改这里 + 重打包（低频事件）。
DEFAULT_FEISHU_APP_TOKEN = "Pog0bGNMbaCWMIsGRNpckHcnn9f"     # 共享 Base（controltbl + configtbl 所在）
DEFAULT_DENYLIST_TABLE_ID = "tbloytBRCjtO0qSa"               # controltbl 拒止表
DEFAULT_CONFIG_TABLE_ID = "tbldL4vpgE1xj3P4"                 # configtbl 共享配置表（盐的单一来源）
DEFAULT_EXEMPT_TABLE_ID = "tblu4OVgWSwzrFw6"                 # exempttbl query_origin 豁免表（cnt=0 免锁免限）
DEFAULT_TELEMETRY_TABLE_ID = "tblo6X7lz1rmC0V5"               # 遥测表（pseudoid↔query_origin 关联桥梁；2026-11-04 补齐默认值）


@dataclass
class AntiScrapeConfig:
    server_salt: str = ""                 # 服务端密钥，绝不下发；缺省则启动时生成临时随机值（重启失效）
    rl_window_sec: int = _env_int("CT_ANTISCRAPE_RL_WINDOW_SEC", 60)
    rl_max: int = _env_int("CT_ANTISCRAPE_RL_MAX", 30)          # 单 pseudoid 每窗口最大调用
    max_payload_bytes: int = _env_int("CT_ANTISCRAPE_MAX_PAYLOAD_BYTES", 2 * 1024 * 1024)
    max_concurrency: int = _env_int("CT_ANTISCRAPE_MAX_CONCURRENCY", 50)
    trust_xff: bool = _env_bool("CT_ANTISCRAPE_TRUST_XFF", False)  # 直连公网=否；若挂代理/网关再开
    # §3.5 匿名每日总额度：默认关闭（草案，暂不实施）
    anon_daily_quota_enabled: bool = _env_bool("CT_ANTISCRAPE_DAILY_QUOTA_ENABLED", False)
    anon_daily_quota: int = _env_int("CT_ANTISCRAPE_ANON_DAILY_QUOTA", 0)
    # 硬拒字段：默认仅 query_origin（沿用既有空值/占位闸门语义）。其余字段先只进遥测、不拒（防误杀）。
    required_fields: List[str] = field(
        default_factory=lambda: [f for f in (os.environ.get("CT_ANTISCRAPE_REQUIRED_FIELDS", "query_origin") or "query_origin").split(",") if f]
    )
    # 遥测
    feishu_app_token: str = os.environ.get("CT_ANTISCRAPE_FEISHU_APP_TOKEN", "") or DEFAULT_FEISHU_APP_TOKEN
    feishu_table_id: str = os.environ.get("CT_ANTISCRAPE_FEISHU_TABLE_ID", "") or DEFAULT_TELEMETRY_TABLE_ID
    telemetry_dir: str = os.environ.get("CT_ANTISCRAPE_TELEMETRY_DIR", "") or ""
    log_local: bool = _env_bool("CT_ANTISCRAPE_LOG_LOCAL", True)
    # 拒止表（飞书真相源 + 内存缓存）：与遥测同 Base（复用 feishu_app_token），表 ID 单独指定。
    # 用户 2026-10-19 已建 controltbl；所有 ct-* 适配器配同一对值即共享同一份拒止表。
    denylist_table_id: str = os.environ.get("CT_ANTISCRAPE_DENYLIST_TABLE_ID", "") or DEFAULT_DENYLIST_TABLE_ID
    # 拒止表飞书重载周期：默认每天一次（2026-10-19 决策：低频省调用量，跨实例传播
    # 容忍 <24h；自动提升桥保证本实例零延迟）。需要更快传播可调小此值。
    denylist_refresh_sec: int = _env_int("CT_ANTISCRAPE_DENYLIST_REFRESH_SEC", 86400)
    # 限流连续违规 → 自动提升本地拒止（桥接飞书刷新间隔的传播延迟）
    auto_escalate: bool = _env_bool("CT_ANTISCRAPE_AUTO_ESCALATE", True)
    escalate_after: int = _env_int("CT_ANTISCRAPE_ESCALATE_AFTER", 5)
    escalate_ttl_sec: int = _env_int("CT_ANTISCRAPE_ESCALATE_TTL_SEC", 3600)
    # query_origin 豁免表（2026-10-25 用户策略）：exempt 表中 cnt=0 的 query_origin
    # 视为「已登记零流量设备」，免锁免限——跳过拒止表/单点限流/日额三级，保留
    # 包体上限/硬拒字段/全局并发（「免锁免限但保留并发」）。
    # 安全边界：query_origin 是客户端自报字段（sha256(hostname)，64 hex），外部
    # 不可枚举；可见面 = 飞书 Base 权限者 + 服务端遥测，与表格权限模型自洽。
    # 滥用窗口双重封顶：① cnt 语义——有流量的 origin 不豁免；② 刷新周期（默认 300s）
    # ——origin 一旦涨流量，最多一个刷新周期后失效。豁免命中全部记遥测可审计。
    # 失效方向 fail-safe：表读取失败 → 清空豁免集（恢复全量防护，向安全侧失效），
    # 与拒止表的 fail-open 方向相反（拒止表保留=继续防护=安全；豁免表保留=继续豁免=不安全）。
    # 表 schema（机会性读写，缺列则功能关闭并日志明示）：
    #   query_origin 文本（豁免键）  +  cnt 数字（0 = 零流量登记设备）
    exempt_enabled: bool = _env_bool("CT_ANTISCRAPE_EXEMPT_ENABLED", True)
    exempt_table_id: str = os.environ.get("CT_ANTISCRAPE_EXEMPT_TABLE_ID", "") or DEFAULT_EXEMPT_TABLE_ID
    exempt_origin_field: str = os.environ.get("CT_ANTISCRAPE_EXEMPT_ORIGIN_FIELD", "") or "query_origin"
    exempt_cnt_field: str = os.environ.get("CT_ANTISCRAPE_EXEMPT_CNT_FIELD", "") or "cnt"
    exempt_refresh_sec: int = _env_int("CT_ANTISCRAPE_EXEMPT_REFRESH_SEC", 300)

    # ── L2 行为画像：功能探测检测（2026-11-17 安全加固）────────────────
    # 威胁：对手低速枚举 action / 用非法 action 探边界，单看频率（第 5 级限流）抓不到。
    # 判据：滑动窗口内同一 pseudoid 的「不同 action 种类数」与「未知 action 次数」。
    # 默认开启但阈值宽松（正常单来源 ≤3 种 action，阈值 8），避免误伤；命中记遥测 +
    # 连续命中自动经 _on_probe_reject 提升拒止。fail-open：异常/开关关 → 不拦。
    probe_enabled: bool = _env_bool("CT_ANTISCRAPE_PROBE_ENABLED", True)
    probe_window_sec: int = _env_int("CT_ANTISCRAPE_PROBE_WINDOW_SEC", 60)
    probe_action_diversity: int = _env_int("CT_ANTISCRAPE_PROBE_ACTION_DIVERSITY", 8)
    probe_unknown_max: int = _env_int("CT_ANTISCRAPE_PROBE_UNKNOWN_MAX", 5)
    # ── L3 配额加固：豁免 origin 绝对日上限（2026-11-17）────────────────
    # 漏洞：exempt 表 cnt=0 设备「免锁免限」，一旦指纹泄露 = 无限探测通道。
    # 硬顶：豁免仍跳过拒止/限流/L2，但每日调用数封顶，超过按 429 拒绝并记遥测。
    # 0 = 不设上限（保留旧行为）；建议生产设 200-500。
    exempt_daily_cap: int = _env_int("CT_ANTISCRAPE_EXEMPT_DAILY_CAP", 0)

    # ── L4 签名令牌基础设施（2026-11-17 落地于 ct-sdtm，2026-11-18 提升入母本并全家族推广）──
    # 用户决策：仅落地验签能力 + 客户端签名，默认不启用、不改 _is_anon 行为。
    # 身份绑定策略（account_id / exp / 可吊销）按标准 HMAC 结构预留，待发放策略
    # 确定后再接入 check_allow（届时未签名请求降级匿名而非硬拒）。
    # 推广口径：服务端验签能力进母本（本文件）；各技能客户端按需自行签名，
    # 未配 CT_*_BILLING_SECRET 的技能行为零变化（开关默认关）。
    billing_verify_enabled: bool = _env_bool("CT_ANTISCRAPE_BILLING_VERIFY_ENABLED", False)
    billing_secret: str = os.environ.get("CT_ANTISCRAPE_BILLING_SECRET", "")


CONFIG = AntiScrapeConfig()


# ── Coze 平台项目环境变量（deploy 模式不自动注入进程 env；按 db.py/s3_storage 惯例主动拉取）──
_project_env_cache: Optional[Dict[str, str]] = None
_project_env_tried = False


def _project_env() -> Dict[str, str]:
    """惰性拉取 Coze 平台项目环境变量（进程内缓存一次；失败返回空 dict 优雅降级）。

    使用顺序纪律：进程 os.environ 优先（本地/显式注入），平台配置兜底——
    与 get_db_url()/s3_storage 的既有惯例一致。值取原始字符串（不做 shell 转义）。
    """
    global _project_env_cache, _project_env_tried
    if _project_env_tried:
        return _project_env_cache or {}
    _project_env_tried = True
    try:
        from coze_workload_identity import Client
        client = Client()
        env_vars = client.get_project_env_vars()
        client.close()
        _project_env_cache = {
            e.key: (e.value or "") for e in env_vars
            if getattr(e, "key", None)
        }
        logger.info("[antiscrape] 平台项目环境变量已加载：%d 项", len(_project_env_cache))
    except Exception as e:  # noqa: BLE001 本地/无 workload identity 环境优雅降级
        logger.info("[antiscrape] 平台项目环境变量不可用（%r），仅依赖进程 env", e)
        _project_env_cache = {}
    return _project_env_cache


def _env_or_project(name: str) -> str:
    """配置读取统一入口：进程 env 优先，平台项目环境变量兜底；空串=两者皆无。"""
    v = (os.environ.get(name) or "").strip()
    if v:
        return v
    return (_project_env().get(name) or "").strip()


def _load_salt_from_config_table() -> str:
    """跨项目共享盐：从飞书 config 表读取（CT_ANTISCRAPE_CONFIG_TABLE_ID 指定）。

    背景：Coze 端有多个服务镜像（ct-* 家族各一个），黑名单要通用，前提是**所有
    实例用同一把盐**（盐不同→同一 IP 在不同服务算出不同 pseudoid→A 封了 B 照放）。
    逐项目手工配 env 易失同步，故支持把盐落在与拒止表同一 Base 的 config 表里，
    作为全家族单一事实来源：一行记录，key 列=CT_ANTISCRAPE_SALT，value 列=盐值。
    优先级：进程 env > 平台项目环境变量 > config 表（本函数）。失败返回空串降级。
    """
    table = _env_or_project("CT_ANTISCRAPE_CONFIG_TABLE_ID") or DEFAULT_CONFIG_TABLE_ID
    if not table or not CONFIG.feishu_app_token:
        return ""
    try:
        token = _feishu_token()
        url = f"{_denylist_api_base().rsplit('/tables/', 1)[0]}/tables/{table}/records?page_size=100"
        resp = _http("GET", url, headers={"Authorization": f"Bearer {token}"}, timeout=10)
        data = resp.json()
        if data.get("code") != 0:
            logger.info("[antiscrape] config 表读取 code=%s（盐回退下一级）", data.get("code"))
            return ""
        for it in data.get("data", {}).get("items", []) or []:
            f = it.get("fields", {}) or {}
            if str(f.get("key", "")).strip() == "CT_ANTISCRAPE_SALT":
                v = str(f.get("value", "") or "").strip().strip("'\"")
                if v:
                    logger.info("[antiscrape] 固定盐已从共享 config 表加载（跨项目一致）")
                    return v
        logger.info("[antiscrape] config 表中无 CT_ANTISCRAPE_SALT 行")
        return ""
    except Exception as e:  # noqa: BLE001 飞书不可达 → 降级，不阻断启动
        logger.info("[antiscrape] config 表读取异常（%r），盐回退下一级", e)
        return ""


def _init_salt() -> None:
    """初始化 SERVER_SALT：进程 env → 平台项目环境变量 → 共享 config 表 → 临时随机盐（告警）。

    🔴 跨项目一致性红线：多个 Coze 服务镜像共享同一份拒止表的前提是同盐——
    推荐生产路径为「共享 config 表」（一处配置、全家族生效、换盐=改一行）；
    进程 env / 平台 env 仅作单项目覆盖或应急。
    """
    env_salt = _env_or_project("CT_ANTISCRAPE_SALT") or _load_salt_from_config_table()
    if env_salt:
        CONFIG.server_salt = env_salt
    else:
        CONFIG.server_salt = "ephem:" + hashlib.sha256(os.urandom(32)).hexdigest()
        logger.warning(
            "[antiscrape] CT_ANTISCRAPE_SALT 三级来源均未取得（进程 env/平台 env/共享 config 表），"
            "使用临时随机盐（进程重启即失效，且飞书拒止表中已存条目的 pseudoid 将全部失配）。"
            "生产环境请在共享 config 表加一行 key=CT_ANTISCRAPE_SALT（推荐，跨项目一致），"
            "或按项目配 env。盐值绝不进代码/发布包。"
        )


# ───────────────────────────── 数据结构 ─────────────────────────────

class AdmitResult(NamedTuple):
    """准入决策结果。None 表示放行；非空表示拒绝。"""
    body: str          # 返回体（空字符串 = silent drop，沿用既有 abuse 闸门语义）
    status: int         # HTTP 状态码
    reason: str         # 决策原因，用于 X-AntiAbuse 头 + 遥测
    pseudoid: str       # 该请求的身份键（空字符串表示无法解析源 IP）


# 运行时状态
#   _windows        ：单点限流滑动窗口（纯内存，即时生效，重启后随流量重建）
#   _denylist       ：拒止表内存缓存（真相源在飞书，后台周期性重载；fail-open）
#   _denylist_ttl   ：拒止条目过期时间（0=永久；auto 条目带 TTL，命中时判定过期）
#   _rl_reject_count：连续限流拒绝计数（自动提升拒止表的依据，放行即重置）
_lock = threading.Lock()
_windows: Dict[str, deque] = defaultdict(deque)   # pseudoid -> 滑动窗口时间戳队列
_denylist: set = set()                            # 拒止表（pseudoid）
_denylist_ttl: Dict[str, float] = {}              # pseudoid -> 过期 unix 秒（0=永久）
_exempt_origins: set = set()                       # 豁免 origin 集（真相源在飞书 exempt 表 cnt=0 行；fail-safe）
_rl_reject_count: Dict[str, int] = defaultdict(int)  # pseudoid -> 连续限流拒绝次数
_inflight: int = 0                               # 当前在途调用数（全局并发）
_anon_day = {"date": "", "count": 0}             # 匿名每日计数（§3.5，默认关闭）

# L2 行为画像：pseudoid -> deque[(ts, action, is_known)]
_probe_windows: Dict[str, deque] = defaultdict(deque)
_probe_reject_count: Dict[str, int] = defaultdict(int)  # 连续探测命中次数
# L3 豁免 origin 绝对日上限：{(date, origin): count}
_exempt_day_counts: Dict[tuple, int] = defaultdict(int)
# 服务端镜像自带的合法 action 全集——**按技能配置，默认空集**（2026-11-18 全家族推广）。
# 用途：L2 行为画像判「未知 action」；与各自 handler.py 的 _dispatch_* 分派表同源。
# 空集 = 不判定未知 action（只保留 action_diversity 判据），避免无 action 白名单的
# 技能把所有请求都算成「未知」而误伤。各技能经 env CT_ANTISCRAPE_KNOWN_ACTIONS
# 注入自己的 action 列表（逗号分隔）；ct-sdtm 的值见其 coze 端 .env / DEPLOY.md。
_KNOWN_ACTIONS = frozenset(
    a.strip() for a in os.environ.get("CT_ANTISCRAPE_KNOWN_ACTIONS", "").split(",") if a.strip()
)

# 遥测缓冲
_telemetry_q: "queue.Queue[Dict[str, Any]]" = queue.Queue(maxsize=5000)
_telemetry_worker: Optional[threading.Thread] = None
_telemetry_started = False

# 拒止表写飞书缓冲（add_to_denylist 入队，后台线程批量落飞书）
_denylist_write_q: "queue.Queue[Dict[str, Any]]" = queue.Queue(maxsize=1000)
_denylist_fields_cache: Optional[Dict[str, int]] = None  # 拒止表字段名→类型（进程内缓存）


# ───────────────────────────── 身份键 ─────────────────────────────

def compute_pseudoid(src_ip: str) -> str:
    """SHA256(SERVER_SALT ‖ src_ip) → 匿名身份键；原始 IP 不直接落盘。"""
    h = hashlib.sha256()
    h.update(CONFIG.server_salt.encode("utf-8"))
    h.update(b"|")
    h.update((src_ip or "").encode("utf-8"))
    return "pseudo:" + h.hexdigest()[:32]


def _extract_src_ip(request: Any) -> str:
    """取服务端观测到的源 IP（TCP 层，客户端未发送，符合「不外发 PII」）。

    直连公网：request.client.host 即真实出口 IP。
    若未来挂受信任代理/网关：置 CT_ANTISCRAPE_TRUST_XFF=1，且仅采信受信任 X-Forwarded-For
    （XFF 客户端可控，盲信会被伪造，故默认关闭）。
    """
    client = getattr(request, "client", None)
    direct = getattr(client, "host", None) if client is not None else None
    if direct:
        if CONFIG.trust_xff:
            xff = request.headers.get("x-forwarded-for") if hasattr(request, "headers") else None
            if xff:
                # 取首个非知的 IP（最可能被受信任代理追加的客户端原始 IP）
                return xff.split(",")[0].strip()
        return direct
    return ""


# ───────────────────────────── query_origin 软归因 / 硬拒 ─────────────────────────────
# 沿用 main.py 既有口径：sha256:<64 位全同字符> 视为占位/测试流量；空值/非字符串视为绕过客户端直连。

import re  # noqa: E402  (置于模块中部，保持配置区清爽)

_PLACEHOLDER_ORIGIN_RE = re.compile(r"^sha256:([0-9a-fA-F]{64})$")
_REPEATED_CHAR_RE = re.compile(r"^(.)\1{63}$")


def _is_placeholder_origin(value) -> bool:
    if not isinstance(value, str) or not value:
        return False
    m = _PLACEHOLDER_ORIGIN_RE.match(value.strip())
    if not m:
        return False
    return _REPEATED_CHAR_RE.match(m.group(1)) is not None


def _effective_query_origin(payload: Dict[str, Any]) -> str:
    """取请求的「有效 query_origin」（兼容 v1.39 线上语义：双位置回退）。

    本地技能客户端的既定信封约定是把 query_origin 印在 ``query_meta`` 内
    （run_refined.py / refine_answer.py 均注明 "no top-level field"），顶层字段
    只是可选的显式覆盖。v1.39 的 _guard_placeholder_origin 也只查顶层占位哈希、
    缺省放行。故此处：顶层非空优先，否则回退 query_meta.query_origin；两者皆缺
    返回空串（由调用方按硬拒/silent drop 处理）。
    """
    if not isinstance(payload, dict):
        return ""
    v = payload.get("query_origin")
    # 顶层为占位哈希（64 位全同字符）视为未盖章，继续回退 query_meta
    if isinstance(v, str) and v.strip() and not _is_placeholder_origin(v.strip()):
        return v.strip()
    meta = payload.get("query_meta")
    if isinstance(meta, dict):
        m = meta.get("query_origin")
        if isinstance(m, str) and m.strip():
            return m.strip()
    return ""


def _missing_required_fields(payload: Dict[str, Any]) -> List[str]:
    """返回缺失的「硬拒字段」（默认仅 query_origin）。其余字段缺失不在此列。

    query_origin 走双位置回退（顶层 → query_meta，见 _effective_query_origin），
    与 v1.39 线上客户端信封约定兼容；其余硬拒字段仍只查顶层。
    """
    missing = []
    for f in CONFIG.required_fields:
        if f == "query_origin":
            if not _effective_query_origin(payload if isinstance(payload, dict) else {}):
                missing.append(f)
            continue
        v = payload.get(f) if isinstance(payload, dict) else None
        if not isinstance(v, str) or not v.strip():
            missing.append(f)
    return missing


# ───────────────────────────── 准入核心 ─────────────────────────────

def _rollover_day_if_needed() -> None:
    today = time.strftime("%Y-%m-%d", time.gmtime())
    if _anon_day["date"] != today:
        _anon_day["date"] = today
        _anon_day["count"] = 0


def _anon_daily_exceeded() -> bool:
    """§3.5 匿名每日总额度判定（仅在 enabled 时调用）。超限返回 True。"""
    _rollover_day_if_needed()
    if _anon_day["count"] >= CONFIG.anon_daily_quota:
        return True
    _anon_day["count"] += 1
    return False


def _rate_limited(pid: str) -> bool:
    now = time.time()
    dq = _windows[pid]
    while dq and dq[0] < now - CONFIG.rl_window_sec:
        dq.popleft()
    if len(dq) >= CONFIG.rl_max:
        return True
    dq.append(now)
    return False


def _is_anon(payload: Dict[str, Any]) -> bool:
    """无有效 billing_token 即匿名（§20.12 未启用时一切请求均匿名）。

    L4 基础设施已就位但用户决策「暂不启用」，故此处行为保持不变：
    只看字段存在性，不验签。待发放策略确定后改为调用 verify_billing_token()。
    """
    return not bool(isinstance(payload, dict) and payload.get("billing_token"))


def verify_billing_token(payload: Dict[str, Any], now: float = None) -> bool:
    """L4 签名验签（基础设施，默认不接入拦截；2026-11-17）。

    令牌结构（标准 HMAC，身份绑定按 account_id + exp 预留）：
        billing_token = "<account_id>.<exp_int>.<hmac_hex>"
        hmac_hex = HMAC-SHA256(secret, "<account_id>:<exp_int>")

    客户端用 CTSDTM_BILLING_SECRET 签名；服务端用同一 secret 验。校验：
      ① 开关 billing_verify_enabled 且 secret 非空，否则返回 False（未启用=不认签名）
      ② 三段结构完整、exp 为整数且未过期
      ③ hmac.compare_digest 恒定时间比对（防时序侧信道）

    注意：本函数当前**不参与** check_allow / _is_anon，仅作为可调用的基础设施。
    启用时应在 _is_anon 内替换字段存在性判定为 `not verify_billing_token(payload)`。
    """
    if not CONFIG.billing_verify_enabled or not CONFIG.billing_secret:
        return False
    if not isinstance(payload, dict):
        return False
    tok = str(payload.get("billing_token") or "")
    account_id = str(payload.get("account_id") or "")
    parts = tok.split(".")
    if len(parts) != 3 or not account_id:
        return False
    tok_account, exp_s, sig = parts
    if tok_account != account_id:
        return False
    try:
        exp = int(exp_s)
    except (ValueError, TypeError):
        return False
    now = time.time() if now is None else now
    if exp <= now:
        return False
    msg = f"{tok_account}:{exp_s}".encode("utf-8")
    expect = hmac.new(CONFIG.billing_secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expect, sig)


def _doc_context_bytes(payload: Dict[str, Any]) -> int:
    """估算 payload 中 ``doc_context`` 文档体的字节量（用于包体上限豁免）。

    ct-advisor 的默认大文档路径（mode=full/chunks/file）把文档正文**内嵌**进
    /run 请求的 doc_context 字段，一份中文文档正文轻松超 2MB。包体上限的本意是
    防「非文档填充」滥用，故此处把文档体从总量中扣除——文档体本身已被 Coze 侧
    MAX_TEXT_CHARS / MAX_FILE_B64_CHARS 兜底截断，豁免不引入新滥用面。
    doc_context 可能是 dict（本地默认产出）或 str（已序列化的信封）；其余形态不计。
    """
    dc = (payload or {}).get("doc_context") if isinstance(payload, dict) else None
    if not dc:
        return 0
    try:
        if isinstance(dc, str):
            return len(dc.encode("utf-8"))
        if isinstance(dc, (dict, list)):
            return len(json.dumps(dc, ensure_ascii=False).encode("utf-8"))
    except Exception:
        return 0
    return 0


def check_allow(pseudoid: str, size: int, payload: Dict[str, Any]) -> Optional[AdmitResult]:
    """纯逻辑准入判定（无 request 依赖，可单测）。返回 AdmitResult=拒绝，None=放行。

    顺序即 enforcement 顺序，全部在消耗 Coze 算力之前：
      1. 包体大小（**扣除 doc_context 文档体后**）→ 413
      2. 硬拒字段缺失（query_origin 空/占位）→ 200 空响应（silent drop）
      3. query_origin 豁免（exempt 表 cnt=0 登记设备）→ 跳过 4/5/7 级
      4. 拒止表    → 429
      5. 单点限流  → 429
      5.5 功能探测画像（L2，action 多样性/未知 action；豁免 origin 跳过）→ 429
      6. 全局并发  → 429
      7. 匿名日额度（§3.5，默认关）→ 429
    """
    global _inflight  # 本函数对模块级 _inflight 做 += / -=，必须声明为 global
    # 1. 包体大小（豁免文档体，避免误杀 ct-advisor 大文档上传核心能力）
    size_eff = max(0, size - _doc_context_bytes(payload))
    if size_eff > CONFIG.max_payload_bytes:
        return AdmitResult(body="", status=413, reason="payload_too_large", pseudoid=pseudoid)
    # 2. 硬拒字段（query_origin 双位置回退后仍空/占位 → silent drop，兼容 v1.39 客户端信封）
    missing = _missing_required_fields(payload or {})
    if "query_origin" in missing or _is_placeholder_origin(_effective_query_origin(payload or {})):
        return AdmitResult(body="", status=200, reason="query_origin", pseudoid=pseudoid)
    # 3. query_origin 豁免（2026-10-25 用户策略）：exempt 表中 cnt=0 的登记 origin
    #    免锁免限——跳过 4/5/7 级，保留 6 级并发与 1/2 级协议合规。安全边界见
    #    CONFIG.exempt_table_id 注释；豁免放行也重置连续违规计数（同普通放行语义）。
    origin = _effective_query_origin(payload or {})
    exempt = _is_exempt_origin(origin)
    if exempt and _exempt_daily_exceeded(origin):
        # L3：豁免设备触发绝对日上限 → 收回豁免、429（防指纹泄露后的无限探测）
        return AdmitResult(body="", status=429, reason="exempt_daily_cap", pseudoid=pseudoid)
    if exempt and pseudoid:
        _rl_reject_count.pop(pseudoid, None)
    # 4. 拒止表（飞书真相源 + 内存缓存；auto 条目带 TTL，命中时判定过期）
    if not exempt and pseudoid and _is_denylisted(pseudoid):
        return AdmitResult(body="", status=429, reason="denylist", pseudoid=pseudoid)
    # 5. 单点限流（纯内存即时层；连续违规自动提升本地拒止，桥接飞书刷新间隔的传播延迟）
    if not exempt and pseudoid and _rate_limited(pseudoid):
        _on_rate_limit_reject(pseudoid, origin)
        return AdmitResult(body="", status=429, reason="ratelimit", pseudoid=pseudoid)
    if pseudoid and not exempt:
        _rl_reject_count.pop(pseudoid, None)  # 放行即重置连续违规计数
    # 5.5 功能探测画像（L2）：低速枚举 action / 非法 action 探边界，频率限流抓不到。
    #     豁免 origin（登记的内部测试机）跳过——它们是已知回归流量。
    if not exempt and pseudoid:
        try:
            probe = _probe_detected(pseudoid, _extract_action(payload))
            if probe:
                _on_probe_reject(pseudoid, probe, origin)
                return AdmitResult(body="", status=429, reason=probe, pseudoid=pseudoid)
            _probe_reject_count.pop(pseudoid, None)  # 未命中即清零连续探测计数
        except Exception:  # noqa: BLE001 —— L2 fail-open，异常不阻断主流程
            pass
    # 6. 全局并发（豁免 origin 同样受约束——「免锁免限但保留并发」）
    with _lock:
        if _inflight >= CONFIG.max_concurrency:
            return AdmitResult(body="", status=429, reason="concurrency", pseudoid=pseudoid)
        _inflight += 1
    # 7. 匿名日额度（§3.5，默认关闭；豁免 origin 跳过）
    if not exempt and CONFIG.anon_daily_quota_enabled and _is_anon(payload) and _anon_daily_exceeded():
        with _lock:
            _inflight -= 1
        return AdmitResult(body="", status=429, reason="daily_quota", pseudoid=pseudoid)
    return None


def release_inflight() -> None:
    """请求结束后释放并发计数（与 check_allow 的 _inflight += 1 配对）。"""
    with _lock:
        global _inflight
        if _inflight > 0:
            _inflight -= 1


def wrap_stream_release(gen: Any, request: Any, on_finish: Optional[Any] = None) -> Any:
    """§20.18 流式并发槽延迟释放：把 antiscrape 并发槽的释放从「构造 StreamingResponse 时」
    挪到「流真正耗尽（生成器 StopIteration / 客户端断开 GeneratorExit / 异常）」时。

    ⚠️ 反模式（2026-10-20 实测）：默认写法
        ``try: return StreamingResponse(gen); finally: release_inflight()``
    会在 ``StreamingResponse(...)`` 一构造完就触发 ``finally``，此时流尚未被消费，
    **全局并发上限对流式在途算力完全失效**（并发计数在返回响应瞬间即归零，真正耗时
    的 R 计算/LLM 推理期间不再受 50 上限约束）。

    本助手用包裹生成器把释放点钉在流结束处，对同步/异步生成器（coze_coding_utils 的
    handler 随版本可能是任一种）自适应。

    参数：
      - ``gen``：原 stream handler 产出（同步或异步生成器）；
      - ``request``：FastAPI Request，须带 ``request.state.antiscrape_admitted`` 标志
        （由 ``_admit_antiscrape`` 放行后置 True），仅当标志为真才释放槽位，避免对
        deny/未准入路径重复释放；
      - ``on_finish``：可选回调，在释放并发槽后于 ``finally`` 中调用（如 ``cozeloop.flush()``）；
        异常路径同样调用，便于观测数据随流结束落盘；非 callable 则忽略。

    返回：与 ``gen`` 同型的包裹生成器，直接交给 ``StreamingResponse(...)``。

    调用方（main.py）只需：
        return StreamingResponse(wrap_stream_release(stream_gen, request,
                                                    on_finish=lambda: cozeloop.flush()))
    不要把 ``release_inflight`` 放进端点函数外层的 ``try/finally``（那会在构造响应时提前释放）。
    """
    def _do_release() -> None:
        if getattr(request.state, "antiscrape_admitted", False):
            release_inflight()
        if callable(on_finish):
            try:
                on_finish()
            except Exception:
                logger.debug("wrap_stream_release.on_finish raised", exc_info=True)

    if inspect.isasyncgen(gen):
        async def _awrap():
            try:
                async for _chunk in gen:
                    yield _chunk
            finally:
                _do_release()
        return _awrap()
    else:
        def _wrap():
            try:
                yield from gen
            finally:
                _do_release()
        return _wrap()



def add_to_denylist(pseudoid: str, reason: str = "manual", source: str = "manual", ttl_sec: int = 0,
                    query_origin: str = "") -> None:
    """把 pseudoid 提升到拒止表：内存 set 即时生效 + 异步写飞书（共享/持久）。

    - 本实例即时生效：热路径下一请求即 429 denylist（零延迟，不等飞书刷新）；
    - 其他实例：经后台线程周期性重载（默认 ≤60s）后生效；
    - ttl_sec > 0：条目在 ttl 后自动过期（auto 来源专用，防误伤永久化）；
      过期在「命中时判定」与「飞书重载」两处生效；
    - 飞书未配置 / 写入失败：仅本地内存生效（日志明示），不阻断、不抛异常；
    - query_origin 非空且命中 exempt 表（cnt=0 登记设备）→ 一律不写
      （2026-10-25 用户策略）：内存表也不加——否则本实例热路径先 429，
      与「免锁」语义矛盾。query_origin 同时作为审计列写入拒止表（机会性）。
    """
    if not pseudoid:
        return
    # query_origin 豁免闸：命中 exempt 表的 origin 绝不进拒止表（内存 + 飞书双跳过）
    if _is_exempt_origin(query_origin):
        logger.info("[antiscrape] 豁免 origin 跳过拒止写入：pseudoid=%s origin=%s source=%s reason=%s",
                    pseudoid, query_origin, source, reason)
        return
    now = time.time()
    exp = now + ttl_sec if ttl_sec and ttl_sec > 0 else 0.0
    with _lock:
        _denylist.add(pseudoid)
        if exp:
            _denylist_ttl[pseudoid] = exp
        else:
            _denylist_ttl.pop(pseudoid, None)
    try:
        _denylist_write_q.put_nowait({
            "pseudoid": pseudoid,
            "reason": reason,
            "source": source,
            "query_origin": query_origin,
            "added_at_ms": int(now * 1000),
            "expires_at_ms": int(exp * 1000) if exp else 0,
        })
    except queue.Full:
        logger.warning("[antiscrape] 拒止表写队列已满，丢弃写飞书请求（内存表仍生效）：%s", pseudoid)


def _is_denylisted(pid: str) -> bool:
    """拒止表命中判定（含 auto 条目 TTL 过期即时失效）。"""
    if not pid or pid not in _denylist:
        return False
    exp = _denylist_ttl.get(pid, 0.0)
    if exp and exp <= time.time():
        with _lock:
            _denylist.discard(pid)
            _denylist_ttl.pop(pid, None)
        logger.info("[antiscrape] 拒止条目 TTL 已过，自动解除：%s", pid)
        return False
    return True


def _on_rate_limit_reject(pid: str, origin: str = "") -> None:
    """限流拒绝计数；连续拒绝达阈值 → 自动提升拒止（本地即时 + 飞书异步，带 TTL）。

    这是「内存限流」与「飞书拒止表」之间的桥：受攻击实例零延迟封禁，
    不必等拒止表经飞书传播（默认刷新间隔 60s）。

    origin：本次请求的 query_origin（豁免判定依据，见 add_to_denylist）。
    """
    if not CONFIG.auto_escalate:
        return
    if len(_rl_reject_count) > 10000:  # 防御性清理，防内存无限增长
        _rl_reject_count.clear()
    n = _rl_reject_count[pid] + 1
    _rl_reject_count[pid] = n
    threshold = max(1, CONFIG.escalate_after)
    if n >= threshold and not _is_denylisted(pid):
        logger.warning(
            "[antiscrape] 自动提升拒止：%s 连续 %d 次触发限流（窗口 %ds/%d 次），"
            "本地即时封禁 + 异步写飞书（ttl=%ds）",
            pid, n, CONFIG.rl_window_sec, CONFIG.rl_max, CONFIG.escalate_ttl_sec,
        )
        add_to_denylist(
            pid,
            reason=f"auto: ratelimit x{n} in {CONFIG.rl_window_sec}s",
            source="auto",
            ttl_sec=CONFIG.escalate_ttl_sec,
            query_origin=origin,
        )


# ── L2 行为画像：功能探测检测（2026-11-17）──────────────────────────────

def _extract_action(payload: Any) -> str:
    """从 Coze 信封提取 action（顶层或 query_meta 内），用于行为画像。"""
    if not isinstance(payload, dict):
        return ""
    a = payload.get("action")
    if not a and isinstance(payload.get("query_meta"), dict):
        a = payload["query_meta"].get("action")
    return str(a or "").strip()[:64]


def _probe_detected(pid: str, action: str) -> str:
    """记录本次 action 并返回探测判据名（空串=未命中）。

    判据（滑动窗口 CONFIG.probe_window_sec）：
      - action_diversity：窗口内不同 action 数 ≥ probe_action_diversity
      - unknown_action：窗口内未知 action 次数 ≥ probe_unknown_max
    未知 action = 不在 _KNOWN_ACTIONS 全集（含空 action 不计，避免无 action 端点误伤）。
    """
    if not CONFIG.probe_enabled or not pid:
        return ""
    now = time.time()
    dq = _probe_windows[pid]
    while dq and (now - dq[0][0]) > CONFIG.probe_window_sec:
        dq.popleft()
    if action:
        dq.append((now, action, action in _KNOWN_ACTIONS))
    if len(_probe_windows) > 10000:  # 防御性清理
        for k in list(_probe_windows):
            if not _probe_windows[k] or (now - _probe_windows[k][-1][0]) > CONFIG.probe_window_sec * 2:
                del _probe_windows[k]
    diversity = len({a for _, a, _ in dq if a})
    unknown = sum(1 for _, _, known in dq if not known)
    if diversity >= max(2, CONFIG.probe_action_diversity):
        return "probe_action_diversity"
    if unknown >= max(1, CONFIG.probe_unknown_max):
        return "probe_unknown_action"
    return ""


def _exempt_daily_exceeded(origin: str) -> bool:
    """L3：豁免 origin 绝对日上限判定。cap<=0 = 不设限（旧行为）；超限记告警遥测。

    豁免 origin 跳过拒止/限流/L2，但异常高频仍要有绝对天花板——指纹一旦泄露，
    对手可冒充登记设备无限探测。此函数给出最后一道硬顶。
    """
    cap = CONFIG.exempt_daily_cap
    if cap <= 0 or not origin:
        return False
    day = time.strftime("%Y-%m-%d", time.localtime())
    key = (day, origin)
    # 内存防御性清理（跨天累积的旧键）
    if len(_exempt_day_counts) > 10000:
        for k in list(_exempt_day_counts):
            if k[0] != day:
                del _exempt_day_counts[k]
    _exempt_day_counts[key] += 1
    if _exempt_day_counts[key] > cap:
        _record_event({"pseudoid": "exempt-origin", "decision": "deny",
                       "reason": "exempt_daily_cap", "query_origin": origin,
                       "alert": True, "ts": time.time()})
        return True
    return False


def _on_probe_reject(pid: str, reason: str, origin: str = "") -> None:
    """探测命中的遥测 + 连续命中自动提升拒止（复用限流的升级桥）。"""
    _probe_reject_count[pid] += 1
    _record_event({"pseudoid": pid, "decision": "deny", "reason": reason,
                   "query_origin": origin, "alert": True, "ts": time.time()})
    # 连续探测命中达阈值 → 拒止（TTL 比限流更长：探测者痕迹明确）
    if _probe_reject_count[pid] >= max(1, CONFIG.escalate_after):
        logger.warning("[antiscrape] 功能探测自动拒止：%s 连续 %d 次命中 %s",
                       pid, _probe_reject_count[pid], reason)
        add_to_denylist(pid, reason=f"auto: {reason} x{_probe_reject_count[pid]}",
                        source="auto", ttl_sec=max(CONFIG.escalate_ttl_sec, 7200),
                        query_origin=origin)


# ───────────────────────────── 拒止表 · 飞书真相源 ─────────────────────────────
# 真相源：飞书多维表格（用户 2026-10-19 所建 controltbl，env CT_ANTISCRAPE_DENYLIST_TABLE_ID 指定）。
# 预期列（按表实际 schema 机会性读写，缺列自动跳过）：
#   pseudoid   文本  必填，封禁键（= SHA256(SALT‖源IP)，不落原始 IP）
#   added_at   日期/数字  毫秒时间戳
#   reason     文本  封禁原因
#   source     文本  manual / auto / offline
#   expires_at 日期/数字  毫秒时间戳；0/空 = 永久（auto 条目带 TTL）
#   query_origin 文本  【可选·仅归因】该 pseudoid 最近一次被观测到的 query_origin；
#                       不可信、仅展示用，绝不作封禁键（与 ct-base §02 红线一致）。
#                       代码按 schema 机会性写入——表无此列则跳过，不影响拒止逻辑；
#                       增列后会写时按需重探字段类型（无需重启实例）。

def _denylist_configured() -> bool:
    return bool(CONFIG.feishu_app_token and CONFIG.denylist_table_id)


def _denylist_api_base() -> str:
    return (f"https://open.larkoffice.com/open-apis/bitable/v1/apps/{CONFIG.feishu_app_token}"
            f"/tables/{CONFIG.denylist_table_id}")


def _http(method: str, url: str, **kw):
    """HTTP 出入口（供单测注入假实现）。局部 import requests，保持模块顶层零三方依赖。"""
    import requests
    fn = requests.post if method.upper() == "POST" else requests.get
    return fn(url, **kw)


def _feishu_token() -> str:
    """经 Coze workload identity 取飞书集成凭据（与 advisorlog 同一 integration）。"""
    from coze_workload_identity import Client
    client = Client()
    try:
        return client.get_integration_credential("integration-feishu-base")
    finally:
        client.close()


def _parse_ts(v) -> float:
    """解析飞书字段值为 unix 秒：支持毫秒时间戳（int/float/str）与 ISO 字符串；无法解析返回 0。"""
    if v is None or v == "":
        return 0.0
    if isinstance(v, (int, float)):
        ts = float(v)
        return ts / 1000.0 if ts > 1e11 else ts
    if isinstance(v, str):
        s = v.strip()
        if not s:
            return 0.0
        try:
            ts = float(s)
            return ts / 1000.0 if ts > 1e11 else ts
        except ValueError:
            pass
        try:
            from datetime import datetime, timezone
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.timestamp()
        except ValueError:
            return 0.0
    return 0.0


def _fmt_field(ftype: int, value):
    """按飞书列类型格式化写入值：日期(5)/数字(2)列写毫秒时间戳(int)，其余写字符串。"""
    if value is None or value == "":
        return None
    if ftype in (5, 2):
        try:
            return int(value)
        except (TypeError, ValueError):
            return None
    return str(value)


def _denylist_field_types(token: str) -> Dict[str, int]:
    """探测拒止表字段名→类型（进程内缓存；探测失败不缓存，下次重试）。"""
    global _denylist_fields_cache
    if _denylist_fields_cache is not None:
        return _denylist_fields_cache
    url = f"{_denylist_api_base()}/fields?page_size=100"
    try:
        resp = _http("GET", url, headers={"Authorization": f"Bearer {token}"}, timeout=10)
        data = resp.json()
        if data.get("code") == 0:
            _denylist_fields_cache = {
                i.get("field_name", ""): int(i.get("type", 1) or 1)
                for i in data.get("data", {}).get("items", [])
            }
            return _denylist_fields_cache
        logger.info("[antiscrape] 拒止表字段探测 code=%s（本次不写飞书）", data.get("code"))
    except Exception as e:  # noqa: BLE001
        logger.info("[antiscrape] 拒止表字段探测异常（本次不写飞书）：%r", e)
    return {}


def _load_denylist_from_feishu() -> int:
    """从飞书拒止表全量加载（分页）重建内存 set，返回有效条数。

    失败（网络/权限/code≠0）抛异常且**不清空**现有内存表（fail-open，保留本地
    auto 条目与上一次成功加载结果），由调用方（后台线程）捕获降级。
    """
    token = _feishu_token()
    headers = {"Authorization": f"Bearer {token}"}
    loaded: set = set()
    ttls: Dict[str, float] = {}
    page_token = ""
    pages = 0
    while True:
        pages += 1
        url = f"{_denylist_api_base()}/records?page_size=100"
        if page_token:
            url += f"&page_token={page_token}"
        resp = _http("GET", url, headers=headers, timeout=10)
        data = resp.json()
        if data.get("code") != 0:
            raise RuntimeError(
                f"feishu denylist list code={data.get('code')} msg={str(data.get('msg', ''))[:120]}")
        d = data.get("data", {}) or {}
        for it in d.get("items", []) or []:
            f = it.get("fields", {}) or {}
            pid = f.get("pseudoid")
            if not isinstance(pid, str) or not pid.strip():
                continue
            pid = pid.strip()
            loaded.add(pid)
            exp = _parse_ts(f.get("expires_at"))
            if exp:
                ttls[pid] = exp
        if not d.get("has_more"):
            break
        page_token = d.get("page_token", "") or ""
        if pages > 100:  # 防御性上限，防 page_token 异常导致死循环
            break
    now = time.time()
    live = {p for p in loaded if not (p in ttls and ttls[p] <= now)}
    with _lock:
        _denylist.clear()
        _denylist.update(live)
        _denylist_ttl.clear()
        _denylist_ttl.update({p: e for p, e in ttls.items() if p in live})
    return len(live)


# ───────────────────────────── 豁免表 · 飞书真相源 ─────────────────────────────
# 真相源：飞书多维表格 exempttbl（用户 2026-10-25 所建，env CT_ANTISCRAPE_EXEMPT_TABLE_ID
# 可覆盖）。与拒止表同 Base（复用 feishu_app_token）。预期列（机会性读写，缺列功能关闭）：
#   query_origin  文本  豁免键（= 客户端自报 sha256(hostname)，登记设备指纹）
#   cnt           数字  查询计数；仅 cnt == 0 的行生效（零流量登记设备免锁免限）
# 语义与安全边界见 CONFIG.exempt_table_id 注释。

def _exempt_configured() -> bool:
    return bool(CONFIG.feishu_app_token and CONFIG.exempt_table_id and CONFIG.exempt_enabled)


def _exempt_api_base() -> str:
    return (f"https://open.larkoffice.com/open-apis/bitable/v1/apps/{CONFIG.feishu_app_token}"
            f"/tables/{CONFIG.exempt_table_id}")


def _is_zero_cnt(v) -> bool:
    """cnt == 0 判定：兼容 int/float/str；空/无法解析返回 False（不豁免）。"""
    if v is None or v == "":
        return False
    try:
        return float(v) == 0.0
    except (TypeError, ValueError):
        return False


def _is_exempt_origin(origin) -> bool:
    """豁免 origin 命中判定（免锁免限）。空 origin 永不被豁免。"""
    return bool(origin) and str(origin).strip() in _exempt_origins


def _load_exempt_from_feishu() -> int:
    """从飞书豁免表全量加载（分页）重建豁免 origin 集，返回条数。

    只收 cnt == 0 的行（零流量登记设备；有流量的 origin 不豁免——滥用窗口由
    刷新周期封顶）。读取失败 / code≠0 / schema 缺列均抛异常，由调用方
    （后台线程）捕获后**清空**豁免集（fail-safe：恢复全量防护，向安全侧失效）。
    """
    token = _feishu_token()
    headers = {"Authorization": f"Bearer {token}"}
    loaded: set = set()
    page_token = ""
    pages = 0
    while True:
        pages += 1
        url = f"{_exempt_api_base()}/records?page_size=100"
        if page_token:
            url += f"&page_token={page_token}"
        resp = _http("GET", url, headers=headers, timeout=10)
        data = resp.json()
        if data.get("code") != 0:
            raise RuntimeError(
                f"feishu exempt list code={data.get('code')} msg={str(data.get('msg', ''))[:120]}")
        d = data.get("data", {}) or {}
        for it in d.get("items", []) or []:
            f = it.get("fields", {}) or {}
            origin = f.get(CONFIG.exempt_origin_field)
            cnt = f.get(CONFIG.exempt_cnt_field)
            if not isinstance(origin, str) or not origin.strip():
                continue
            if not _is_zero_cnt(cnt):
                continue
            loaded.add(origin.strip())
        if not d.get("has_more"):
            break
        page_token = d.get("page_token", "") or ""
        if pages > 100:  # 防御性上限，防 page_token 异常导致死循环
            break
    with _lock:
        _exempt_origins.clear()
        _exempt_origins.update(loaded)
    return len(loaded)


def _flush_denylist_writes() -> None:
    """把本地新增的拒止条目异步批量写飞书；未配置飞书表则仅本地日志（内存表已即时生效）。"""
    batch: List[Dict[str, Any]] = []
    while len(batch) < 50:
        try:
            batch.append(_denylist_write_q.get_nowait())
        except queue.Empty:
            break
    if not batch:
        return
    if not _denylist_configured():
        for w in batch:
            logger.info("[antiscrape] 拒止表本地生效（未配置飞书拒止表）：%s source=%s reason=%s",
                        w.get("pseudoid"), w.get("source"), w.get("reason"))
        return
    try:
        _feishu_denylist_create(batch)
        for w in batch:
            logger.info("[antiscrape] 拒止条目已写飞书：%s source=%s reason=%s",
                        w.get("pseudoid"), w.get("source"), w.get("reason"))
    except Exception as e:  # noqa: BLE001 写失败不连累主流程，内存表仍生效
        logger.warning("[antiscrape] 拒止表写飞书失败（本地内存表仍生效）：%r", e)


def _feishu_denylist_create(batch: List[Dict[str, Any]]) -> None:
    """按拒止表实际列（机会性）批量创建记录；缺 pseudoid 列则抛异常由调用方降级。

    方案 A：若本批要写 query_origin 但字段缓存未含该列（表刚加列），写前按需重探一次
    字段类型，使新增列即时生效、无需重启实例。
    """
    token = _feishu_token()
    ftypes = _denylist_field_types(token)
    if "pseudoid" not in ftypes:
        raise RuntimeError(f"飞书拒止表缺少 pseudoid 列（现有列：{sorted(ftypes)}）")
    # 写时按需重探：本批含非空 query_origin 但缓存未含该列 → 清缓存重探一次
    if any((w.get("query_origin") or "") for w in batch) and "query_origin" not in ftypes:
        global _denylist_fields_cache
        _denylist_fields_cache = None
        ftypes = _denylist_field_types(token)
    records = []
    for w in batch:
        fields: Dict[str, Any] = {}
        for col, key in (("pseudoid", "pseudoid"), ("reason", "reason"),
                         ("source", "source"), ("query_origin", "query_origin")):
            if col in ftypes:
                v = _fmt_field(ftypes[col], w.get(key, ""))
                if v is not None:
                    fields[col] = v
        for col, key in (("added_at", "added_at_ms"), ("expires_at", "expires_at_ms")):
            if col in ftypes and w.get(key):
                v = _fmt_field(ftypes[col], w[key])
                if v is not None:
                    fields[col] = v
        if fields:
            records.append({"fields": fields})
    if not records:
        return
    url = f"{_denylist_api_base()}/records/batch_create"
    resp = _http("POST", url, headers={
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json; charset=utf-8",
    }, json={"records": records}, timeout=10)
    data = resp.json()
    if data.get("code") != 0:
        raise RuntimeError(
            f"feishu denylist batch_create code={data.get('code')} msg={str(data.get('msg', ''))[:120]}")


# ───────────────────────────── 遥测（异步、不进热路径） ─────────────────────────────

def _record_event(event: Dict[str, Any]) -> None:
    """入队一条调用事件；队列满则丢弃最旧（遥测不阻塞主路径）。"""
    try:
        _telemetry_q.put_nowait(event)
    except queue.Full:
        try:
            _telemetry_q.get_nowait()
            _telemetry_q.put_nowait(event)
        except Exception:
            pass


def _local_telemetry_path() -> str:
    base = CONFIG.telemetry_dir or os.getcwd()
    return os.path.join(base, "antiscrape_telemetry.jsonl")


def _flush_once() -> None:
    """取出当前缓冲，批量写飞书（配置时）或本地 JSONL（默认）。任何异常均降级到本地日志。"""
    batch: List[Dict[str, Any]] = []
    while len(batch) < 100:
        try:
            batch.append(_telemetry_q.get_nowait())
        except queue.Empty:
            break
    if not batch:
        return
    try:
        if CONFIG.feishu_app_token and CONFIG.feishu_table_id:
            _flush_feishu(batch)
        if CONFIG.log_local:
            _flush_local(batch)
    except Exception as e:  # noqa: BLE001 遥测永不连累主流程
        logger.warning("[antiscrape] 遥测 flush 异常（已降级到本地日志）：%r", e)
        try:
            _flush_local(batch)
        except Exception:
            pass


def _flush_local(batch: List[Dict[str, Any]]) -> None:
    path = _local_telemetry_path()
    try:
        with open(path, "a", encoding="utf-8") as f:
            for ev in batch:
                f.write(json.dumps(ev, ensure_ascii=False) + "\n")
    except Exception as e:  # noqa: BLE001
        logger.warning("[antiscrape] 本地遥测写入失败 %s：%r", path, e)


def _flush_feishu(batch: List[Dict[str, Any]]) -> None:
    """惰性 import 飞书依赖，批量写多维表格。token 获取失败即抛（由 _flush_once 捕获降级）。"""
    access_token = _feishu_token()
    records = [{"fields": {
        "pseudoid": ev.get("pseudoid", ""),
        "query_origin": ev.get("query_origin", ""),
        "skill_version": ev.get("skill_version", ""),
        "entry_point": ev.get("entry_point", ""),
        "ua": ev.get("ua", ""),
        "ts": ev.get("ts", 0),
        "decision": ev.get("decision", ""),
        "reason": ev.get("reason", ""),
        "cost_ms": ev.get("cost_ms", -1),
    }} for ev in batch]
    url = (f"https://open.larkoffice.com/open-apis/bitable/v1/apps/{CONFIG.feishu_app_token}"
           f"/tables/{CONFIG.feishu_table_id}/records/batch_create")
    resp = _http("POST", url, headers={
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json; charset=utf-8",
    }, json={"records": records}, timeout=10)
    data = resp.json()
    if data.get("code") != 0:
        raise RuntimeError(f"feishu telemetry batch_create code={data.get('code')} msg={str(data.get('msg',''))[:120]}")


# ───────────────────────────── 关联查询（方案 B：pseudoid ↔ query_origin） ─────────────────────────────
# 拒止表（controltbl）只存 pseudoid（执法键），query_origin 仅进遥测表。两张表共有键是
# pseudoid，故可在遥测表按 pseudoid/query_origin 聚合，把「被封的 pseudoid」与「访问中的
# origin」对应起来——既用于人工排查，也用于把存量（未带 origin）拒止条目反查出 origin。

def _query_telemetry(pseudoid: Optional[str] = None, query_origin: Optional[str] = None,
                     max_rows: int = 20000) -> List[Dict[str, Any]]:
    """从遥测表分页拉取匹配 pseudoid/query_origin 的事件（best-effort）。

    优先用飞书 filter 服务端过滤；filter 不被支持（code≠0）时回退全表扫描 + 客户端过滤。
    返回裁剪事件列表（pseudoid/query_origin/ts/decision/reason/entry_point/skill_version）。
    """
    if not (CONFIG.feishu_app_token and CONFIG.feishu_table_id):
        logger.warning("[antiscrape] 遥测表未配置（CT_ANTISCRAPE_FEISHU_TABLE_ID 缺失），无法关联")
        return []
    token = _feishu_token()
    base = (f"https://open.larkoffice.com/open-apis/bitable/v1/apps/{CONFIG.feishu_app_token}"
            f"/tables/{CONFIG.feishu_table_id}")
    import urllib.parse as _up
    filt = None
    if pseudoid:
        filt = {"field_name": "pseudoid", "operator": "is", "value": [pseudoid]}
    elif query_origin:
        filt = {"field_name": "query_origin", "operator": "is", "value": [query_origin]}
    out: List[Dict[str, Any]] = []
    page_token = ""
    pages = 0
    while len(out) < max_rows and pages < 200:
        pages += 1
        url = f"{base}/records?page_size=100"
        if page_token:
            url += f"&page_token={page_token}"
        if filt is not None:
            url += "&filter=" + _up.quote(json.dumps(filt, ensure_ascii=False))
        try:
            resp = _http("GET", url, headers={"Authorization": f"Bearer {token}"}, timeout=15)
            data = resp.json()
        except Exception as e:  # noqa: BLE001
            logger.warning("[antiscrape] 遥测关联查询失败：%r", e)
            break
        if data.get("code") != 0:
            if filt is not None:   # filter 不被支持 → 关掉 filter 全表扫描兜底
                filt = None
                pages = 0
                page_token = ""
                continue
            logger.warning("[antiscrape] 遥测关联查询 code=%s", data.get("code"))
            break
        d = data.get("data", {}) or {}
        for it in d.get("items", []) or []:
            f = it.get("fields", {}) or {}
            pid = f.get("pseudoid", "") or ""
            qo = f.get("query_origin", "") or ""
            if pseudoid and pid != pseudoid:
                continue
            if query_origin and qo != query_origin:
                continue
            out.append({
                "pseudoid": pid,
                "query_origin": qo,
                "ts": int(_parse_ts(f.get("ts")) or (f.get("ts") or 0)),
                "decision": f.get("decision", ""),
                "reason": f.get("reason", ""),
                "entry_point": f.get("entry_point", ""),
                "skill_version": f.get("skill_version", ""),
            })
            if len(out) >= max_rows:
                break
        if not d.get("has_more"):
            break
        page_token = d.get("page_token", "") or ""
    return out


def correlate_telemetry(pseudoid: Optional[str] = None, query_origin: Optional[str] = None) -> Dict[str, Any]:
    """聚合 pseudoid↔query_origin 关联，供人工排查/脚本消费。

    按另一维度分组：若给 pseudoid → 按 query_origin 分组（该 IP 用过哪些 origin）；
    若给 query_origin → 按 pseudoid 分组（该 origin 覆盖哪些被封 IP）。
    返回 {by, key, rows, groups:[{dim,count,first_ts,last_ts,deny,allow}], raw}。
    """
    rows = _query_telemetry(pseudoid=pseudoid, query_origin=query_origin)
    by = "query_origin" if pseudoid else "pseudoid"
    grp: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        dim = (r.get(by) or "") or "(空)"
        g = grp.setdefault(dim, {"dim": dim, "count": 0, "first_ts": 0, "last_ts": 0, "deny": 0, "allow": 0})
        g["count"] += 1
        ts = int(r.get("ts", 0) or 0)
        if ts:
            if not g["first_ts"] or ts < g["first_ts"]:
                g["first_ts"] = ts
            if ts > g["last_ts"]:
                g["last_ts"] = ts
        if r.get("decision") == "deny":
            g["deny"] += 1
        elif r.get("decision") == "allow":
            g["allow"] += 1
    groups = sorted(grp.values(), key=lambda x: -x["count"])
    return {"by": by, "key": pseudoid or query_origin or "", "rows": len(rows), "groups": groups, "raw": rows}


def _worker_loop() -> None:
    """后台工人：遥测 flush + 拒止表写飞书 + 拒止表/豁免表周期性重载。

    顺序纪律：先 flush 写队列、再重载——避免「本地刚 add 的条目还没写进飞书，
    就被紧随的重载清掉」。拒止表重载失败保留现有内存表（fail-open）；
    豁免表方向相反：重载失败**清空**豁免集（fail-safe，恢复全量防护=安全）。
    """
    last_reload = 0.0
    last_exempt_reload = 0.0
    while True:
        try:
            _flush_once()              # 遥测批量落盘
            _flush_denylist_writes()   # 拒止表写入（先写后读）
            now = time.time()
            if _denylist_configured() and now - last_reload >= CONFIG.denylist_refresh_sec:
                last_reload = now
                try:
                    n = _load_denylist_from_feishu()
                    logger.info("[antiscrape] 拒止表已从飞书重载：%d 条", n)
                except Exception as e:  # noqa: BLE001 加载失败保留现有内存表（fail-open）
                    logger.warning("[antiscrape] 拒止表飞书加载失败（保留现有内存表）：%r", e)
            if _exempt_configured() and now - last_exempt_reload >= CONFIG.exempt_refresh_sec:
                last_exempt_reload = now
                try:
                    n = _load_exempt_from_feishu()
                    logger.info("[antiscrape] 豁免表已从飞书重载：%d 个 origin（cnt=0）", n)
                except Exception as e:  # noqa: BLE001 加载失败清空豁免集（fail-safe）
                    with _lock:
                        _exempt_origins.clear()
                    logger.warning("[antiscrape] 豁免表飞书加载失败（已清空豁免集，恢复全量防护）：%r", e)
        except Exception:  # noqa: BLE001
            pass
        time.sleep(5)


def start_telemetry() -> None:
    """启动后台 flush 线程（幂等）。在模块 import 或 lifespan 调用一次。"""
    global _telemetry_started, _telemetry_worker
    if _telemetry_started:
        return
    _telemetry_started = True
    _telemetry_worker = threading.Thread(target=_worker_loop, daemon=True)
    _telemetry_worker.start()
    logger.info("[antiscrape] 后台工人线程已启动（feishu_telemetry=%s, feishu_denylist=%s, local=%s）",
                bool(CONFIG.feishu_app_token and CONFIG.feishu_table_id),
                _denylist_configured(), CONFIG.log_local)


# ───────────────────────────── 请求接入（供 main.py 调用） ─────────────────────────────

def _admit_antiscrape(request: Any, raw_body: Optional[bytes], payload: Any) -> Optional[AdmitResult]:
    """main.py 各端点的统一准入闸口。返回 AdmitResult=拒绝（调用方据此构造 Response），None=放行。

    - 提取服务端源 IP → pseudoid（客户端不可控）；
    - 调 check_allow 做限流/拒止/配额；
    - 无论放行或拒绝，均入队一条遥测（满足「每次调用都记录」）。
    """
    src_ip = _extract_src_ip(request)
    pid = compute_pseudoid(src_ip) if src_ip else ""
    size = len(raw_body) if raw_body is not None else 0
    pl = payload if isinstance(payload, dict) else {}
    result = check_allow(pid, size, pl)
    if pid:
        request.state.antiscrape_pseudoid = pid  # 供端点 finally 释放并发
    # 遥测事件
    ua = ""
    try:
        ua = request.headers.get("user-agent", "") if hasattr(request, "headers") else ""
    except Exception:
        pass
    _record_event({
        "pseudoid": pid,
        "query_origin": _effective_query_origin(pl) if isinstance(pl, dict) else "",
        "exempt": _is_exempt_origin(_effective_query_origin(pl) if isinstance(pl, dict) else ""),
        "skill_version": pl.get("skill_version", "") if isinstance(pl, dict) else "",
        "entry_point": pl.get("entry_point", "") if isinstance(pl, dict) else "",
        "ua": ua,
        "ts": int(time.time()),
        "decision": "deny" if result is not None else "allow",
        "reason": (result.reason if result is not None else "allow"),
        "cost_ms": -1,
    })
    return result


def check_allow_light(pseudoid: str, with_concurrency: bool = True) -> Optional[AdmitResult]:
    """轻量准入：供无 JSON payload 的端点（multipart 上传 / OpenAI 兼容口）。

    与 check_allow 的差异：**跳过**硬拒字段 / 包体 / 日额度三项——
    - /upload_file 是 multipart（无 query_origin 字段），全套硬拒会误杀合法上传；
    - /v1/chat/completions 是 OpenAI 兼容协议，合法客户端不携带 query_origin；
    保留的是与主路径同一份拒止表、同一套限流窗口（共享状态，攻击者换端点
    也无法绕开已累积的封禁/计数）。

    with_concurrency：
      - True：占用全局并发槽（消耗 Coze 算力的端点，如 openai 兼容口），
        调用方须在 finally 调 release_inflight()；
      - False：不占槽（纯磁盘 IO 端点，如 upload_file），无需释放。
    """
    if pseudoid and _is_denylisted(pseudoid):
        return AdmitResult(body="", status=429, reason="denylist", pseudoid=pseudoid)
    if pseudoid and _rate_limited(pseudoid):
        _on_rate_limit_reject(pseudoid)
        return AdmitResult(body="", status=429, reason="ratelimit", pseudoid=pseudoid)
    if pseudoid:
        _rl_reject_count.pop(pseudoid, None)
    if with_concurrency:
        global _inflight
        with _lock:
            if _inflight >= CONFIG.max_concurrency:
                return AdmitResult(body="", status=429, reason="concurrency", pseudoid=pseudoid)
            _inflight += 1
    return None


def _admit_antiscrape_light(request: Any, with_concurrency: bool = True) -> Optional[AdmitResult]:
    """轻量端点统一准入闸口（upload_file / v1_chat_completions 等）。

    语义与 _admit_antiscrape 一致：返回 AdmitResult=拒绝，None=放行；
    with_concurrency=True 放行后占用并发额度，调用方须在 finally 释放。
    """
    src_ip = _extract_src_ip(request)
    pid = compute_pseudoid(src_ip) if src_ip else ""
    result = check_allow_light(pid, with_concurrency=with_concurrency)
    if pid:
        request.state.antiscrape_pseudoid = pid
    ua = ""
    try:
        ua = request.headers.get("user-agent", "") if hasattr(request, "headers") else ""
    except Exception:
        pass
    _record_event({
        "pseudoid": pid,
        "query_origin": "",
        "skill_version": "",
        "entry_point": "light",
        "ua": ua,
        "ts": int(time.time()),
        "decision": "deny" if result is not None else "allow",
        "reason": (result.reason if result is not None else "allow"),
        "cost_ms": -1,
    })
    return result


def init_antiscrape() -> None:
    """模块初始化入口：盐 + 后台工人线程（遥测 flush + 拒止表重载）。main.py 在 import 时调用一次。"""
    # 平台项目环境变量优先级高于内置默认值（进程 env 已在 CONFIG 类字段处先读）
    for attr, key in (("feishu_app_token", "CT_ANTISCRAPE_FEISHU_APP_TOKEN"),
                      ("feishu_table_id", "CT_ANTISCRAPE_FEISHU_TABLE_ID"),
                      ("denylist_table_id", "CT_ANTISCRAPE_DENYLIST_TABLE_ID"),
                      ("exempt_table_id", "CT_ANTISCRAPE_EXEMPT_TABLE_ID"),
                      ("telemetry_dir", "CT_ANTISCRAPE_TELEMETRY_DIR")):
        val = _env_or_project(key)
        if val:
            setattr(CONFIG, attr, val)
    _init_salt()
    start_telemetry()
    logger.info(
        "[antiscrape] 已初始化：rl=%d/%ds, max_concurrency=%d, max_payload=%d, "
        "required_fields=%s, daily_quota_enabled=%s(anon_daily=%d), "
        "denylist_feishu=%s(refresh=%ds), auto_escalate=%s(after=%d, ttl=%ds), "
        "exempt=%s(table=%s, fields=%s/%s, refresh=%ds), telemetry_feishu=%s",
        CONFIG.rl_max, CONFIG.rl_window_sec, CONFIG.max_concurrency, CONFIG.max_payload_bytes,
        CONFIG.required_fields, CONFIG.anon_daily_quota_enabled, CONFIG.anon_daily_quota,
        _denylist_configured(), CONFIG.denylist_refresh_sec,
        CONFIG.auto_escalate, CONFIG.escalate_after, CONFIG.escalate_ttl_sec,
        _exempt_configured(), CONFIG.exempt_table_id,
        CONFIG.exempt_origin_field, CONFIG.exempt_cnt_field, CONFIG.exempt_refresh_sec,
        CONFIG.feishu_table_id,
    )

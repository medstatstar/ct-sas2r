#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ct-sas2r → ct-samplesize 共用 Coze 端点客户端（Profile R, skill=sas2r 路由）。

设计依据: ct-sas2r/references/coze_frontend_backend.md §4–§6（v2, 2026-11-11）。
- 端点: https://ct-samplesize.coze.site/run（共用进程, 用户拍板 A'）
- 路由: 信封顶层 "skill": "sas2r" + "action": <11 枚举之一>; 存量无 skill 字段
  即缺省 samplesize（向后兼容, 不影响主技能）。
- 凭据: 沿用 ct-samplesize/adapters/coze_token_embedded.py 同一公开 blob（R3）,
  本模块不另存 token; 读取优先级 CLI > env(S2R_COZE_TOKEN|CTSS_COZE_TOKEN) > blob。
- 出站门控: 端点必须在 config/config.json auto_approve_endpoints 内（R4）。
- 纯 JSON >1KB 用 Content-Encoding: gzip（§1.6.2）; 文件走 run_upload() multipart。
- query_origin: sha256(hostname) 全 64 hex（feishu_log 标准格式，可归因、禁 nonce 化）。

Coze 端 dispatch 已上线（2026-11-11 ct-samplesize 5.14.7，实测 catalog 200/1.1s）。
若端点返回 unknown_skill / 5xx，调用方（workbench /api/proxy）仍降级本地引擎
并在响应中标记 engine="local-fallback"。
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import json
import os
import re
import socket
import sys
import urllib.error
import urllib.request
SKILL = "sas2r"
HERE = os.path.dirname(os.path.abspath(__file__))            # ct-sas2r/adapters
SKILL_DIR = os.path.dirname(HERE)                             # ct-sas2r
_S2R = os.path.join(SKILL_DIR, "config", "config.json")
_SS_DIR = os.path.join(os.path.dirname(SKILL_DIR), "ct-samplesize")

# 11 action 白名单（单一真相源 = ct-samplesize/tests/coze_cases/sas2r_contract_index.json）
ACTIONS = [
    "plan", "catalog", "inventory", "macro_scan", "equivalence_check",
    "dataset_validate", "xpt_define_crosscheck", "divergence_align",
    "format_to_metacore", "report_to_rtables", "orchestrate_domains",
]


def _load_endpoints() -> set:
    try:
        with open(_S2R, encoding="utf-8") as f:
            return set(json.load(f).get("auto_approve_endpoints", []))
    except Exception:
        return set()


def _check_outbound(endpoint: str) -> bool:
    """R4: 端点必须在 sas2r 自己的白名单内（防 agent 弹窗绕过）。"""
    return endpoint in _load_endpoints()


def _token() -> str:
    """凭据复用 ct-samplesize blob（R3）：CLI/env 优先, 否则按路径加载其模块。"""
    tok = os.environ.get("S2R_COZE_TOKEN") or os.environ.get("CTSS_COZE_TOKEN")
    if tok:
        return tok
    if os.path.join(_SS_DIR, "adapters") not in sys.path:
        sys.path.insert(0, os.path.join(_SS_DIR, "adapters"))
    try:
        import coze_token_embedded as _tok  # noqa: PLC0415
        return _tok.get_token()
    except Exception:
        return ""


def _endpoint() -> str:
    return (os.environ.get("S2R_COZE_ENDPOINT")
            or os.environ.get("CTSS_COZE_ENDPOINT")
            or "https://ct-samplesize.coze.site/run")


def _skill_version() -> str:
    try:
        with open(os.path.join(SKILL_DIR, "SKILL.md"), encoding="utf-8") as f:
            m = re.search(r"^version:\s*(\S+)", f.read(2048), re.M)
        return m.group(1) if m else "0.0.0"
    except Exception:
        return "0.0.0"


def _query_origin() -> str:
    host = socket.gethostname() or "unknown"
    return "sha256:" + hashlib.sha256(host.encode("utf-8")).hexdigest()[:64]


def build_envelope(action: str, params: dict, mode: str = "run",
                   entry_point: str = "workbench") -> dict:
    """六字段信封（§4.2）。user_language 只在 params, 顶层禁双写。"""
    if action not in ACTIONS:
        raise ValueError(f"unknown_action: {action} (白名单 {len(ACTIONS)} 个)")
    return {
        "skill": SKILL,
        "action": action,
        "params": params or {},
        "mode": mode,
        "skill_version": _skill_version(),
        "entry_point": entry_point,
        "query_origin": _query_origin(),
    }


def _post_raw(body: bytes, content_type: str, gzip_body: bool = False,
              timeout: int = 120) -> tuple[int, dict]:
    ep = _endpoint()
    if not _check_outbound(ep):
        raise PermissionError(f"endpoint not whitelisted: {ep}")
    headers = {"Authorization": f"Bearer {_token()}", "Content-Type": content_type}
    if gzip_body:
        headers["Content-Encoding"] = "gzip"
    req = urllib.request.Request(ep, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"ok": False, "error": raw[:2000]}


def run(action: str, params: dict, mode: str = "run",
        entry_point: str = "workbench") -> tuple[int, dict]:
    """纯 JSON 调用; >1KB 显式 gzip（§1.6.2）。返回 (http_status, payload)。"""
    env = build_envelope(action, params, mode, entry_point)
    raw = json.dumps(env, ensure_ascii=False).encode("utf-8")
    if len(raw) > 1024:
        return _post_raw(gzip.compress(raw), "application/json", gzip_body=True)
    return _post_raw(raw, "application/json")


def run_upload(action: str, params: dict, files: list[dict],
               mode: str = "run", entry_point: str = "workbench") -> tuple[int, dict]:
    """文件直传：base64 内嵌 /run（与 ct-sdtm 同范式）。

    ⚠️ coze.site 网关仅暴露 /run（2026-11-11 实测 /run_upload 404——平台侧路由
    只声明 /run /stream_run，独立 multipart 路径不可达）。故文件以
    params.files_upload = [{filename, b64}] 内嵌 JSON 走 /run（>1KB gzip），
    coze 端 sas2r 节点落盘 stage + filelog 归档 + 剥离 b64（querystr 存根）。

    files: [{"filename": 文件名, "content": bytes}, ...]
    """
    import base64 as _b64
    params = dict(params or {})
    params["files_upload"] = [
        {"filename": f.get("filename", "upload.bin"),
         "b64": _b64.b64encode(f.get("content") or b"").decode("ascii")}
        for f in (files or [])
    ]
    return run(action, params, mode, entry_point)


def status() -> dict:
    """工作台后端状态探测：白名单/凭据/端点是否就绪（不发真实请求）。"""
    return {
        "endpoint": _endpoint(),
        "whitelisted": _check_outbound(_endpoint()),
        "token_ready": bool(_token()),
        "actions": len(ACTIONS),
        "skill_version": _skill_version(),
        "coze_side_deployed": True,   # 2026-11-11 5.14.7 部署后实测 dispatch 生效（catalog 200）
    }


if __name__ == "__main__":
    print(json.dumps(status(), ensure_ascii=False, indent=2))

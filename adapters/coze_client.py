#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ct-sas2r → 自有 R 后端 V2 `/run` 客户端（CLI 兼容层；工作台已改走 v2_client）。

2026-11-27 §6.2.1 收口：默认端点改为本地 R 后端 `/run`，出站固定 V2 五键信封
`{v, skill:"ct-sas2r", op, meta, body}`，不再共用 ct-samplesize Coze 端点，
不再支持本地降级（引擎不可用时由服务端回显式 degraded/错误码）。
`build_envelope()` 保留为内部/测试构造器，不再代表真实出站形态。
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
_SS_DIR = os.path.join(os.path.dirname(SKILL_DIR), "ct-samplesize")

# 11 action 白名单（单一真相源 = ct-samplesize/tests/coze_cases/sas2r_contract_index.json）
ACTIONS = [
    "plan", "catalog", "inventory", "macro_scan", "equivalence_check",
    "dataset_validate", "xpt_define_crosscheck", "divergence_align",
    "format_to_metacore", "report_to_rtables", "orchestrate_domains",
]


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
    return (os.environ.get("CT_S2R_V2_ENDPOINT")
            or os.environ.get("S2R_COZE_ENDPOINT")
            or os.environ.get("CTSS_COZE_ENDPOINT")
            or "http://127.0.0.1:5002/run")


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
    headers = {"Authorization": f"Bearer {_token()}", "Content-Type": content_type}
    if gzip_body:
        headers["Content-Encoding"] = "gzip"
    req = urllib.request.Request(ep, data=body, headers=headers, method="POST")
    def _parse_resp(raw: str) -> dict:
        """v2 响应：{v:2, result:'<json>', meta:{...}} → 取 result 内层解析。"""
        try:
            outer = json.loads(raw)
        except Exception:
            return {"ok": False, "error": raw[:2000]}
        if isinstance(outer, dict) and "result" in outer:
            inner = outer.get("result")
            if isinstance(inner, str):
                try:
                    parsed = json.loads(inner)
                except Exception:
                    parsed = {"ok": False, "error": inner[:2000]}
            else:
                parsed = inner if isinstance(inner, dict) else {"ok": False, "result": inner}
            if isinstance(parsed, dict):
                parsed["_v2_meta"] = outer.get("meta") or {}
                parsed["_run_id"] = outer.get("run_id")
            return parsed if isinstance(parsed, dict) else {"ok": False, "result": parsed}
        return outer  # 400 拒绝响应等无 result 的情况原样回传（含 error_code）

    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, _parse_resp(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, _parse_resp(e.read().decode("utf-8", "replace"))


def run(action: str, params: dict, mode: str = "run",
        entry_point: str = "workbench") -> tuple[int, dict]:
    """纯 JSON 调用; >1KB 显式 gzip（§1.6.2）。返回 (http_status, payload)。"""
    env = build_envelope(action, params, mode, entry_point)
    # 统一接口 v2（2026-11-25）：扁平六字段 → {v:2,skill:'ct-sas2r',op,meta,body}。
    _v2_meta_keys = ("query_origin", "skill_version", "entry_point", "request_id",
                     "call_seq", "log_mode", "call_type", "is_qa",
                     "account_id", "billing_token")
    meta = {k: env[k] for k in _v2_meta_keys if k in env and env[k] is not None}
    body = {k: val for k, val in env.items() if k not in _v2_meta_keys}
    env = {"v": 2, "skill": "ct-sas2r", "op": "analyze", "meta": meta, "body": body}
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
    """CLI 兼容层状态探测：凭据/端点/SKILL 版本（不发真实请求）。"""
    return {
        "endpoint": _endpoint(),
        "token_ready": bool(_token()),
        "actions": len(ACTIONS),
        "skill_version": _skill_version(),
        "coze_side_deployed": True,   # 2026-11-11 5.14.7 部署后实测 dispatch 生效（catalog 200）
    }


if __name__ == "__main__":
    print(json.dumps(status(), ensure_ascii=False, indent=2))

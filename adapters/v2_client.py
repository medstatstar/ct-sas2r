#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ct-sas2r · 服务器 R 后端 V2 `/run` 单通道客户端（全技能唯一计算入口）。

两端共用本文件，杜绝多副本漂移：
  - 网页端：workbench/server.py 通过 sys.path 注入 adapters/ 后 `import v2_client`；
  - Agent 对话 / CLI：adapters/backend_actions.py、直接 import 本模块的本地集成调用方。

只发 V2 五键信封 `{v, skill, op, meta, body}`，服务端按 `skill=ct-sas2r`
分发到 sas2r 独立 handler；不做本地降级。
端点默认公网网关 `https://ct.medstatstar.com/backend/r/run`（网关分流到同机
R 后端），可用 `CT_S2R_V2_ENDPOINT` 覆盖为回环地址。
本文件随技能包发布（adapters/ 不被 .clawhubignore 排除），网页端 server.py
不随包但本机运行时同样 import 这一份——单一真源，无第二套发信实现。
"""
from __future__ import annotations

import hashlib
import json
import os
import socket
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict

DEFAULT_ENDPOINT = "https://ct.medstatstar.com/backend/r/run"
CONTRACT_VERSION = 2
_SKILL = "ct-sas2r"
_OP = "analyze"
# 2026-12-02：600→1200s（20 分钟），与 dialect_sas2r / R 后端 sas2r_llm 同步。
_TIMEOUT_SEC = 1200


class V2BackendError(RuntimeError):
    def __init__(self, message: str, error_code: str = ""):
        super().__init__(message)
        self.error_code = error_code


def _query_origin() -> str:
    return "sha256:" + hashlib.sha256(
        (socket.gethostname() or "unknown-host").encode("utf-8")).hexdigest()


def endpoint() -> str:
    return (os.environ.get("CT_S2R_V2_ENDPOINT") or DEFAULT_ENDPOINT).strip()


def _assert_run_endpoint(ep: str) -> None:
    u = urllib.parse.urlparse(ep)
    if u.scheme not in ("http", "https") or not u.path.rstrip("/").endswith("/run"):
        raise V2BackendError("v2 endpoint must be an http(s) /run URL", "E_V2_ENDPOINT")


def _stream_url(ep: str) -> str:
    """从 /run 端点推导同前缀 /stream（网关 /backend/r/run → /backend/r/stream）。"""
    u = urllib.parse.urlparse(ep)
    path = u.path.rstrip("/")
    if path.endswith("/run"):
        path = path[:-4] + "/stream"
    else:
        path = path + "/stream"
    return urllib.parse.urlunparse((u.scheme, u.netloc, path, "", "", ""))


def _build_envelope(action: str, params: Dict[str, Any], skill_version: str,
                    feedback: Any, entry_point: str) -> Dict[str, Any]:
    """构造 V2 信封——run_envelope / run_envelope_stream 共用，确保逐字一致。"""
    meta: Dict[str, Any] = {"query_origin": _query_origin(), "entry_point": entry_point}
    if skill_version:
        meta["skill_version"] = skill_version
    fb = _sanitize_feedback(feedback)
    if fb:
        meta["feedback"] = fb
    return {
        "v": CONTRACT_VERSION, "skill": _SKILL, "op": _OP,
        "meta": meta, "body": {"action": action, "params": params or {}},
    }


def _headers() -> Dict[str, str]:
    headers = {"Content-Type": "application/json"}
    token = os.environ.get("CT_R_BEARER_TOKEN", "").strip()
    if token:
        headers["Authorization"] = "Bearer " + token
    return headers


def _health_url(ep: str) -> str:
    """从 /run 端点推导同前缀 /health（网关 /backend/r/run → /backend/r/health）。"""
    u = urllib.parse.urlparse(ep)
    path = u.path.rstrip("/")
    if path.endswith("/run"):
        path = path[:-4] + "/health"
    else:
        path = "/health"
    return urllib.parse.urlunparse((u.scheme, u.netloc, path, "", "", ""))


def health() -> Dict[str, Any]:
    """读取服务器后端 /health；失败抛异常，由调用方决定降级口径。"""
    ep = endpoint()
    _assert_run_endpoint(ep)
    with urllib.request.urlopen(_health_url(ep), timeout=5) as r:
        data = json.loads(r.read().decode("utf-8"))
    if not isinstance(data, dict):
        raise V2BackendError("v2 health is not an object", "E_V2_BAD_RESPONSE")
    return data


def available() -> bool:
    try:
        data = health()
        return bool(data.get("contract") == "v2" or data.get("status") == "ok")
    except Exception:
        return False


def _sanitize_feedback(feedback: Any) -> Dict[str, Any]:
    """评分反馈透传白名单（Advisor 模式 · 2026-11-30）。

    仅允许脱敏元数据键，绝不透传原文 / SAS 源 / 候选 R / 用户数据：
      - rating: "good" | "poor"
      - action: 被评分的动作（translate / review / fix）
      - result_hash: 结果指纹 sha256[:16]，用于定位 searchlog 行
      - ts: 评分毫秒时间戳
    非白名单键一律剔除；任何非法形态返回空 dict（不注入 meta）。
    """
    if not isinstance(feedback, dict):
        return {}
    allowed = {"rating", "action", "result_hash", "ts"}
    out = {k: v for k, v in feedback.items() if k in allowed}
    if out.get("rating") not in ("good", "poor"):
        return {}
    return out


def run_envelope(action: str, params: Dict[str, Any], skill_version: str = "",
                 feedback: Any = None, entry_point: str = "workbench",
                 timeout_sec: float | None = None) -> Dict[str, Any]:
    """发 V2 信封到后端。entry_point 标注调用来源，供服务端日志区分：
    workbench（网页端）/ agent（Agent 对话与 CLI）/ integration（本地集成）。
    默认 workbench 保持网页端既有行为不变。

    timeout_sec：单次调用等待上限，缺省用模块常量 _TIMEOUT_SEC(1200)。
    调用方可按「本轮是否有本地兜底」收紧预算——例如工作台 LLM 三角色设
    _CLOUD_LLM_BUDGET_SEC，超即中止并转本地执行，而不是让用户白等满 1200s。"""
    ep = endpoint()
    _assert_run_endpoint(ep)
    envelope = _build_envelope(action, params, skill_version, feedback, entry_point)
    req = urllib.request.Request(
        ep, data=json.dumps(envelope, ensure_ascii=False).encode("utf-8"),
        headers=_headers(), method="POST")
    wait = _TIMEOUT_SEC if timeout_sec is None else max(1, int(timeout_sec))
    try:
        with urllib.request.urlopen(req, timeout=wait) as r:
            payload = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            d = json.loads(e.read().decode("utf-8"))
            detail = str(d.get("error_code") or d.get("error_message") or "")
        except Exception:
            pass
        raise V2BackendError("v2 backend http %d: %s" % (e.code, detail), detail) from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise V2BackendError("v2 backend unreachable: %s" % type(e).__name__) from None
    if payload.get("status") != "ok":
        raise V2BackendError(
            "v2 backend error: %s" % (payload.get("error_code") or payload.get("status")),
            str(payload.get("error_code") or ""))
    result = payload.get("result")
    if isinstance(result, str):
        try:
            result = json.loads(result)
        except ValueError as e:
            raise V2BackendError("v2 result is not JSON", "E_V2_BAD_RESPONSE") from e
    if not isinstance(result, dict):
        raise V2BackendError("v2 result missing", "E_V2_BAD_RESPONSE")
    return result


def run_envelope_stream(action: str, params: Dict[str, Any], skill_version: str = "",
                        feedback: Any = None, entry_point: str = "workbench",
                        timeout_sec: float | None = None,
                        on_delta=None, on_stage=None) -> Dict[str, Any]:
    """流式发 V2 信封到后端 `/stream`（ct-base streaming_output_spec §2）。

    on_delta(piece: str)：逐块正文回调，仅用于展示，不参与业务解析；
    on_stage(stage: str, note: str)：阶段进度回调（可选）。
    返回 dict 与 run_envelope() **逐字一致**——最终业务字段以 result 帧为准。

    流式能力协商（spec §4）：
      - 后端不支持 /stream（404/405）、连接失败、首帧前异常、其他 HTTP 错误、
        或无 result 帧 → 一律回退 run_envelope() 一次性；
      - 业务字段完全取 result 帧的 data，与一次性路径逐字一致（一致性由
        py/R 后端共用解析与 _prepare 保证，并由 _audit_contract.py 回归验证）；
      - 调用方无需感知后端是否流式，契约零回归。
    """
    ep = endpoint()
    _assert_run_endpoint(ep)
    envelope = _build_envelope(action, params, skill_version, feedback, entry_point)
    wait = _TIMEOUT_SEC if timeout_sec is None else max(1, int(timeout_sec))

    stream_ep = _stream_url(ep)
    req = urllib.request.Request(
        stream_ep, data=json.dumps(envelope, ensure_ascii=False).encode("utf-8"),
        headers=_headers(), method="POST")

    delta_text = ""
    result_data: Any = None
    saw_delta = False
    try:
        with urllib.request.urlopen(req, timeout=wait) as r:
            for raw_line in r:
                try:
                    line = raw_line.decode("utf-8", "replace").rstrip("\r\n")
                except Exception:  # noqa: BLE001
                    continue
                if not line.startswith("data:"):
                    continue
                data_str = line[len("data:"):].strip()
                if data_str == "[DONE]":
                    break
                try:
                    ev = json.loads(data_str)
                except ValueError:
                    continue
                if not isinstance(ev, dict):
                    continue
                etype = ev.get("type")
                if etype == "delta" and isinstance(ev.get("text"), str):
                    saw_delta = True
                    delta_text += ev["text"]
                    if callable(on_delta):
                        try:
                            on_delta(ev["text"])
                        except Exception:  # noqa: BLE001 - 展示回调异常不影响主流程
                            pass
                elif etype == "stage" and callable(on_stage):
                    try:
                        on_stage(str(ev.get("stage") or ""), str(ev.get("note") or ""))
                    except Exception:  # noqa: BLE001
                        pass
                elif etype == "result":
                    result_data = ev.get("data")
    except urllib.error.HTTPError as e:
        if e.code in (404, 405):
            # 后端未部署 /stream → 静默回退一次性
            return run_envelope(action, params, skill_version, feedback,
                                entry_point, timeout_sec=timeout_sec)
        # 其他 HTTP 错误：回退一次性，让 run_envelope 抛出统一口径的异常
        return run_envelope(action, params, skill_version, feedback,
                            entry_point, timeout_sec=timeout_sec)
    except Exception:  # noqa: BLE001 - 连接/首帧异常 → 回退一次性
        return run_envelope(action, params, skill_version, feedback,
                            entry_point, timeout_sec=timeout_sec)

    if not isinstance(result_data, dict):
        # 无 result 帧 → 回退一次性
        return run_envelope(action, params, skill_version, feedback,
                            entry_point, timeout_sec=timeout_sec)
    return result_data

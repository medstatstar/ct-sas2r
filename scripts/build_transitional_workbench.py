#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_transitional_workbench.py — 为尚无工作台的 CT 技能生成过渡页面（§24）。

用户 2026-11-12 指令：未来所有 CT 技能都会有工作台；在完整视图落地前，
先给 ct-tlf / ct-analysis / ct-submission 一个**兼容契约的过渡页面**：
  - 标准外壳 + #wb-cthome / wbGoCtHome() / CT_HOME（§18.3-C7）
  - crossSkill=leaf + thin-links.js + wb-thinlink.js/css（§24 C8/C9）
  - /api/config /api/health /api/status /api/domains（与其它工作台同形）
  - 一个演示用 file input，用于实测「SAS 来源检测 → 深链回枢纽」

生成物为独立静态页，不改动技能业务逻辑；完整视图落地时直接替换 workbench.html。
用法： python scripts/build_transitional_workbench.py [--check]
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SKILLS_ROOT = os.path.dirname(os.path.dirname(HERE))
CT_BASE = os.path.join(SKILLS_ROOT, "ct-base")
TOKENS_SRC = os.path.join(CT_BASE, "workbench", "tokens.css")

TARGETS = {
    "ct-tlf": {"port": 8792, "zh": "TLF 图表工作台（过渡）", "en": "TLF Workbench (transitional)",
               "domain": "TLF", "focus_zh": "TLF / 图表", "focus_en": "TLF / charts"},
    "ct-analysis": {"port": 8793, "zh": "统计分析工作台（过渡）", "en": "Analysis Workbench (transitional)",
                    "domain": "分析", "focus_zh": "统计分析", "focus_en": "statistical analysis"},
    "ct-submission": {"port": 8794, "zh": "递交工作台（过渡）", "en": "Submission Workbench (transitional)",
                      "domain": "递交", "focus_zh": "递交物", "focus_en": "submission package"},
}

HTML = """<!DOCTYPE html>
<html lang="zh" data-brand="academic-navy" data-theme="light" data-skill="__SLUG__">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>__SLUG__ · __TITLE_ZH__</title>
  <link rel="stylesheet" href="./tokens.css" />
  <link rel="stylesheet" href="./wb-thinlink.css" />
  <style>
    body{margin:0;background:var(--wb-bg,#f7f9fc);color:var(--wb-text,#22303f);font-family:var(--wb-font-sans,system-ui,-apple-system,"Segoe UI",sans-serif)}
    .wb-topbar{display:flex;align-items:center;gap:12px;height:60px;padding:0 18px;background:var(--wb-topbar-bg,#12345a);color:var(--wb-on-topbar,#fff)}
    .wb-titles{flex:1;min-width:0}.wb-titles h1{margin:0;font-size:16px;font-weight:500}.wb-titles p{margin:2px 0 0;font-size:12px;opacity:.8}
    .wb-topbar button{height:32px;padding:5px 11px;border:1px solid rgba(255,255,255,.35);border-radius:6px;background:transparent;color:inherit;font-size:12px;cursor:pointer}
    .wb-wrap{max-width:880px;margin:0 auto;padding:28px 20px 48px}
    .wb-card{border:1px solid var(--wb-border,#ccd8e6);border-radius:10px;background:var(--wb-surface,#fff);padding:18px 20px;margin:16px 0}
    .wb-card h2{margin:0 0 8px;font-size:17px;font-weight:500}
    .wb-card p{font-size:13px;line-height:1.65;margin:8px 0}
    .wb-note{border-left:3px solid var(--wb-brand,#185fa5);background:var(--wb-surface,#fff);padding:10px 14px;font-size:13px;line-height:1.6;margin:14px 0}
    .wb-btn{display:inline-block;padding:7px 14px;border:1px solid var(--wb-brand,#185fa5);border-radius:6px;color:var(--wb-brand,#185fa5);text-decoration:none;font-size:13px}
    .mono{font-family:var(--wb-font-mono,ui-monospace,Consolas,monospace);font-size:12px}
    .wb-hero-badge{display:inline-block;padding:3px 9px;border:1px solid var(--wb-border,#ccd8e6);border-radius:12px;font-size:12px}
  </style>
</head>
<body>
  <header class="wb-topbar">
    <div class="wb-titles"><h1 data-i18n="appName">__TITLE_ZH__</h1><p data-i18n="appHint">__HINT_ZH__</p></div>
    <span class="wb-hero-badge" data-i18n="backend">本地预览</span>
    <button id="wb-lang" onclick="wbToggleLang()" data-i18n="langTarget">EN</button>
    <button id="wb-cthome" onclick="wbGoCtHome()" data-i18n-title="ctHomeTitle" data-i18n-aria-label="ctHome" data-i18n="ctHome">CT 首页</button>
  </header>
  <main class="wb-wrap">
    <div id="wb-thinlink-mount"></div>
    <div class="wb-card">
      <span class="wb-hero-badge" data-i18n="badge">过渡页面</span>
      <h2 data-i18n="heroTitle">__HERO_ZH__</h2>
      <p data-i18n="heroBody">__BODY_ZH__</p>
      <p><a class="wb-btn" id="wb-hub-link" href="https://sas2r.ct.medstatstar.com/" data-i18n="hubBtn">前往 ct-sas2r 枢纽</a></p>
    </div>
    <div class="wb-card">
      <h2 data-i18n="demoTitle">SAS 来源检测演示</h2>
      <p data-i18n="demoBody">选择一个 .sas7bdat / .xpt / .sas 文件，或粘贴含 PROC / %macro 的代码，验证薄连接入口提示与深链回流。</p>
      <input type="file" id="demo-file" aria-label="SAS source file" />
      <p class="mono" data-i18n="demoContract">__CONTRACT__</p>
    </div>
    <div class="wb-note" data-i18n="noteBody">__NOTE_ZH__</div>
  </main>
  <script src="./thin-links.js"></script>
  <script src="./wb-thinlink.js"></script>
  <script>
  const CT_HOME="https://ct.medstatstar.com/";
  window.CT_HOME=CT_HOME;
  window.wbGoCtHome=function(){ window.location.href=CT_HOME; };
  const I18N={
    zh:{
      appName:"__TITLE_ZH__",appHint:"__HINT_ZH__",backend:"本地预览",ctHome:"CT 首页",ctHomeTitle:"返回 CT 首页",langTarget:"EN",
      badge:"过渡页面",heroTitle:"__HERO_ZH__",heroBody:"__BODY_ZH__",hubBtn:"前往 ct-sas2r 枢纽",
      demoTitle:"SAS 来源检测演示",demoBody:"选择一个 .sas7bdat / .xpt / .sas 文件，或粘贴含 PROC / %macro 的代码，验证薄连接入口提示与深链回流。",
      demoContract:"__CONTRACT__",noteBody:"__NOTE_ZH__"
    },
    en:{
      appName:"__TITLE_EN__",appHint:"Transitional CT workbench (thin-link compatible)",backend:"Local preview",ctHome:"CT home",ctHomeTitle:"Back to CT hub",langTarget:"中",
      badge:"Transitional page",heroTitle:"__HERO_EN__",heroBody:"__BODY_EN__",hubBtn:"Open ct-sas2r hub",
      demoTitle:"SAS-origin detection demo",demoBody:"Pick a .sas7bdat / .xpt / .sas file, or paste code containing PROC / %macro, to verify the thin-link hint and deep link.",
      demoContract:"__CONTRACT__",noteBody:"__NOTE_EN__"
    }
  };
  let WB_LANG=(navigator.language||"zh").toLowerCase().indexOf("zh")===0?"zh":"en";
  function L(k){ return (I18N[WB_LANG]&&I18N[WB_LANG][k])||k; }
  function wbLocalize(){
    document.querySelectorAll("[data-i18n]").forEach(el=>el.textContent=L(el.getAttribute("data-i18n")));
    document.querySelectorAll("[data-i18n-title]").forEach(el=>el.title=L(el.getAttribute("data-i18n-title")));
    document.querySelectorAll("[data-i18n-aria-label]").forEach(el=>el.setAttribute("aria-label",L(el.getAttribute("data-i18n-aria-label"))));
    document.documentElement.lang=WB_LANG; window.WB_LANG=WB_LANG;
    const h=document.getElementById("wb-hub-link");
    if(h&&window.WBThinLink) h.href=window.WBThinLink.hubUrl();
  }
  function wbToggleLang(){ WB_LANG=WB_LANG==="zh"?"en":"zh"; wbLocalize();
    try{ document.dispatchEvent(new Event("wb:langchange")); window.dispatchEvent(new Event("wbthinlink:langchange")); }catch(e){}
  }
  wbLocalize();
  </script>
</body>
</html>
"""

SERVER = """#!/usr/bin/env python3
# -*- coding: utf-8 -*-
""" + '"""' + """__SLUG__ 过渡工作台本地后端（§24 / §18.3-C7 兼容面，仅标准库）。""" + '"""' + """
import json, os, sys
from http.server import HTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = __PORT__


class Handler(SimpleHTTPRequestHandler):
    def _send(self, code, payload, ctype="application/json; charset=utf-8"):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if isinstance(payload, (dict, list)) else (payload if isinstance(payload, bytes) else b"")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/":
            self.path = "/workbench.html" + ("?" + urlparse(self.path).query if urlparse(self.path).query else "")
            return super().do_GET()
        if path == "/api/health":
            return self._send(200, {"ok": True, "skill": "__SLUG__", "transitional": True})
        if path == "/api/status":
            return self._send(200, {"available": True, "mode": "transitional", "crossSkill": "leaf"})
        if path == "/api/config":
            try:
                with open(os.path.join(HERE, "workbench.config.json"), encoding="utf-8") as f:
                    return self._send(200, json.load(f))
            except Exception as e:
                return self._send(500, {"ok": False, "error": str(e)})
        if path == "/api/domains":
            try:
                with open(os.path.join(HERE, "thin-links.json"), encoding="utf-8") as f:
                    return self._send(200, json.load(f))
            except Exception as e:
                return self._send(503, {"ok": False, "error": str(e)})
        if path == "/favicon.ico":
            return self._send(204, b"")
        return super().do_GET()

    def log_message(self, fmt, *args):
        sys.stderr.write("[__SLUG__-wb] " + (fmt % args) + "\\n")


def main():
    os.chdir(HERE)
    port = int(os.environ.get("WB_PORT", PORT))
    srv = HTTPServer(("127.0.0.1", port), Handler)
    print("__SLUG__ transitional workbench: http://127.0.0.1:%d/" % port)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
"""


def config_for(slug, meta):
    return {
        "skill": slug,
        "version": "0.1.0-transitional",
        "title": {"zh": meta["zh"], "en": meta["en"]},
        "theme": {"brand": "academic-navy", "mode": "light"},
        "backend": {"mode": "local", "port": meta["port"]},
        "i18n": {"defaultLang": "zh", "dictionaries": "inline"},
        "views": [{"id": "overview", "icon": "book",
                   "label": {"zh": "概览", "en": "Overview"}}],
        "crossSkill": {"hub": "ct-sas2r", "role": "leaf",
                       "mount": "wb-thinlink-mount", "manifest": "thin-links.js",
                       "showOnSasInput": True},
        "bugReport": {"enabled": False},
        "quality": {"i18nKeyParity": True, "responsive": True},
    }


def html_for(slug, meta):
    h = HTML
    pairs = {
        "__SLUG__": slug,
        "__TITLE_ZH__": meta["zh"], "__TITLE_EN__": meta["en"],
        "__HINT_ZH__": "跨技能薄连接兼容的过渡工作台",
        "__HERO_ZH__": meta["focus_zh"] + "工作台建设中",
        "__HERO_EN__": meta["focus_en"] + " workbench is under construction",
        "__BODY_ZH__": "本页按 ct-base §24 提供完整的薄连接兼容面：SAS 来源检测、入口提示与深链回 ct-sas2r 枢纽。完整领域视图落地后替换本页即可，契约与 URL 不变。",
        "__BODY_EN__": "This page implements the ct-base §24 thin-link compatibility surface: SAS-origin detection, entry hint and deep link back to the ct-sas2r hub. Replacing it with the full domain view keeps the contract and URL unchanged.",
        "__CONTRACT__": "ct-base/contracts/ct-sas2r.contract.json · " + meta["domain"],
        "__NOTE_ZH__": "责任边界：本技能只负责领域正确的 R 产物；等价层、核心数值分歧（11 类）、验证证据与 U8 分域编排由 ct-sas2r 枢纽承担。工作台不自动执行跨域编排（§16）。",
        "__NOTE_EN__": "Boundary: this skill owns domain-correct R output only; equivalence, five divergences, evidence and U8 orchestration belong to the ct-sas2r hub. The workbench never auto-runs cross-domain orchestration (§16).",
    }
    for k, v in pairs.items():
        h = h.replace(k, v)
    return h


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="只校验，不写文件")
    args = ap.parse_args()
    errors = []
    for slug, meta in TARGETS.items():
        wbd = os.path.join(SKILLS_ROOT, slug, "workbench")
        os.makedirs(wbd, exist_ok=True)
        files = {
            "workbench.html": html_for(slug, meta),
            "workbench.config.json": json.dumps(config_for(slug, meta), ensure_ascii=False, indent=2) + "\n",
            "server.py": SERVER.replace("__SLUG__", slug).replace("__PORT__", str(meta["port"])),
        }
        for name, content in files.items():
            p = os.path.join(wbd, name)
            if args.check:
                if not os.path.isfile(p) or open(p, encoding="utf-8").read() != content:
                    errors.append(slug + "/" + name + " 缺失或不一致")
                continue
            with open(p, "w", encoding="utf-8", newline="") as f:
                f.write(content)
        tp = os.path.join(wbd, "tokens.css")
        if not args.check:
            shutil.copyfile(TOKENS_SRC, tp)
        if not os.path.isfile(tp):
            errors.append(slug + "/tokens.css 缺失")
    if args.check:
        if errors:
            print("[transitional][FAIL] " + "; ".join(errors))
            sys.exit(1)
        print("[transitional][OK] 3 个过渡页面齐备")
        return
    print("[transitional] 已生成 3 个过渡工作台：" + ", ".join(TARGETS))
    if errors:
        print("[transitional][WARN] " + "; ".join(errors))


if __name__ == "__main__":
    main()

/* wb-deid-gate.js — B 档工作台「出域强制脱敏闸门」（ct-base 单一真源）
 * docs/18-desensitize.md §28.15（用户 2026-11-12 永久裁定）
 *
 * 永久裁定（不可协商、无 opt-out）：
 *   1. B 档技能包永不发布（不进 GitHub / SkillHub / ClawHub 发布包），只通过工作台应用界面交付；
 *   2. 原始客户文档/数据永不出域，B 档红线永不放开；
 *   3. B 档工作台必须搭载脱敏模块（出厂强制项，不是可选功能）；
 *   4. 所有携带上传文档内容的出域请求，一律先脱敏再放行；词表未就绪 / 脱敏器不可用
 *      → fail-closed 阻断，绝不静默透传原文。
 *
 * 职责边界：本组件只做「出域判定 + 出站拦截 + 就绪校验 + fail-closed 阻断」，
 * **不实现脱敏算法、不另建映射表**（§28.14 禁止同页并存两套映射表）。
 * 页面通过 init({terms, mask, isMasked, onBlock}) 注入自己的唯一脱敏实现
 * （WBDeid / WBDEID）；业务层已脱敏的 payload 用 markMasked(obj) 登记。
 *
 * 出域判定（浏览器侧实时判定，不假设部署形态）：
 *   - 同源且 hostname ∈ {127.0.0.1, localhost, ::1, 0.0.0.0, file://} → 本机，不算出域
 *     （保留 §28.14 映射链路在本机运行时的原始取值语义）；
 *   - 一切跨域 URL、非本机同源的在线工作台 /api/*、Coze / 私有镜像端点 → 出域，强制闸门。
 *   - URL 解析失败一律按出域处理（fail-closed）。
 *
 * 用法：<script src="./wb-deid-gate.js"></script> 后：
 *   WBDeidGate.init({
 *     compliance: <页面配置副本的 compliance 对象（§25 C13，禁止硬编码档位）>,
 *     terms:  function(){ return <项目词表文本>; },
 *     mask:   function(bodyObj){ ...返回脱敏后的 bodyObj，复用页面唯一映射表... },
 *     onBlock:function(reason, url){ ...UI 提示 + 引导配置词表... }
 *   });
 *   // 业务层已自行脱敏时：WBDeidGate.markMasked(payload);
 *
 * ⚠️ compliance 是「只读声明」，不是开关：任何缺失、漂移或试图降级的声明都由
 *    resolveCompliance() fail-closed 回落到 B/required，闸门照常安装、照常拦截。
 *
 * 逐字节复制到各技能 workbench/，随 publish 白名单进载荷；机检以 ct-base 源头 MD5 为准。
 * 零依赖、零联网、可被 Node 直接 require 做单测（IIFE 参数取 window 或 globalThis）。
 */
(function (global) {
  'use strict';

  var VERSION = '1.1.0';
  /* §25 C13：档位声明的唯一合法取值。页面须从 workbench.config.json /
     内嵌兜底副本读取并原样传入；这里再做一次 fail-closed 归一化，
     保证「配置漂移」或「有人试图把 tier 改小」都不能关掉闸门。 */
  var DEFAULT_COMPLIANCE = {
    tier: 'B', deidGate: 'required', skillPackagePublish: 'forbidden'
  };
  function resolveCompliance(c) {
    if (!c || typeof c !== 'object') return { compliance: DEFAULT_COMPLIANCE, violation: 'MISSING' };
    if (c.tier !== 'B') return { compliance: DEFAULT_COMPLIANCE, violation: 'TIER_NOT_B' };
    if (c.deidGate !== 'required') return { compliance: DEFAULT_COMPLIANCE, violation: 'GATE_NOT_REQUIRED' };
    if (c.skillPackagePublish !== 'forbidden') return { compliance: DEFAULT_COMPLIANCE, violation: 'PUBLISH_NOT_FORBIDDEN' };
    return {
      compliance: { tier: c.tier, deidGate: c.deidGate, skillPackagePublish: c.skillPackagePublish },
      violation: null
    };
  }
  var LOCAL_HOSTS = {
    '127.0.0.1': 1, 'localhost': 1, '::1': 1, '0:0:0:0:0:0:0:1': 1,
    '0.0.0.0': 1, '': 1
  };
  var WRITE_METHODS = { POST: 1, PUT: 1, PATCH: 1 };
  /* 判定「携带上传文档内容」的字段名（大小写不敏感、递归 4 层）。
     命中即触发闸门；未命中且非长文本的请求（health / config / 状态查询）不拦。 */
  var DATA_KEYS = [
    'csv', 'raw_csv', 'rawcsv', 'define_xml', 'definexml', 'files', 'datasets',
    'text', 'content', 'sae_log', 'audit_events', 'spec', 'payload', 'rows',
    'records', 'xml', 'document', 'documents', 'doc', 'table', 'data', 'xpt',
    'sas7bdat', 'issues', 'findings', 'params', 'body', 'crf', 'dataset',
    'input', 'excel', 'xlsx', 'report'
  ];

  var state = {
    tier: 'B',
    compliance: { tier: 'B', deidGate: 'required', skillPackagePublish: 'forbidden' },
    complianceViolation: null,   // 非 null = 页面配置声明非法，已 fail-closed 回落
    terms: null,        // function -> 词表文本（空 = 未就绪）
    isMasked: null,     // optional function(bodyObj) -> boolean
    mask: null,         // optional function(bodyObj) -> masked bodyObj（自定义对象级脱敏）
    maskText: null,     // optional function(text) -> masked text（自定义字符串级脱敏）
    onMapping: null,    // optional function({placeholder: 原词}) 合并进页面唯一映射表
    onBlock: null,      // function(reason, url)
    onPass: null,       // optional function(info)
    installed: false,
    stats: { inspected: 0, local: 0, nondoc: 0, outbound: 0, masked: 0, marked: 0, blocked: 0 }
  };
  var _fetch = null;
  var _weak = (typeof WeakSet !== 'undefined') ? new WeakSet() : null;
  var _list = [];

  function _host(h) { return String(h == null ? '' : h).toLowerCase().replace(/^\[/, '').replace(/\]$/, ''); }
  function _loc() { return global.location || { href: '', origin: 'null', hostname: '' }; }

  /* 本机判定：同源 + 本机 hostname。file:// 下 origin 为 'null'、hostname 为空 → 本机。 */
  function isLocal(url, base) {
    try {
      var u = new URL(url, base || _loc().href || undefined);
      if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
      if (u.origin !== _loc().origin) return false;
      return !!LOCAL_HOSTS[_host(u.hostname)];
    } catch (e) { return false; }   /* 解析失败 → 出域（fail-closed） */
  }
  function isOutbound(url, base) { return !isLocal(url, base); }

  function _hasDocKeys(v, depth) {
    if (!v || typeof v !== 'object' || depth > 4) return false;
    for (var k in v) {
      if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
      if (DATA_KEYS.indexOf(String(k).toLowerCase()) >= 0) return true;
      if (v[k] && typeof v[k] === 'object' && _hasDocKeys(v[k], depth + 1)) return true;
    }
    return false;
  }

  /* body 是否携带上传文档内容。读不懂的类型（stream / Request.body）保守视为携带。 */
  function carriesDocument(body) {
    if (body == null) return false;
    if (typeof FormData !== 'undefined' && typeof body.entries === 'function' &&
        Object.prototype.toString.call(body) === '[object FormData]') return true;
    if (typeof Blob !== 'undefined' && body instanceof Blob) return true;
    if (typeof body === 'string') {
      var s = body.trim();
      if (!s) return false;
      if (s.charAt(0) === '{' || s.charAt(0) === '[') {
        try { return _hasDocKeys(JSON.parse(s), 0); } catch (e) { return /\r?\n/.test(s); }
      }
      return /\r?\n/.test(s) || s.length > 2048;   /* 裸 CSV / 长文本 */
    }
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      return body.toString().length > 0;
    }
    if (typeof body === 'object') return _hasDocKeys(body, 0) || typeof body.getReader === 'function';
    return true;
  }

  function markMasked(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (_weak) { try { _weak.add(obj); return; } catch (e) { /* fallthrough */ } }
    if (_list.indexOf(obj) < 0) _list.push(obj);
  }
  function _isMarked(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (_weak) { try { if (_weak.has(obj)) return true; } catch (e) { /* fallthrough */ } }
    return _list.indexOf(obj) >= 0 || (typeof state.isMasked === 'function' && !!state.isMasked(obj));
  }

  function _termCount() {
    var t = '';
    try { t = (typeof state.terms === 'function') ? state.terms() : (state.terms || ''); } catch (e) { return 0; }
    return String(t || '').split(/\r?\n/).filter(function (l) { return l.trim(); }).length;
  }

  /* 词表解析与页面 WBDEID / WBDeid 同口径：`词` 或 `分类:词`。 */
  var CAT_ZH = {
    '试验药物': 'DRUG', '药物': 'DRUG',
    '公司/申办方': 'SPONSOR', '公司': 'SPONSOR', '申办方': 'SPONSOR',
    '机构/医院': 'SITE', '机构': 'SITE', '医院': 'SITE',
    '方案/项目': 'STUDY', '方案': 'STUDY', '研究者': 'PERSON'
  };
  function parseTerms(text) {
    /* 分隔符容错：中英文冒号 `:` `：` 与中英文逗号 `,` `，` 均可（2026-11-16 裁定）。 */
    return String(text || '').split(/\r?\n/).map(function (line) {
      var l = line.trim();
      if (!l) return null;
      var m = l.match(/^(.+?)[:：,，](.+)$/);
      if (m) {
        var cat = m[1].trim(), t = m[2].trim();
        return { t: t, code: CAT_ZH[cat] || cat.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'SENS' };
      }
      return { t: l, code: 'SENS' };
    }).filter(function (x) { return x && x.t; })
      .sort(function (a, b) { return b.t.length - a.t.length; });   /* 长词优先 */
  }

  function _ph(code, mapping, t) {
    var rev = {};
    Object.keys(mapping).forEach(function (p) { rev[mapping[p]] = p; });
    if (rev[t]) return rev[t];
    var n = 1;
    while (mapping['<' + code + '_' + (n < 10 ? '0' : '') + n + '>']) n++;
    var ph = '<' + code + '_' + (n < 10 ? '0' : '') + n + '>';
    mapping[ph] = t;
    return ph;
  }
  function _replaceText(s, terms, mapping) {
    var out = String(s == null ? '' : s);
    for (var i = 0; i < terms.length; i++) {
      var t = terms[i].t;
      if (t && out.indexOf(t) >= 0) out = out.split(t).join(_ph(terms[i].code, mapping, t));
    }
    return out;
  }
  /* 递归屏蔽 body 中的所有字符串值；不解析 CSV、不改结构（结构保持型）。
     gate 自身不保管映射表：本轮生成的 {占位符: 原词} 交给页面 onMapping 合并进
     其唯一 MAPPING，避免 §28.14 禁止的「同页两套映射表」。 */
  function _maskDeep(v, terms, mapping, depth, custom) {
    if (typeof v === 'string') return custom ? custom(v) : _replaceText(v, terms, mapping);
    if (Array.isArray(v)) {
      if (depth > 6) return v;
      return v.map(function (x) { return _maskDeep(x, terms, mapping, depth + 1, custom); });
    }
    if (v && typeof v === 'object' && depth <= 6) {
      var o = {};
      Object.keys(v).forEach(function (k) { o[k] = _maskDeep(v[k], terms, mapping, depth + 1, custom); });
      return o;
    }
    return v;
  }

  /* 闸门核心：返回 {ok, body, applied, mapping, reason}。
     词表为空 / 脱敏失败 / 无法安全重写的 body 一律阻断。 */
  function guard(url, body, opts) {
    opts = opts || {};
    var termsText = '';
    try { termsText = (typeof state.terms === 'function') ? state.terms() : (state.terms || ''); } catch (e) { return { ok: false, reason: 'TERMS_ERROR' }; }
    var terms = parseTerms(termsText);
    if (!terms.length) return { ok: false, reason: 'NO_TERMS' };
    if (_isMarked(body) && !opts.forceMask) return { ok: true, body: body, applied: false, mapping: {} };

    var masked, mapping = {};
    try {
      if (typeof state.mask === 'function') {
        masked = state.mask(body);
      } else {
        masked = _maskDeep(body, terms, mapping, 0, typeof state.maskText === 'function' ? state.maskText : null);
      }
    } catch (e) { return { ok: false, reason: 'MASK_ERROR' }; }
    if (!masked) return { ok: false, reason: 'MASK_RETURNED_NULL' };
    return { ok: true, body: masked, applied: true, mapping: mapping };
  }

  function BlockedError(reason, url) {
    var e = new Error('[B-DEID-GATE] outbound request blocked: ' + reason + ' ' + url);
    e.name = 'WBDeidBlockedError';
    e.reason = reason;
    e.url = url;
    return e;
  }

  function _block(reason, url) {
    if (typeof state.onBlock === 'function') {
      try { state.onBlock(reason, url); } catch (e) { /* UI 异常不得影响阻断 */ }
    }
    try {
      if (typeof CustomEvent !== 'undefined' && global.dispatchEvent) {
        global.dispatchEvent(new CustomEvent('wbdeidgate:blocked', { detail: { reason: reason, url: url } }));
      }
    } catch (e) { /* no-op */ }
  }

  function _headerSet(headers, name) {
    if (!headers) return false;
    try {
      if (typeof headers.has === 'function') return headers.has(name);
      var keys = Object.keys(headers);
      for (var i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === name.toLowerCase()) return true;
    } catch (e) { /* no-op */ }
    return false;
  }
  function _withJsonHeader(headers) {
    var h = {};
    try {
      if (headers && typeof headers.forEach === 'function') headers.forEach(function (v, k) { h[k] = v; });
      else if (headers) Object.keys(headers).forEach(function (k) { h[k] = headers[k]; });
    } catch (e) { /* no-op */ }
    h['Content-Type'] = 'application/json';
    return h;
  }
  /* 把 mask 结果写回 wire：字符串原样、对象 JSON.stringify；不支持的类型返回 null → 阻断。
     注意：mask 允许「原地修改传入对象并返回同一对象」，此时必须重新序列化，
     绝不能复用调用方传入的原始 body 字符串（否则脱敏结果丢失、原文出域）。 */
  function _toWire(masked) {
    if (typeof masked === 'string') return masked;
    if (masked && typeof masked === 'object') {
      if (typeof FormData !== 'undefined' && masked instanceof FormData) return null;
      try { return JSON.stringify(masked); } catch (e) { return null; }
    }
    return null;
  }

  function install() {
    if (state.installed) return api;
    if (typeof global.fetch !== 'function') return api;   /* 无 fetch：页面自行调 guard */
    _fetch = global.fetch;
    global.fetch = function (input, init) {
      var s = state.stats;
      var isReq = false;
      try { isReq = (typeof Request !== 'undefined' && input instanceof Request); } catch (e) { /* no-op */ }
      var url = isReq ? input.url : String(input);
      var opts = init || {};
      var method = String(opts.method || (isReq && input.method) || (opts.body != null ? 'POST' : 'GET')).toUpperCase();
      if (!WRITE_METHODS[method]) return _fetch.apply(global, arguments);
      if (!isOutbound(url)) { s.local++; return _fetch.apply(global, arguments); }

      var body = (opts.body !== undefined && opts.body !== null) ? opts.body : (isReq ? input.body : undefined);
      if (!carriesDocument(body)) { s.nondoc++; return _fetch.apply(global, arguments); }
      s.inspected++;
      s.outbound++;

      /* Request 对象 / 流式 body 无法安全重写 → fail-closed 阻断。 */
      if (isReq && !init) { s.blocked++; _block('UNSUPPORTED_BODY', url); return Promise.reject(BlockedError('UNSUPPORTED_BODY', url)); }
      if (body && typeof body !== 'string' && typeof body !== 'object') {
        s.blocked++; _block('UNSUPPORTED_BODY', url); return Promise.reject(BlockedError('UNSUPPORTED_BODY', url));
      }
      var bodyObj = body;
      if (typeof body === 'string') {
        try { bodyObj = JSON.parse(body); } catch (e) { bodyObj = body; }
      }
      var v = guard(url, bodyObj, {});
      if (!v.ok) { s.blocked++; _block(v.reason, url); return Promise.reject(BlockedError(v.reason, url)); }
      if (v.applied) s.masked++; else s.marked++;
      /* 把本轮占位符映射合并进页面唯一 MAPPING（gate 自身不留映射表）。 */
      if (v.applied && v.mapping && Object.keys(v.mapping).length && typeof state.onMapping === 'function') {
        try { state.onMapping(v.mapping); } catch (e) { /* 页面映射异常不得放行未脱敏数据 */ }
      }

      var wire = _toWire(v.body);
      if (wire === null) {
        s.blocked++; _block('UNSUPPORTED_BODY', url); return Promise.reject(BlockedError('UNSUPPORTED_BODY', url));
      }
      var newOpts = {};
      for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) newOpts[k] = opts[k];
      newOpts.body = wire;
      /* 仅对 JSON 形态的 wire 补 Content-Type；裸 CSV / 文本保留调用方原有头。 */
      if (/^[{[]/.test(String(wire).trim()) && !_headerSet(newOpts.headers, 'Content-Type')) {
        newOpts.headers = _withJsonHeader(newOpts.headers);
      }
      if (typeof state.onPass === 'function') {
        try { state.onPass({ url: url, applied: v.applied, reason: null }); } catch (e) { /* no-op */ }
      }
      return _fetch.call(global, url, newOpts);
    };
    state.installed = true;
    return api;
  }

  function uninstall() {
    if (state.installed && _fetch) global.fetch = _fetch;
    state.installed = false;
  }

  function init(opts) {
    opts = opts || {};
    if (opts.tier) state.tier = opts.tier;   /* 兼容旧调用；被下面的 compliance 归一化覆盖 */
    /* §25 C13：档位来自页面配置副本，且只读声明不得成为 opt-out 通道。
       非法/缺失 → 回落 B/required + 记录 violation + 告警；闸门行为始终不变。 */
    if ('compliance' in opts) {
      var r = resolveCompliance(opts.compliance);
      state.compliance = r.compliance;
      state.complianceViolation = r.violation;
      state.tier = r.compliance.tier;
      if (r.violation && typeof console !== 'undefined' && console.warn) {
        try { console.warn('[B-DEID-GATE] invalid compliance config, fail-closed to B/required:', r.violation); }
        catch (e) { /* no-op */ }
      }
    }
    /* 显式传 null 表示清空该回调（重复 init 可重新配置，测试亦依赖此语义）。 */
    if ('terms' in opts) state.terms = (typeof opts.terms === 'function' || typeof opts.terms === 'string') ? opts.terms : null;
    if ('mask' in opts) state.mask = (typeof opts.mask === 'function') ? opts.mask : null;
    if ('maskText' in opts) state.maskText = (typeof opts.maskText === 'function') ? opts.maskText : null;
    if ('onMapping' in opts) state.onMapping = (typeof opts.onMapping === 'function') ? opts.onMapping : null;
    if ('isMasked' in opts) state.isMasked = (typeof opts.isMasked === 'function') ? opts.isMasked : null;
    if ('onBlock' in opts) state.onBlock = (typeof opts.onBlock === 'function') ? opts.onBlock : null;
    if ('onPass' in opts) state.onPass = (typeof opts.onPass === 'function') ? opts.onPass : null;
    if (opts.install !== false) install();
    return api;
  }

  var api = {
    version: VERSION,
    DEFAULT_COMPLIANCE: DEFAULT_COMPLIANCE,
    resolveCompliance: resolveCompliance,
    init: init,
    install: install,
    uninstall: uninstall,
    isLocal: isLocal,
    isOutbound: isOutbound,
    carriesDocument: carriesDocument,
    guard: guard,
    markMasked: markMasked,
    stats: state.stats,
    state: state,
    BlockedError: BlockedError,
    DATA_KEYS: DATA_KEYS
  };
  global.WBDeidGate = api;
})(typeof window !== 'undefined' ? window : globalThis);

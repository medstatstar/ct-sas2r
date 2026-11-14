/* wb-thinlink.js — 跨技能薄连接入口（ct-base 共享组件，workbench_ui.md §24）
 *
 * 职责边界（不可外溢）：
 *   leaf 工作台只做「检测 SAS 来源 → 显示入口提示 → 深链回枢纽」；
 *   等价判定、五大分歧、Tier 判定、验证证据、U8 编排一律不在本组件实现。
 * hub 工作台加载本组件仅为读取 manifest 与深链参数，不显示提示条。
 *
 * 数据契约：window.WB_THINLINK_DATA（由 build_thin_links.py 生成的 thin-links.js 注入）
 *   {version, hub:{slug,workbench,local}, domains:[{domain,skill_slug,workbench,local,
 *     sas_inputs,r_artifacts,plan_action,evidence_key,human_contract}]}
 *
 * 用法：<link rel="stylesheet" href="wb-thinlink.css">
 *       <div id="wb-thinlink-mount"></div>
 *       <script src="thin-links.js"></script><script src="wb-thinlink.js"></script>
 * 显式调用：WBThinLink.show({src:'adsl.sas7bdat', domain:'SDTM'})
 */
(function () {
  'use strict';

  var TEXT = {
    zh: {
      title: '检测到 SAS 来源输入',
      body: '等价层、分歧对齐与验证证据由 ct-sas2r 枢纽负责；本工作台只产出领域正确的 R 结果。',
      cta: '在 ct-sas2r 工作台核验',
      close: '关闭提示',
      unset: 'SAS 来源',
      fromPrefix: '来自 '
    },
    en: {
      title: 'SAS-origin input detected',
      body: 'Equivalence, divergence alignment and evidence belong to the ct-sas2r hub; this workbench only produces domain-correct R output.',
      cta: 'Verify in ct-sas2r workbench',
      close: 'Dismiss',
      unset: 'SAS source',
      fromPrefix: 'from '
    }
  };

  var SAS_NAME_RE = /(\.sas7bdat$|\.xpt$|\.sas$|\.fmt$|cntout|define[\s_-]?xml|dataset[\s_-]?json|proc[\s_-]?(report|tabulate|sgplot|mixed|phreg|glm|logistic|lifetest|format|means|sort|transpose|compare|fcmp)|%?macro)/i;
  var DISMISS_KEY = 'wb-thinlink-dismissed';
  var state = { src: '', domain: '', visible: false };

  function lang() {
    var l = window.WB_LANG || document.documentElement.lang || navigator.language || 'zh';
    return /^zh/i.test(l) ? 'zh' : 'en';
  }
  function t(k) { return TEXT[lang()][k]; }
  function data() { return window.WB_THINLINK_DATA || { domains: [], hub: {} }; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isLocal() {
    var h = location.hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '';
  }
  function hubUrl() {
    var hub = data().hub || {};
    return (isLocal() && hub.local) ? hub.local : (hub.workbench || '#');
  }
  function domainByName(name) {
    var ds = data().domains || [];
    for (var i = 0; i < ds.length; i++) {
      if (ds[i].domain === name || ds[i].skill_slug === name) return ds[i];
    }
    return null;
  }
  function deepLink() {
    var u = hubUrl();
    if (!u || u === '#') return '#';
    var q = ['wb_view=links'];
    if (state.domain) q.push('wb_domain=' + encodeURIComponent(state.domain));
    if (state.src) q.push('wb_src=' + encodeURIComponent(state.src));
    q.push('wb_from=' + encodeURIComponent((data().hub || {}).viewerSlug || document.documentElement.getAttribute('data-skill') || ''));
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + q.join('&');
  }
  function mountEl() {
    var el = document.getElementById('wb-thinlink-mount') ||
             document.querySelector('[data-wb-thinlink-mount]');
    if (!el) {
      el = document.createElement('div');
      el.id = 'wb-thinlink-mount';
      var main = document.querySelector('main, .wb-main, .wb-content, #app') || document.body;
      main.insertBefore(el, main.firstChild);
    }
    return el;
  }

  function render() {
    var cfg = window.WB_THINLINK_CONFIG || {};
    var role = cfg.role || (window.WB_THINLINK_DATA && window.WB_THINLINK_DATA.role) || 'leaf';
    var bar = document.getElementById('wb-thinlink-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'wb-thinlink-bar';
      bar.className = 'wb-thinlink';
      bar.setAttribute('role', 'status');
      mountEl().appendChild(bar);
    }
    if (role === 'hub' || !state.visible) {
      bar.classList.remove('is-visible');
      return;
    }
    var link = deepLink();
    bar.innerHTML =
      '<div class="wb-thinlink-text"><strong>' + esc(t('title')) + '</strong> · ' + esc(t('body')) +
      ' <span class="wb-thinlink-src">' + esc(state.src || t('unset')) + '</span></div>' +
      '<a class="wb-thinlink-cta" href="' + esc(link) + '">' + esc(t('cta')) + '</a>' +
      '<button type="button" class="wb-thinlink-close" aria-label="' + esc(t('close')) + '">×</button>';
    bar.classList.add('is-visible');
    try {
      var close = bar.querySelector('.wb-thinlink-close');
      if (close) close.addEventListener('click', function () { WBThinLink.hide(true); });
    } catch (e) { /* noop */ }
  }

  function detect(names) {
    for (var i = 0; i < names.length; i++) {
      if (SAS_NAME_RE.test(names[i] || '')) return names[i];
    }
    return '';
  }

  var WBThinLink = {
    show: function (opts) {
      opts = opts || {};
      if (window.WB_THINLINK_CONFIG && window.WB_THINLINK_CONFIG.role === 'hub') return;
      try { if (sessionStorage.getItem(DISMISS_KEY) === '1') return; } catch (e) { /* noop */ }
      state.src = opts.src || state.src || t('unset');
      state.domain = opts.domain || state.domain || (window.WB_THINLINK_CONFIG || {}).domain || '';
      state.visible = true;
      render();
    },
    hide: function (persist) {
      state.visible = false;
      if (persist) { try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch (e) { /* noop */ } }
      render();
    },
    reset: function () { try { sessionStorage.removeItem(DISMISS_KEY); } catch (e) { /* noop */ } },
    manifest: data,
    deepLink: deepLink,
    domainByName: domainByName,
    hubUrl: hubUrl,
    render: render
  };
  window.WBThinLink = WBThinLink;

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  onReady(function () {
    render();
    /* 入站深链（闭环 hub→leaf）：若从 ct-sas2r 枢纽带 wb_from/wb_domain 打开本工作台，
       立即显示预填上下文的提示条，无需用户先上传文件。 */
    try {
      var q = new URLSearchParams(location.search);
      var from = q.get('wb_from'), dom = q.get('wb_domain'), src = q.get('wb_src');
      if (from || dom) {
        WBThinLink.show({ domain: dom || '', src: src || (t('fromPrefix') + (from || t('unset'))), from: from || '' });
      }
    } catch (e) { /* noop */ }
    /* 文件选择检测：事件委托，零侵入叶子工作台既有逻辑 */
    document.addEventListener('change', function (ev) {
      var el = ev.target;
      if (!el || el.tagName !== 'INPUT' || el.type !== 'file') return;
      var names = [];
      if (el.files && el.files.length) {
        for (var i = 0; i < el.files.length; i++) names.push(el.files[i].name);
      } else if (el.value) {
        names.push(el.value.split(/[\\/]/).pop());
      }
      var hit = detect(names);
      if (hit) WBThinLink.show({ src: hit });
    }, true);
    /* 文本域粘贴 SAS 代码的轻量检测（仅 PROC / %macro 显式形态） */
    document.addEventListener('input', function (ev) {
      var el = ev.target;
      if (!el || el.tagName !== 'TEXTAREA') return;
      var v = String(el.value || '');
      if (/(\bPROC\s+[A-Z]+|%macro\b)/i.test(v)) WBThinLink.show({ src: t('unset') });
    }, true);
    document.addEventListener('wb:langchange', render);
    window.addEventListener('wbthinlink:langchange', render);
  });
})();

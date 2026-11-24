/* wb-deid-status.js — B 档脱敏只读状态条 / 概览卡共享组件（ct-base 单一真源，2026-11-21 上移）
 *
 * 来源：原 ct-sdtm（overview「00」卡 + #wb-deid-bar）、ct-adam（validate 视图状态条）
 * 各自手写 DOM，统一上移。各页只传 skill / 词条数 / 语言，不再保留重复实现。
 *
 * 用法：<script src="./wb-deid-i18n.js"></script><script src="./wb-deid-status.js"></script>
 *   WBDeidStatus.card({n: 12, lang: 'zh'})  -> 概览卡 HTML
 *   WBDeidStatus.bar({n: 12, lang: 'zh'})   -> 只读状态条 HTML
 *   WBDeidStatus.gate({on: true, lang: 'zh'}) -> 闸门状态 HTML
 */
(function () {
  'use strict';

  function dict(lang) {
    return (window.WBDeidI18N && (lang === 'en' ? window.WBDeidI18N.en : window.WBDeidI18N.zh)) || {};
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function fmt(tpl, args) { return String(tpl || '').replace(/\{(\w+)\}/g, function (m, k) { return args[k] != null ? String(args[k]) : m; }); }

  function card(o) {
    var T = dict(o && o.lang), n = (o && o.n) || 0;
    return '<div class="wb-panel" id="wb-deid-card">'
      + '<header class="wb-panel-hd"><h3>' + esc(T.deidCapTitle || '') + '</h3></header>'
      + '<div class="wb-panel-bd"><p class="wb-deid-sub">' + esc(T.deidCapDesc || '') + '</p>'
      + '<p class="wb-deid-sub">' + esc(fmt(T.deidBarOn || '', { n: n })) + '</p>'
      + '</div></div>';
  }

  function bar(o) {
    var T = dict(o && o.lang), n = (o && o.n) || 0;
    var on = n > 0;
    return '<div class="wb-deid-bar" id="wb-deid-bar" role="status">'
      + esc(on ? fmt(T.deidBarOn || '', { n: n }) : (T.deidBarOff || ''))
      + '</div>';
  }

  function gate(o) {
    var T = dict(o && o.lang), on = !!(o && o.on);
    return '<div class="wb-deid-gate-status" id="wb-deid-gate-status" role="status">'
      + esc(on ? (T.deidGateOn || '') : (T.deidGateOff || ''))
      + '</div><p class="wb-deid-sub">' + esc(T.deidScopeNote || '') + '</p>';
  }

  /* 只读状态条完整文案（家族基准：ct-sdtm wbDeidHint 口径）——词表数 + 适用范围 + 闸门状态四段。
     传入 lang 与 n；叶子只负责取词表数并写入元素，文案统一由本组件给出。 */
  function hintText(o) {
    var T = dict(o && o.lang), n = (o && o.n) || 0;
    return (n ? fmt(T.deidBarOn || '', { n: n }) : (T.deidBarOff || ''))
      + ' ' + (T.deidScopeNote || '')
      + ' ' + (n ? (T.deidGateOn || '') : (T.deidGateOff || ''));
  }
  function renderInto(el, o) {
    if (!el) return;
    el.textContent = hintText(o);
  }

  window.WBDeidStatus = { card: card, bar: bar, gate: gate, hintText: hintText, renderInto: renderInto };
})();

/*
 * wb-system-options.js — ct-base 系统配置中心 · 通用全局开关渲染器（§29.14）
 * ============================================================================
 * 单一真源：ct-base/workbench/wb-system-options.js，由 publish_inject 注入各技能 workbench/。
 * 解决 §29.13 只覆盖「大模型配置」一项的问题：把「系统选项」页扩展为可声明的
 * 系统配置中心（LLM 卡 + 通用全局开关），各技能只改 config.systemOptions，不再各写一套。
 *
 * 用法（叶子 workbench.html）：
 *   <script src="./wb-system-options.js"></script>
 *   在 #view-settings 内放挂载点：<div id="wb-sys-opts-mount"></div>
 *   初始化（wbInit 内）：
 *     if(window.WBSystemOptions) WBSystemOptions.mount({mount:"wb-sys-opts-mount", skill:"ct-sas2r", cfg:WB_CFG});
 *   语言切换重建（wbOnLangChange 内）：
 *     if(window.WBSystemOptions) WBSystemOptions.rerender();
 *
 * config.systemOptions（workbench.config.json）结构：
 *   { "sections": [ { "id":"general", "title":{zh,en}, "fields":[ <field>, ... ] } ] }
 *   field 类型：
 *     - toggle : { key, type:"toggle", label:{zh,en}, default:false, hint?:{zh,en} }
 *     - select : { key, type:"select", label:{zh,en}, options:[{value,label:{zh,en}}], default }
 *     - radio  : 同 select，渲染为单选组
 *     - text   : { key, type:"text", label:{zh,en}, placeholder?:{zh,en}, default:"" }
 *   LLM 卡（type:"llm"）由叶子自带实现承载，本组件只渲染通用开关（§29.14 分工）。
 *
 * 持久化：localStorage 键 wb.<skill>.systemOptions（JSON）；与 §29.13.1 命名空间一致。
 * 不写任何密钥/PII；仅本机持久化。
 */
(function (global) {
  "use strict";

  var STORE_PREFIX = "wb.";          // §29.13.1 统一命名空间
  var STORE_SUFFIX = ".systemOptions";

  function pick(v, lang) {
    // 取 {zh,en} 字典中当前语言；非字典原样返回
    if (v && typeof v === "object" && ("zh" in v || "en" in v)) {
      return v[lang] != null ? v[lang] : (v.zh != null ? v.zh : v.en);
    }
    return v == null ? "" : v;
  }
  function curLang() { return (global.WB_LANG === "en") ? "en" : "zh"; }

  function storeKey(skill) { return STORE_PREFIX + skill + STORE_SUFFIX; }

  function loadAll(skill) {
    try {
      var s = global.localStorage.getItem(storeKey(skill));
      if (s) return JSON.parse(s) || {};
    } catch (e) {}
    return {};
  }
  function saveAll(skill, obj) {
    try { global.localStorage.setItem(storeKey(skill), JSON.stringify(obj)); } catch (e) {}
  }

  function get(skill, key, fallback) {
    var all = loadAll(skill);
    return (key in all) ? all[key] : fallback;
  }

  var _state = { skill: "", cfg: null, mount: "", onChange: null };

  function render() {
    var mountEl = typeof _state.mount === "string"
      ? global.document.getElementById(_state.mount) : _state.mount;
    if (!mountEl || !_state.cfg) return;
    var so = (_state.cfg.systemOptions || {});
    var sections = so.sections || [];
    var lang = curLang();
    var all = loadAll(_state.skill);
    var html = "";

    sections.forEach(function (sec) {
      html += '<div class="wb-card wb-sys-opts-card"><div class="wb-form">';
      html += '<h3>' + esc(pick(sec.title, lang)) + '</h3>';
      (sec.fields || []).forEach(function (f) {
        var val = (f.key in all) ? all[f.key] : (f.default != null ? f.default : "");
        html += renderField(f, val, lang);
      });
      html += '</div></div>';
    });
    mountEl.innerHTML = html;

    // 绑定事件
    sections.forEach(function (sec) {
      (sec.fields || []).forEach(function (f) {
        var id = "wbso-" + sec.id + "-" + f.key;
        var el = global.document.getElementById(id);
        if (!el) return;
        var handler = function () {
          var v = (f.type === "toggle") ? el.checked : el.value;
          var all2 = loadAll(_state.skill);
          all2[f.key] = v;
          saveAll(_state.skill, all2);
          if (typeof _state.onChange === "function") _state.onChange(f.key, v);
        };
        if (f.type === "toggle") el.addEventListener("change", handler);
        else el.addEventListener("change", handler);
      });
    });
  }

  function renderField(f, val, lang) {
    var id = "wbso-" + (f._sec || "") + "-" + f.key; // _sec 由 render 注入
    var label = '<label for="' + id + '">' + esc(pick(f.label, lang)) + '</label>';
    var hint = f.hint ? '<p class="muted">' + esc(pick(f.hint, lang)) + '</p>' : '';
    var ctrl = "";
    if (f.type === "toggle") {
      ctrl = '<label class="wb-check"><input type="checkbox" id="' + id + '"'
        + (val ? " checked" : "") + ' /> <span>' + esc(pick(f.label, lang)) + '</span></label>';
      return '<div class="wb-row wb-row-opts">' + ctrl + hint + '</div>';
    }
    if (f.type === "select" || f.type === "radio") {
      var opts = (f.options || []).map(function (o) {
        var sel = (o.value === val) ? " selected" : "";
        return '<option value="' + esc(o.value) + '"' + sel + '>' + esc(pick(o.label, lang)) + '</option>';
      }).join("");
      ctrl = '<select class="wb-input" id="' + id + '">' + opts + '</select>';
      return '<div class="wb-row"><div style="flex:1">' + label + ctrl + '</div></div>' + hint;
    }
    // text
    var ph = f.placeholder ? ' placeholder="' + esc(pick(f.placeholder, lang)) + '"' : "";
    ctrl = '<input class="wb-input" id="' + id + '" type="text" value="' + esc(val) + '"' + ph + ' autocomplete="off" />';
    return '<div class="wb-row"><div style="flex:1">' + label + ctrl + '</div></div>' + hint;
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  var API = {
    /** 挂载并渲染系统配置中心。opts: {mount, skill, cfg, onChange?} */
    mount: function (opts) {
      _state.mount = opts.mount;
      _state.skill = opts.skill;
      _state.cfg = opts.cfg;
      _state.onChange = opts.onChange || null;
      // 给字段补 _sec 以便生成稳定 id
      var so = (_state.cfg.systemOptions || {});
      (so.sections || []).forEach(function (sec) {
        (sec.fields || []).forEach(function (f) { f._sec = sec.id; });
      });
      render();
    },
    rerender: function () { render(); },
    get: function (skill, key, fallback) { return get(skill, key, fallback); },
    set: function (skill, key, value) {
      var all = loadAll(skill); all[key] = value; saveAll(skill, all);
    },
    /** 渲染用的小工具，叶子可在自定义卡里复用 */
    pick: pick
  };

  global.WBSystemOptions = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : this);

/*! wb-settings-page.js · B 档工作台「系统选项」完整子页面（单一真源 · ct-base）
 * §27.13 统一规范（2026-11-14 裁定）：所有 tier=B 工作台把「系统选项」作为
 * ct-base 统一子页面实现——视图 id=settings，外壳走 §27.12 通用骨架
 * （.wb-page / .wb-page-hero / .wb-panel），内容层走 §27.13 的 .wb-set-*。
 * 叶子只留挂载点 <div id="wb-settings-page"></div>，禁止页面级拷贝 HTML/CSS/JS。
 *
 * 接口：
 *   WBSettingsPage.init({mount, skill, onStatus, onChange})
 *       mount   挂载点选择器或元素（默认 '#wb-settings-page'）
 *       skill   技能 id（如 'ct-sas2r'），用于 localStorage 键 wb.<skill>.llmConfig
 *       onStatus(hasConfig, cfg)  配置状态变化回调（叶子刷新控制台开关旁的状态）
 *       onChange(key, value)      留给叶子的扩展钩子（可选）
 *   WBSettingsPage.render()      -> HTML 字符串
 *   WBSettingsPage.bind()        -> 绑定表单/按钮事件（init 内部调用）
 *   WBSettingsPage.rerender()    -> 语言切换后重建文案（保留未保存的输入）
 *   WBSettingsPage.loadConfig()  -> 读用户模型配置（无则 null）
 *   WBSettingsPage.sysOptsMount()-> '#wb-sys-opts-mount' 元素（叶子挂通用开关用）
 *
 * 全局兼容（§29.13.1 函数契约，叶子控制台/代理路由继续可用）：
 *   window.loadLlmConfig / wbSaveLlmConfig / wbClearLlmConfig / wbTestLlm /
 *   wbSendLlmChat / wbLoadLlmConfigIntoForm / wbRefreshLlmPreferStatus
 *
 * 语言：读 window.WB_LANG（各页已同步），默认 zh；叶子 wbOnLangChange 调 rerender()。
 * 安全：密钥仅存本机 localStorage，随请求 body 注入；组件不回显、不写日志。 */
window.WBSettingsPage = (function () {
  'use strict';

  /* ---- 双语文案（§27.13 定稿口径；改动须同步 ct-base/references/workbench_ui.md §27.13） ---- */
  var I18N = {
    zh: {
      setTitle: '系统选项',
      setDesc: '未配置则使用系统默认大模型（共享每日免费额度，且功能有限制）。您提供的配置和密钥仅存于本机浏览器，不会外发至服务器端，因此没有泄密风险。',
      setPolicyTitle: '模型与额度说明',
      setPolicyDefaultTag: '默认共享模型', setPolicyDefaultName: '默认共享大模型',
      setPolicyDefault1: '共享所有用户每日免费额度', setPolicyDefault2: '功能有限制（仅基础结构化能力）',
      setPolicyCustomTag: '你的自定义模型', setPolicyCustomName: '你配置的私有大模型',
      setPolicyCustom1: '无任何用量限制', setPolicyCustom2: '开放更多支持大模型调用的功能',
      setPolicyFoot: '未配置自定义模型时，系统自动使用默认共享模型；一旦填写并启用，所有大模型调用将直连你的私有端点。',
      setCardTitle: '用户自定义大模型', setLock: '密钥本地存储',
      setCardSub: '凭证仅保存在本机浏览器（localStorage），绝不上传服务端，可随时清空。',
      setBaseUrl: 'API Base URL', setApiKey: 'API Key', setModel: '模型 (Model)',
      setTemp: '温度 (Temperature)', setSysPrompt: '系统提示词（可选）',
      setSave: '保存配置', setTest: '测试连接', setReset: '清空配置',
      setEngineNote: '提示：结构化方案生成默认走本地引擎；勾选「优先用我的大模型」后，方案生成将直连你的大模型（Coze 作回退）。',
      setChatTitle: '向模型提问（验证 / 试用）',
      setChatHint: '直接调用你配置的大模型（未配置会先提示）；响应原样返回。',
      setChatPh: '输入问题…', setSend: '发送',
      setSaved: '已保存到本机浏览器', setCleared: '已清空配置',
      setTesting: '测试中…', setTestOk: '连接成功：模型已返回响应', setTestFail: '连接失败：',
      setNoConfig: '尚未配置用户模型，后台将使用默认大模型（Coze 共用端点）',
      setUsingUser: '已启用你的模型：{model}',
      setChatEmpty: '请先输入问题', setChatYou: '你', setChatBot: '模型', setChatErr: '请求失败：',
      setReqRequired: 'base_url / api_key / model 必填'
    },
    en: {
      setTitle: 'System Options',
      setDesc: 'If not configured, the system default LLM is used (shared daily free quota, with limited features). Your configuration and key are stored only in this browser and never sent to the server, so there is no leak risk.',
      setPolicyTitle: 'Model & quota notes',
      setPolicyDefaultTag: 'Default shared model', setPolicyDefaultName: 'Default shared LLM',
      setPolicyDefault1: 'Shares a daily free quota across all users', setPolicyDefault2: 'Feature-limited (basic structured capabilities only)',
      setPolicyCustomTag: 'Your custom model', setPolicyCustomName: 'Your own private LLM',
      setPolicyCustom1: 'No usage limits at all', setPolicyCustom2: 'Unlocks more LLM-powered features',
      setPolicyFoot: 'Without a custom model, the system default shared model is used automatically; once you fill in and enable your own, all LLM calls route directly to your private endpoint.',
      setCardTitle: 'Your custom LLM', setLock: 'Key stored locally',
      setCardSub: 'Credentials are kept only in this browser (localStorage), never uploaded to the server, and can be cleared anytime.',
      setBaseUrl: 'API Base URL', setApiKey: 'API Key', setModel: 'Model',
      setTemp: 'Temperature', setSysPrompt: 'System prompt (optional)',
      setSave: 'Save config', setTest: 'Test connection', setReset: 'Clear config',
      setEngineNote: "Note: structured plan generation uses the local engine by default; tick 'Prefer my model' to route plan generation through your LLM (Coze as fallback).",
      setChatTitle: 'Ask the model (verify / try)',
      setChatHint: 'Calls your configured LLM directly (prompts to configure first if unset); response returned as-is.',
      setChatPh: 'Type a question…', setSend: 'Send',
      setSaved: 'Saved to this browser', setCleared: 'Config cleared',
      setTesting: 'Testing…', setTestOk: 'Connected: model returned a response', setTestFail: 'Connection failed: ',
      setNoConfig: 'No user model configured; backend will use the default LLM (shared Coze endpoint)',
      setUsingUser: 'Your model enabled: {model}',
      setChatEmpty: 'Enter a question first', setChatYou: 'You', setChatBot: 'Model', setChatErr: 'Request failed: ',
      setReqRequired: 'base_url / api_key / model required'
    }
  };

  var SVG = {
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3Z"/></svg>'
  };

  var state = { skill: '', mount: null, onStatus: null, onChange: null, bound: false };

  function lang() { return window.WB_LANG === 'en' ? 'en' : 'zh'; }
  function T(k) { var d = I18N[lang()]; return (d && d[k] != null) ? d[k] : (I18N.zh[k] != null ? I18N.zh[k] : k); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function el(id) { return document.getElementById(id); }

  /* ---- 持久化：wb.<skill>.llmConfig（§29.13.1 命名空间） ---- */
  function lsKey() { return 'wb.' + state.skill + '.llmConfig'; }
  function loadConfig() {
    try {
      var s = localStorage.getItem(lsKey());
      if (s) return JSON.parse(s);
      var legacy = localStorage.getItem('wb.s2r.llmConfig'); /* 旧键一次性迁移（§29.13.1） */
      if (legacy) {
        try { localStorage.setItem(lsKey(), legacy); localStorage.removeItem('wb.s2r.llmConfig'); } catch (_) {}
        return JSON.parse(legacy);
      }
    } catch (e) {}
    return null;
  }
  function isValid(c) { return !!(c && c.base_url && c.api_key && c.model); }
  function setStatus(txt) { var s = el('llmStatus'); if (s) s.textContent = txt; }

  function readForm() {
    var g = function (id) { var n = el(id); return n ? n.value : ''; };
    /* 温度：空 / 非法 → 0.3；0 是合法值，不能被 `|| 0.3` 吞掉；超界按 0–2 夹取 */
    var tv = parseFloat(g('llmTemp'));
    if (isNaN(tv)) tv = 0.3;
    if (tv < 0) tv = 0;
    if (tv > 2) tv = 2;
    return {
      base_url: (g('llmBaseUrl') || '').trim(),
      api_key: (g('llmApiKey') || '').trim(),
      model: (g('llmModel') || '').trim(),
      temperature: tv,
      system_prompt: (g('llmSys') || '').trim()
    };
  }
  function fillForm(c) {
    if (!c) return;
    if (el('llmBaseUrl')) el('llmBaseUrl').value = c.base_url || '';
    if (el('llmApiKey')) el('llmApiKey').value = c.api_key || '';
    if (el('llmModel')) el('llmModel').value = c.model || '';
    if (el('llmTemp')) el('llmTemp').value = (c.temperature != null) ? c.temperature : 0.3;
    if (el('llmSys')) el('llmSys').value = c.system_prompt || '';
  }

  function notifyStatus() {
    var c = loadConfig();
    if (typeof state.onStatus === 'function') { try { state.onStatus(isValid(c), c); } catch (e) {} }
    refreshPreferStatus();
  }

  /* ---- 渲染（§27.12 骨架 + §27.13 内容层） ---- */
  function render() {
    var h = [];
    h.push('<div class="wb-page">');

    /* ① hero */
    h.push('<div class="wb-page-hero">');
    h.push('<div class="wb-page-hero-hd"><span class="wb-page-hero-ic">' + SVG.gear + '</span>'
      + '<h2>' + esc(T('setTitle')) + '</h2></div>');
    h.push('<p class="wb-page-hero-lead">' + esc(T('setDesc')) + '</p>');
    h.push('</div>');

    /* ② 模型与额度说明 */
    h.push('<div class="wb-panel wb-set-policy">');
    h.push('<div class="wb-panel-hd"><h3>' + esc(T('setPolicyTitle')) + '</h3></div>');
    h.push('<div class="wb-panel-bd">');
    h.push('<div class="wb-set-grid">');
    h.push('<div class="wb-set-item">'
      + '<span class="wb-set-tag is-default">' + esc(T('setPolicyDefaultTag')) + '</span>'
      + '<h4>' + esc(T('setPolicyDefaultName')) + '</h4>'
      + '<ul class="wb-set-list"><li>' + esc(T('setPolicyDefault1')) + '</li><li>' + esc(T('setPolicyDefault2')) + '</li></ul>'
      + '</div>');
    h.push('<div class="wb-set-item is-custom">'
      + '<span class="wb-set-tag is-custom">' + esc(T('setPolicyCustomTag')) + '</span>'
      + '<h4>' + esc(T('setPolicyCustomName')) + '</h4>'
      + '<ul class="wb-set-list"><li>' + esc(T('setPolicyCustom1')) + '</li><li>' + esc(T('setPolicyCustom2')) + '</li></ul>'
      + '</div>');
    h.push('</div>');
    h.push('<p class="wb-set-foot">' + esc(T('setPolicyFoot')) + '</p>');
    h.push('</div></div>');

    /* ③ 用户自定义大模型 */
    h.push('<div class="wb-panel wb-set-llm">');
    h.push('<div class="wb-panel-hd"><h3>' + esc(T('setCardTitle')) + '</h3>'
      + '<span class="wb-set-lock">' + SVG.lock + '<span>' + esc(T('setLock')) + '</span></span></div>');
    h.push('<div class="wb-panel-bd">');
    h.push('<p class="wb-set-sub">' + esc(T('setCardSub')) + '</p>');

    h.push('<div class="wb-set-form">');
    h.push('<div class="wb-set-row">'
      + '<div class="wb-set-field"><label for="llmBaseUrl">' + esc(T('setBaseUrl')) + '</label>'
      + '<input class="wb-set-input" id="llmBaseUrl" type="text" placeholder="https://api.openai.com/v1" autocomplete="off" /></div>'
      + '<div class="wb-set-field"><label for="llmApiKey">' + esc(T('setApiKey')) + '</label>'
      + '<input class="wb-set-input" id="llmApiKey" type="password" placeholder="sk-..." autocomplete="off" /></div>'
      + '</div>');
    h.push('<div class="wb-set-row">'
      + '<div class="wb-set-field"><label for="llmModel">' + esc(T('setModel')) + '</label>'
      + '<input class="wb-set-input" id="llmModel" type="text" placeholder="gpt-4o / deepseek-chat / ..." autocomplete="off" /></div>'
      + '<div class="wb-set-field"><label for="llmTemp">' + esc(T('setTemp')) + '</label>'
      + '<input class="wb-set-input" id="llmTemp" type="number" min="0" max="2" step="0.1" value="0.3" /></div>'
      + '</div>');
    h.push('<div class="wb-set-row"><div class="wb-set-field"><label for="llmSys">' + esc(T('setSysPrompt')) + '</label>'
      + '<textarea class="wb-set-input" id="llmSys" rows="2"></textarea></div></div>');
    h.push('<div class="wb-set-actions">'
      + '<button class="wb-set-btn is-primary" id="llmSaveBtn" type="button">' + esc(T('setSave')) + '</button>'
      + '<button class="wb-set-btn is-ghost" id="llmTestBtn" type="button">' + esc(T('setTest')) + '</button>'
      + '<button class="wb-set-btn is-danger" id="llmClearBtn" type="button">' + esc(T('setReset')) + '</button>'
      + '<span class="wb-set-status" id="llmStatus" role="status" aria-live="polite"></span>'
      + '</div>');
    h.push('</div>');

    h.push('<div class="wb-set-note">' + SVG.bulb + '<span>' + esc(T('setEngineNote')) + '</span></div>');
    h.push('<hr class="wb-set-sep" />');

    h.push('<div class="wb-set-form">');
    h.push('<h3 class="wb-set-h3">' + esc(T('setChatTitle')) + '</h3>');
    h.push('<p class="wb-set-sub">' + esc(T('setChatHint')) + '</p>');
    h.push('<div class="wb-set-row"><div class="wb-set-field">'
      + '<textarea class="wb-set-input" id="llmChatInput" rows="2" placeholder="' + esc(T('setChatPh')) + '"></textarea></div></div>');
    h.push('<div class="wb-set-actions"><button class="wb-set-btn is-ghost" id="llmSendBtn" type="button">' + esc(T('setSend')) + '</button></div>');
    h.push('<div id="llmChatLog" class="wb-set-chat"></div>');
    h.push('</div>');

    h.push('</div></div>');

    /* ④ 通用系统开关挂载点（wb-system-options.js 渲染，§29.14） */
    h.push('<div id="wb-sys-opts-mount"></div>');
    h.push('</div>');
    return h.join('');
  }

  /* ---- 交互 ---- */
  function bubble(kind, who, text) {
    return '<div class="wb-set-bubble is-' + kind + '"><span class="wb-set-who">' + esc(who) + '</span>'
      + '<span class="wb-set-msg">' + esc(text) + '</span></div>';
  }

  function saveConfig() {
    var cfg = readForm();
    if (!cfg.base_url || !cfg.api_key || !cfg.model) { setStatus('⚠ ' + T('setReqRequired')); return; }
    try { localStorage.setItem(lsKey(), JSON.stringify(cfg)); } catch (e) {}
    setStatus('✓ ' + T('setSaved'));
    notifyStatus();
  }
  function clearConfig() {
    try { localStorage.removeItem(lsKey()); } catch (e) {}
    ['llmBaseUrl', 'llmApiKey', 'llmModel', 'llmSys'].forEach(function (id) { if (el(id)) el(id).value = ''; });
    if (el('llmTemp')) el('llmTemp').value = '0.3';
    setStatus('✓ ' + T('setCleared'));
    notifyStatus();
  }
  /* 测试连接 / 提问用「表单当前值」而不是「已保存值」：
     否则用户改了模型或密钥还没点保存就点测试，测的是旧配置却报成功 —— 典型的「看起来生效其实没生效」。
     表单三要素为空时回落已保存配置（首次进页面直接点测试的常见路径）。 */
  function effectiveCfg() {
    var f = readForm();
    if (f.base_url || f.api_key || f.model) return f;
    return loadConfig();
  }
  function testLlm() {
    var c = effectiveCfg();
    if (!isValid(c)) { setStatus('⚠ ' + T('setReqRequired')); return; }
    setStatus(T('setTesting'));
    fetch('/api/llm', {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ llm_config: c, messages: [{ role: 'user', content: 'ping' }] })
    }).then(function (r) { return r.json(); }).then(function (j) {
      setStatus(j.ok ? ('✓ ' + T('setTestOk')) : ('✗ ' + T('setTestFail') + (j.error || '')));
    }).catch(function (e) { setStatus('✗ ' + T('setTestFail') + e.message); });
  }
  function sendChat() {
    var c = effectiveCfg();
    var inp = el('llmChatInput'), log = el('llmChatLog');
    if (!inp || !log) return;
    var q = (inp.value || '').trim();
    if (!q) { log.innerHTML = '<div class="wb-err">' + esc(T('setChatEmpty')) + '</div>'; return; }
    if (!isValid(c)) { log.innerHTML = '<div class="wb-err">' + esc(T('setNoConfig')) + '</div>'; return; }
    log.innerHTML += bubble('you', T('setChatYou'), q);
    inp.value = '';
    fetch('/api/llm', {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ llm_config: c, messages: [{ role: 'user', content: q }] })
    }).then(function (r) { return r.json(); }).then(function (j) {
      var ans = j.ok ? j.content : (j.error || '');
      log.innerHTML += bubble('bot', T('setChatBot'), ans);
      log.scrollTop = log.scrollHeight;
    }).catch(function (e) {
      log.innerHTML += bubble('err', T('setChatBot'), T('setChatErr') + e.message);
      log.scrollTop = log.scrollHeight;
    });
  }

  function refreshPreferStatus() {
    var n = el('llmPreferStatus');
    if (!n) return;
    var c = loadConfig();
    n.textContent = isValid(c) ? ('· ' + (I18N[lang()].setUsingUser || '').replace('{model}', c.model)) : ('· ' + T('setNoConfig'));
  }

  function bind() {
    var on = function (id, fn) { var n = el(id); if (n) n.addEventListener('click', fn); };
    on('llmSaveBtn', saveConfig);
    on('llmTestBtn', testLlm);
    on('llmClearBtn', clearConfig);
    on('llmSendBtn', sendChat);
    var inp = el('llmChatInput');
    if (inp) inp.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendChat(); }
    });
    fillForm(loadConfig());
    state.bound = true;
  }

  function mountEl() {
    if (state.mount && state.mount.nodeType === 1) return state.mount;
    return el('wb-settings-page');
  }

  function init(opts) {
    opts = opts || {};
    state.skill = opts.skill || state.skill || '';
    state.onStatus = opts.onStatus || null;
    state.onChange = opts.onChange || null;
    if (opts.mount) state.mount = (typeof opts.mount === 'string') ? document.querySelector(opts.mount) : opts.mount;
    var host = mountEl();
    if (!host) return false;
    host.innerHTML = render();
    bind();
    notifyStatus();
    refreshPreferStatus();
    return true;
  }

  function rerender() {
    var host = mountEl();
    if (!host) return false;
    var snapshot = readForm();
    var hadForm = !!el('llmBaseUrl');
    host.innerHTML = render();
    if (hadForm) {
      fillForm(snapshot);
    } else {
      fillForm(loadConfig());
    }
    bind();
    refreshPreferStatus();
    return true;
  }

  /* 全局兼容层（§29.13.1 契约；叶子控制台与代理路由沿用旧函数名） */
  window.loadLlmConfig = loadConfig;
  window.wbSaveLlmConfig = saveConfig;
  window.wbClearLlmConfig = clearConfig;
  window.wbTestLlm = testLlm;
  window.wbSendLlmChat = sendChat;
  window.wbLoadLlmConfigIntoForm = function () { fillForm(loadConfig()); };
  window.wbRefreshLlmPreferStatus = refreshPreferStatus;

  return {
    init: init, render: render, bind: bind, rerender: rerender,
    loadConfig: loadConfig, isValid: isValid, refreshPreferStatus: refreshPreferStatus,
    sysOptsMount: function () { return el('wb-sys-opts-mount'); },
    _dict: I18N
  };
})();

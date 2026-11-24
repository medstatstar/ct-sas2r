/*! wb-settings-page.js · ct 家族「系统选项」统一子页面（单一真源 · ct-base）
 * §27.13 统一规范（2026-11-14 定案，2026-11-21 能力化 + 全宿主适配）：
 *   一份组件服务全部 A/B 档技能，外壳走 §27.12 骨架（.wb-page / .wb-page-hero
 *   / .wb-panel），内容层走 §27.13 的 .wb-set-*。叶子只留挂载点 + 一行 init，
 *   禁止页面级拷贝 HTML/CSS/JS。合规档位（A/B）与宿主结构正交，本组件不区分档位，
 *   只通过 caps 能力声明决定渲染哪些卡。
 *
 * 【能力化 · v2】四种宿主结构通用：
 *   ① tabbar 型（ct-literature）：tab + toolpane，lazy init
 *   ② view-  型（ct-safety/advisor / B 档 sas2r）：section#view-settings
 *   ③ v-     型（ct-registry/pipeline/samplesize）：section#v-settings
 *   ④ 无工作台（ct-synthdata）：不适用
 *   挂载点由 init({mount}) 显式指定，不再假设固定 '#wb-settings-page'。
 *
 * 接口：
 *   WBSettingsPage.init({mount, skill, caps, onStatus, onChange})
 *       mount   挂载点选择器或元素（★必填；如 '#wb-settings-page' / '#t-settings #wb-settings-page'）
 *       skill   技能 id（如 'ct-sas2r'），用于 localStorage 键 wb.<skill>.llmConfig
 *       caps    能力声明（来自 config.systemSettings.caps）：
 *                 llm:bool            是否启用 LLM 卡（默认 true）；false 时卡片仍渲染但整卡锁定只读（2026-11-22）
 *                 llmProbe:string|null 测试/问答端点；null 时该段仍渲染但禁用（不再隐藏）
 *                 sourceKeys:array    数据源凭据清单 [{env,label,hint}]（兼容旧名 sources）
 *                 commonSwitches:bool 是否渲染 #wb-sys-opts-mount 挂载点（默认 false）
 *                 status:bool         只读状态卡（P2 预留）
 *       onStatus(hasConfig, cfg)  配置状态变化回调
 *       onChange(key, value)      扩展钩子（可选）
 *   render() / bind() / rerender() / loadConfig() / sysOptsMount() 同旧版。
 *
 * 全局兼容（§29.13.1 函数契约，叶子控制台/代理路由继续可用）：
 *   window.loadLlmConfig / wbSaveLlmConfig / wbClearLlmConfig / wbTestLlm /
 *   wbSendLlmChat / wbLoadLlmConfigIntoForm / wbRefreshLlmPreferStatus /
 *   wbCollectSourceKeys / wbSetLlmSkill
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
      setFormat: 'API 格式',
      setFormatOpenai: 'OpenAI 兼容格式（/chat/completions）',
      setFormatAnthropic: 'Anthropic 格式（/v1/messages）',
      setFormatHint: '本项要求你的模型提供以下两种标准 API 格式之一，按服务商选择。格式选错会直接返回 404 / 401，保存后请先点「测试连接」验证；两种都不是（自研私有协议）需先用 OpenAI 兼容代理转换。',
      setFormatOpenaiDesc: 'Base URL 填 https://api.openai.com/v1（DeepSeek 填 https://api.deepseek.com/v1，通义 / Kimi 填各家 /v1，本地 Ollama 填 http://127.0.0.1:11434/v1）；系统自动补 /chat/completions。适用于 OpenAI、DeepSeek、通义、Kimi、vLLM、Ollama 等。',
      setFormatAnthropicDesc: 'Base URL 填 https://api.anthropic.com（带不带 /v1 均可）；系统自动补 /v1/messages，模型名如 claude-sonnet-4-5，密钥以 x-api-key 头传递。',
      setBaseUrl: 'API Base URL', setApiKey: 'API Key', setModel: '模型 (Model)',
      setTemp: '温度 (Temperature)', setSysPrompt: '系统提示词（可选）',
      setSave: '保存配置', setTest: '测试连接', setReset: '清空配置',
      setEngineNote: '提示：结构化方案生成默认走本地引擎；保存自定义模型后自动生效，方案生成将直连你的大模型（云端作回退），无需再手动勾选。',
      setChatTitle: '向模型提问（验证 / 试用）',
      setChatHint: '直接调用你配置的大模型（未配置会先提示）；响应原样返回。',
      setChatPh: '输入问题…', setSend: '发送',
      setSaved: '已保存到本机浏览器', setCleared: '已清空配置',
      setTesting: '测试中…', setTestOk: '连接成功：模型已返回响应', setTestFail: '连接失败：',
      setNoConfig: '尚未配置用户模型，后台将使用默认大模型（云端共用端点）',
      setChatEmpty: '请先输入问题', setChatYou: '你', setChatBot: '模型', setChatErr: '请求失败：',
      setReqRequired: 'base_url / api_key / model 必填',
      /* §27.13 检索数据源凭据（用户自带 key，与 LLM 卡同一安全口径） */
      setSrcTitle: '检索数据源凭据',
      setSrcSub: '填入你自用的数据源 Key，可提升检索配额、避免限流。留空则使用系统公共配额。密钥仅保存在本机浏览器，只在检索时使用，不会写入日志或记录，也不会泄露给第三方。',
      setSrcStatusOn: '已配置', setSrcStatusOff: '未配置',
      setSrcSave: '保存凭据', setSrcClear: '清空全部',
      setSrcSaved: '已保存到本机浏览器', setSrcCleared: '已清空全部凭据',
      setSrcNoSources: '本技能无需配置数据源凭据（走系统公共端点）',
      setNoCaps: '本技能暂无可配置的系统选项。',
      /* §27.13 未启用能力：显示但锁定（2026-11-22） */
      setLockedTag: '未启用',
      setLockedNotice: '本技能未启用该项配置，以下内容仅供查看，不可修改。',
      setProbeLockedNotice: '本技能未提供测试端点，测试连接与提问不可用。',
      setSrcLockedNotice: '本技能未启用数据源凭据配置。'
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
      setFormat: 'API format',
      setFormatOpenai: 'OpenAI-compatible (/chat/completions)',
      setFormatAnthropic: 'Anthropic (/v1/messages)',
      setFormatHint: 'Your model must expose one of the two standard API formats below — pick the one your provider uses. A wrong format returns 404 / 401 directly, so click "Test connection" after saving; anything else (a proprietary protocol) must be wrapped in an OpenAI-compatible proxy first.',
      setFormatOpenaiDesc: 'Base URL https://api.openai.com/v1 (DeepSeek: https://api.deepseek.com/v1, Qwen / Kimi: your provider /v1, local Ollama: http://127.0.0.1:11434/v1); /chat/completions is appended automatically. Works with OpenAI, DeepSeek, Qwen, Kimi, vLLM, Ollama, etc.',
      setFormatAnthropicDesc: 'Base URL https://api.anthropic.com (with or without /v1); /v1/messages is appended automatically; model names such as claude-sonnet-4-5, key sent in the x-api-key header.',
      setBaseUrl: 'API Base URL', setApiKey: 'API Key', setModel: 'Model',
      setTemp: 'Temperature', setSysPrompt: 'System prompt (optional)',
      setSave: 'Save config', setTest: 'Test connection', setReset: 'Clear config',
      setEngineNote: 'Note: structured plan generation uses the local engine by default; once a custom model is saved it takes effect automatically — plan generation then routes through your LLM (cloud fallback), no checkbox needed.',
      setChatTitle: 'Ask the model (verify / try)',
      setChatHint: 'Calls your configured LLM directly (prompts to configure first if unset); response returned as-is.',
      setChatPh: 'Type a question…', setSend: 'Send',
      setSaved: 'Saved to this browser', setCleared: 'Config cleared',
      setTesting: 'Testing…', setTestOk: 'Connected: model returned a response', setTestFail: 'Connection failed: ',
      setNoConfig: 'No user model configured; backend will use the default LLM (shared cloud endpoint)',
      setChatEmpty: 'Enter a question first', setChatYou: 'You', setChatBot: 'Model', setChatErr: 'Request failed: ',
      setReqRequired: 'base_url / api_key / model required',
      /* §27.13 retrieval data-source credentials (user-supplied keys, same safety as LLM card) */
      setSrcTitle: 'Retrieval data-source credentials',
      setSrcSub: 'Enter your own data-source keys to raise quota and avoid rate limits. Leave blank to use the shared public quota. Keys stay only in this browser and are used for retrieval only; they are never written to logs or history, nor shared with third parties.',
      setSrcStatusOn: 'Configured', setSrcStatusOff: 'Not configured',
      setSrcSave: 'Save credentials', setSrcClear: 'Clear all',
      setSrcSaved: 'Saved to this browser', setSrcCleared: 'All credentials cleared',
      setSrcNoSources: 'This skill needs no data-source credentials (uses the shared public endpoint)',
      setNoCaps: 'This skill has no configurable system options.',
      /* §27.13 disabled capabilities stay visible but read-only (2026-11-22) */
      setLockedTag: 'Not enabled',
      setLockedNotice: 'This capability is not enabled for this skill; the content below is read-only.',
      setProbeLockedNotice: 'No test endpoint is configured for this skill; connection test and chat are unavailable.',
      setSrcLockedNotice: 'Data-source credentials are not enabled for this skill.'
    }
  };

  var SVG = {
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3Z"/></svg>'
  };

  var state = { skill: '', mount: null, onStatus: null, onChange: null, bound: false,
                sources: [],       /* §27.13 数据源凭据清单（兼容旧名） */
                caps: null };      /* v2 能力声明：null 表示走保守默认 */

  /* ---- v2 能力声明解析：显式 caps > #wb-config 内嵌 systemSettings.caps > 保守默认 ----
     保守默认 = 老组件行为（LLM 卡全开 + 测试端点 /api/llm + 恒渲染通用开关挂载点），
     保证老技能（如 ct-sas2r 仅传 mount/skill、不传 caps）升级组件后零回归。
     空挂载点无 CSS 无副作用；新技能可在 caps 里显式 commonSwitches:false 关掉。 */
  var CAPS_DEFAULT = {
    llm: true,
    llmProbe: '/api/llm',
    sourceKeys: [],
    commonSwitches: true,
    status: false
  };
  function resolveCaps(explicit) {
    var src = explicit;
    if (!src) {
      var cfgNode = el('wb-config');
      if (cfgNode) {
        try {
          var j = JSON.parse(cfgNode.textContent || '{}');
          if (j && j.systemSettings && j.systemSettings.caps) src = j.systemSettings.caps;
        } catch (e) {}
      }
    }
    src = src || {};
    var c = {};
    c.llm             = (typeof src.llm === 'boolean') ? src.llm : CAPS_DEFAULT.llm;
    c.llmProbe        = (src.llmProbe === null || src.llmProbe === '') ? null
                        : (typeof src.llmProbe === 'string' ? src.llmProbe : CAPS_DEFAULT.llmProbe);
    c.sourceKeys      = Array.isArray(src.sourceKeys) ? src.sourceKeys
                        : (state.sources && state.sources.length ? state.sources : CAPS_DEFAULT.sourceKeys);
    c.commonSwitches  = (typeof src.commonSwitches === 'boolean') ? src.commonSwitches : CAPS_DEFAULT.commonSwitches;
    c.status          = (typeof src.status === 'boolean') ? src.status : CAPS_DEFAULT.status;
    return c;
  }
  function caps() { return state.caps || CAPS_DEFAULT; }

  function lang() { return window.WB_LANG === 'en' ? 'en' : 'zh'; }
  function T(k) { var d = I18N[lang()]; return (d && d[k] != null) ? d[k] : (I18N.zh[k] != null ? I18N.zh[k] : k); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  /* 未启用能力的控件：原生 disabled + 视觉降透明度，保证「看得见但改不了」。
     不依赖 tokens.css 新增规则，避免扩大共享样式同步面（§30.5）。 */
  function lockAttrs(locked) {
    return locked ? ' disabled aria-disabled="true" style="opacity:.55;cursor:not-allowed"' : '';
  }
  function el(id) { return document.getElementById(id); }

  /* ---- 持久化：wb.<skill>.llmConfig（§29.13.1 命名空间） ----
     ⚠️ skill 必须在**未进入设置页**时也能解析：控制台生成走「配置即生效」，
     刷新后直接点主按钮时 init() 尚未跑过，state.skill 仍为空 →
     lsKey() 退化成 `wb..llmConfig`，读到 null 静默回落默认模型。
     解析顺序：init 传入 > window.WB_SKILL > #wb-config 内嵌 JSON（§18.2 全家族已有）> 单一候选兜底。 */
  function skillId() {
    if (state.skill) return state.skill;
    if (window.WB_SKILL) return window.WB_SKILL;
    var c = el('wb-config');
    if (c) {
      try { var j = JSON.parse(c.textContent || '{}'); if (j && j.skill) return j.skill; } catch (e) {}
    }
    try {
      var found = null;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || '';
        if (k.indexOf('wb.') === 0 && k.slice(-10) === '.llmConfig') {
          if (found && found !== k) return '';   /* 多候选不猜 */
          found = k;
        }
      }
      if (found) return found.slice(3, found.length - 10);
    } catch (e) {}
    return '';
  }
  function lsKey() { return 'wb.' + skillId() + '.llmConfig'; }

  /* ---- 数据源凭据存储：wb.<skill>.sourceKeys（§27.13 命名空间，与 llmConfig 平级）----
     安全口径与 LLM 卡完全一致：仅本机 localStorage、password 输入、不回显原文、不写日志。
     结构：{ "OPENALEX_API_KEY": "xxx", "NCBI_API_KEY": "yyy", ... }（ENV 名 → key 值） */
  function srcLsKey() { return 'wb.' + skillId() + '.sourceKeys'; }
  function loadSourceKeys() {
    try { return JSON.parse(localStorage.getItem(srcLsKey()) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function saveSourceKeys(o) {
    try { localStorage.setItem(srcLsKey(), JSON.stringify(o || {})); return true; }
    catch (e) { return false; }
  }
  function collectSourceKeys() { return loadSourceKeys(); }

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
      api_format: (g('llmFormat') === 'anthropic') ? 'anthropic' : 'openai',
      temperature: tv,
      system_prompt: (g('llmSys') || '').trim()
    };
  }
  function fillForm(c) {
    if (!c) return;
    if (el('llmBaseUrl')) el('llmBaseUrl').value = c.base_url || '';
    if (el('llmApiKey')) el('llmApiKey').value = c.api_key || '';
    if (el('llmModel')) el('llmModel').value = c.model || '';
    if (el('llmFormat')) el('llmFormat').value = (c.api_format === 'anthropic') ? 'anthropic' : 'openai';
    if (el('llmTemp')) el('llmTemp').value = (c.temperature != null) ? c.temperature : 0.3;
    if (el('llmSys')) el('llmSys').value = c.system_prompt || '';
  }

  function notifyStatus() {
    var c = loadConfig();
    if (typeof state.onStatus === 'function') { try { state.onStatus(isValid(c), c); } catch (e) {} }
    refreshPreferStatus();
  }

  /* ---- 渲染（§27.12 骨架 + §27.13 内容层；v2 按 caps 能力化） ---- */
  function render() {
    var h = [];
    var C = caps();
    var anyCard = C.llm || C.sourceKeys.length > 0 || C.commonSwitches || C.status;
    h.push('<div class="wb-page">');

    /* ① hero（无可用能力时换成空态标题） */
    h.push('<div class="wb-page-hero">');
    h.push('<div class="wb-page-hero-hd"><span class="wb-page-hero-ic">' + SVG.gear + '</span>'
      + '<h2>' + esc(T('setTitle')) + '</h2></div>');
    h.push('<p class="wb-page-hero-lead">' + esc(T(anyCard ? 'setDesc' : 'setNoCaps')) + '</p>');
    h.push('</div>');

    /* ②③ 模型与额度说明 + 用户自定义大模型：始终渲染；llm=false 时整卡锁定只读（2026-11-22）
       口径：能力不存在 ≠ 卡片不存在。用户要看到家族统一的能力全貌，但不能改一个不生效的配置。 */
    var llmLock = !C.llm;
    var probeLock = !C.llmProbe;
    /* ② 模型与额度说明 */
    h.push('<div class="wb-panel wb-set-policy">');
    h.push('<div class="wb-panel-hd"><h3>' + esc(T('setPolicyTitle')) + '</h3>'
      + (llmLock ? '<span class="wb-set-lock">' + SVG.lock + '<span>' + esc(T('setLockedTag')) + '</span></span>' : '') + '</div>');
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
      + '<span class="wb-set-lock">' + SVG.lock + '<span>' + esc(T(llmLock ? 'setLockedTag' : 'setLock')) + '</span></span></div>');
    h.push('<div class="wb-panel-bd">');
    if (llmLock) h.push('<p class="wb-set-note">' + esc(T('setLockedNotice')) + '</p>');
    h.push('<p class="wb-set-sub">' + esc(T('setCardSub')) + '</p>');
    h.push('<p class="wb-set-sub">' + esc(T('setFormatHint')) + '</p>');
    h.push('<ul class="wb-set-list is-format">'
      + '<li><b>' + esc(T('setFormatOpenai')) + '</b> — ' + esc(T('setFormatOpenaiDesc')) + '</li>'
      + '<li><b>' + esc(T('setFormatAnthropic')) + '</b> — ' + esc(T('setFormatAnthropicDesc')) + '</li>'
      + '</ul>');

    h.push('<div class="wb-set-form">');
    h.push('<div class="wb-set-row">'
      + '<div class="wb-set-field"><label for="llmFormat">' + esc(T('setFormat')) + '</label>'
      + '<select class="wb-set-input" id="llmFormat"' + lockAttrs(llmLock) + '>'
      + '<option value="openai">' + esc(T('setFormatOpenai')) + '</option>'
      + '<option value="anthropic">' + esc(T('setFormatAnthropic')) + '</option>'
      + '</select></div>'
      + '<div class="wb-set-field"><label for="llmBaseUrl">' + esc(T('setBaseUrl')) + '</label>'
      + '<input class="wb-set-input" id="llmBaseUrl" type="text" placeholder="https://api.openai.com/v1" autocomplete="off"' + lockAttrs(llmLock) + ' /></div>'
      + '</div>');
    h.push('<div class="wb-set-row">'
      + '<div class="wb-set-field"><label for="llmApiKey">' + esc(T('setApiKey')) + '</label>'
      + '<input class="wb-set-input" id="llmApiKey" type="password" placeholder="sk-..." autocomplete="off"' + lockAttrs(llmLock) + ' /></div>'
      + '<div class="wb-set-field"><label for="llmModel">' + esc(T('setModel')) + '</label>'
      + '<input class="wb-set-input" id="llmModel" type="text" placeholder="gpt-4o / deepseek-chat / claude-sonnet-4-5" autocomplete="off"' + lockAttrs(llmLock) + ' /></div>'
      + '</div>');
    h.push('<div class="wb-set-row">'
      + '<div class="wb-set-field"><label for="llmTemp">' + esc(T('setTemp')) + '</label>'
      + '<input class="wb-set-input" id="llmTemp" type="number" min="0" max="2" step="0.1" value="0.3"' + lockAttrs(llmLock) + ' /></div>'
      + '<div class="wb-set-field"><label for="llmSys">' + esc(T('setSysPrompt')) + '</label>'
      + '<textarea class="wb-set-input" id="llmSys" rows="2"' + lockAttrs(llmLock) + '></textarea></div>'
      + '</div>');
    h.push('<div class="wb-set-actions">'
      + '<button class="wb-set-btn is-primary" id="llmSaveBtn" type="button"' + lockAttrs(llmLock) + '>' + esc(T('setSave')) + '</button>'
      + '<button class="wb-set-btn is-ghost" id="llmTestBtn" type="button"' + lockAttrs(llmLock || probeLock) + '>' + esc(T('setTest')) + '</button>'
      + '<button class="wb-set-btn is-danger" id="llmClearBtn" type="button"' + lockAttrs(llmLock) + '>' + esc(T('setReset')) + '</button>'
      + '<span class="wb-set-status" id="llmStatus" role="status" aria-live="polite"></span>'
      + '</div>');
    h.push('</div>');

    /* 测试连接/提问：始终渲染；无后端端点（A 档无 /api/llm）时禁用并给出说明，不再整段隐藏 */
    if (probeLock) h.push('<p class="wb-set-note">' + esc(T('setProbeLockedNotice')) + '</p>');
    h.push('<div class="wb-set-note">' + SVG.bulb + '<span>' + esc(T('setEngineNote')) + '</span></div>');
    h.push('<hr class="wb-set-sep" />');
    h.push('<div class="wb-set-form">');
    h.push('<h3 class="wb-set-h3">' + esc(T('setChatTitle')) + '</h3>');
    h.push('<p class="wb-set-sub">' + esc(T('setChatHint')) + '</p>');
    h.push('<div class="wb-set-row"><div class="wb-set-field">'
      + '<textarea class="wb-set-input" id="llmChatInput" rows="2" placeholder="' + esc(T('setChatPh')) + '"' + lockAttrs(probeLock) + '></textarea></div></div>');
    h.push('<div class="wb-set-actions"><button class="wb-set-btn is-ghost" id="llmSendBtn" type="button"' + lockAttrs(probeLock) + '>' + esc(T('setSend')) + '</button></div>');
    h.push('<div id="llmChatLog" class="wb-set-chat"></div>');
    h.push('</div>');

    h.push('</div></div>');

    /* ③-b 检索数据源凭据（§27.13）：始终渲染；本技能无凭据项时整卡锁定只读 */
    h.push(renderSourcePanel());

    /* ④ 通用系统开关挂载点（wb-system-options.js 渲染，§29.14）；由 caps.commonSwitches 控制 */
    if (C.commonSwitches) h.push('<div id="wb-sys-opts-mount"></div>');

    /* P2 预留：只读状态卡挂载点 */
    if (C.status) h.push('<div id="wb-status-mount"></div>');

    h.push('</div>');
    return h.join('');
  }

  /* ---- 数据源凭据面板（§27.13，单一真源；sources 由叶子 init 注入）---- */
  function srcInputId(env) { return 'srcKey_' + String(env).replace(/[^A-Za-z0-9_]/g, '_'); }
  function pickI18N(obj) {
    if (obj && typeof obj === 'object') return obj[lang()] != null ? obj[lang()] : (obj.zh != null ? obj.zh : '');
    return obj == null ? '' : String(obj);
  }
  function renderSourcePanel() {
    var list = caps().sourceKeys || [];
    var srcLock = !list.length;
    var h = [];
    h.push('<div class="wb-panel wb-set-src">');
    h.push('<div class="wb-panel-hd"><h3>' + esc(T('setSrcTitle')) + '</h3>'
      + '<span class="wb-set-lock">' + SVG.lock + '<span>' + esc(T(srcLock ? 'setLockedTag' : 'setLock')) + '</span></span></div>');
    h.push('<div class="wb-panel-bd"><p class="wb-set-sub">' + esc(T('setSrcSub')) + '</p>');
    if (srcLock) {
      h.push('<p class="wb-set-note">' + esc(T('setSrcLockedNotice')) + '</p>');
      h.push('<p class="wb-set-note">' + esc(T('setSrcNoSources')) + '</p>');
    } else {
      var saved = loadSourceKeys();
      h.push('<div class="wb-set-form">');
      list.forEach(function (s) {
        var env = s.env || '';
        var iid = srcInputId(env);
        var hasKey = !!(saved[env] && String(saved[env]).trim());
        h.push('<div class="wb-set-row">'
          + '<div class="wb-set-field"><label for="' + iid + '">' + esc(pickI18N(s.label) || env) + '</label>'
          + '<input class="wb-set-input" id="' + iid + '" type="password" data-src-env="' + esc(env) + '"'
          + ' placeholder="sk-…" autocomplete="off" value="' + esc(hasKey ? saved[env] : '') + '" /></div>'
          + '<div class="wb-set-field"><label>&nbsp;</label>'
          + '<span class="wb-set-status" id="' + iid + '_st">' + esc(T(hasKey ? 'setSrcStatusOn' : 'setSrcStatusOff')) + '</span>'
          + '</div></div>');
        var hint = pickI18N(s.hint);
        if (hint) h.push('<p class="wb-set-sub">' + esc(hint) + '</p>');
      });
      h.push('<div class="wb-set-actions">'
        + '<button class="wb-set-btn is-primary" id="srcSaveBtn" type="button">' + esc(T('setSrcSave')) + '</button>'
        + '<button class="wb-set-btn is-danger" id="srcClearBtn" type="button">' + esc(T('setSrcClear')) + '</button>'
        + '<span class="wb-set-status" id="srcStatus" role="status" aria-live="polite"></span>'
        + '</div>');
      h.push('</div>');
    }
    h.push('</div></div>');
    return h.join('');
  }

  /* ---- 交互 ---- */
  function bubble(kind, who, text) {
    return '<div class="wb-set-bubble is-' + kind + '"><span class="wb-set-who">' + esc(who) + '</span>'
      + '<span class="wb-set-msg">' + esc(text) + '</span></div>';
  }

  function saveConfig() {
    if (!caps().llm) { setStatus('⚠ ' + T('setLockedNotice')); return; }
    var cfg = readForm();
    if (!cfg.base_url || !cfg.api_key || !cfg.model) { setStatus('⚠ ' + T('setReqRequired')); return; }
    try { localStorage.setItem(lsKey(), JSON.stringify(cfg)); } catch (e) {}
    setStatus('✓ ' + T('setSaved'));
    notifyStatus();
  }
  function clearConfig() {
    if (!caps().llm) { setStatus('⚠ ' + T('setLockedNotice')); return; }
    try { localStorage.removeItem(lsKey()); } catch (e) {}
    ['llmBaseUrl', 'llmApiKey', 'llmModel', 'llmSys'].forEach(function (id) { if (el(id)) el(id).value = ''; });
    if (el('llmTemp')) el('llmTemp').value = '0.3';
    if (el('llmFormat')) el('llmFormat').value = 'openai';
    setStatus('✓ ' + T('setCleared'));
    notifyStatus();
  }

  function setSrcStatus(txt) { var s = el('srcStatus'); if (s) s.textContent = txt; }
  function saveSourceKeysFromForm() {
    if (!(caps().sourceKeys || []).length) { setSrcStatus('⚠ ' + T('setSrcLockedNotice')); return; }
    var merged = loadSourceKeys();
    (caps().sourceKeys || []).forEach(function (s) {
      var env = s.env || '';
      if (!env) return;
      var node = el(srcInputId(env));
      if (!node) return;
      var v = (node.value || '').trim();
      if (v) merged[env] = v;                 /* 有值才写；留空不动旧值（避免误清空） */
      var st = el(srcInputId(env) + '_st');
      if (st) st.textContent = T(v ? 'setSrcStatusOn' : (merged[env] ? 'setSrcStatusOn' : 'setSrcStatusOff'));
    });
    saveSourceKeys(merged);
    setSrcStatus('✓ ' + T('setSrcSaved'));
  }
  function clearSourceKeysFromForm() {
    if (!(caps().sourceKeys || []).length) { setSrcStatus('⚠ ' + T('setSrcLockedNotice')); return; }
    saveSourceKeys({});
    (caps().sourceKeys || []).forEach(function (s) {
      var env = s.env || '';
      var node = el(srcInputId(env));
      if (node) node.value = '';
      var st = el(srcInputId(env) + '_st');
      if (st) st.textContent = T('setSrcStatusOff');
    });
    setSrcStatus('✓ ' + T('setSrcCleared'));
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
    var probe = caps().llmProbe;
    if (!probe) return;  /* llmProbe=null：能力降级，按钮本就不渲染，此处防御 */
    var c = effectiveCfg();
    if (!isValid(c)) { setStatus('⚠ ' + T('setReqRequired')); return; }
    setStatus(T('setTesting'));
    fetch(probe, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ llm_config: c, messages: [{ role: 'user', content: 'ping' }] })
    }).then(function (r) { return r.json(); }).then(function (j) {
      setStatus(j.ok ? ('✓ ' + T('setTestOk')) : ('✗ ' + T('setTestFail') + (j.error || '')));
    }).catch(function (e) { setStatus('✗ ' + T('setTestFail') + e.message); });
  }
  function sendChat() {
    var probe = caps().llmProbe;
    if (!probe) return;  /* 能力降级防御 */
    var c = effectiveCfg();
    var inp = el('llmChatInput'), log = el('llmChatLog');
    if (!inp || !log) return;
    var q = (inp.value || '').trim();
    if (!q) { log.innerHTML = '<div class="wb-err">' + esc(T('setChatEmpty')) + '</div>'; return; }
    if (!isValid(c)) { log.innerHTML = '<div class="wb-err">' + esc(T('setNoConfig')) + '</div>'; return; }
    log.innerHTML += bubble('you', T('setChatYou'), q);
    inp.value = '';
    fetch(probe, {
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

  /* 控制台「优先用我的大模型」状态行已于 2026-11-16 废止（§27.13 用户模型自动生效）：
     保留空实现，兼容旧叶子残留的 wbRefreshLlmPreferStatus() 调用，避免 ReferenceError。 */
  function refreshPreferStatus() {}

  function bind() {
    var on = function (id, fn) { var n = el(id); if (n) n.addEventListener('click', fn); };
    on('llmSaveBtn', saveConfig);
    on('llmTestBtn', testLlm);
    on('llmClearBtn', clearConfig);
    on('llmSendBtn', sendChat);
    on('srcSaveBtn', saveSourceKeysFromForm);
    on('srcClearBtn', clearSourceKeysFromForm);
    /* Base URL 含 anthropic / claude 时自动切到 Anthropic 格式（只升不降，不覆盖用户显式选择）：
       格式选错是最常见的失败原因（404/401），且报错信息不会直接指出是格式问题。 */
    var bu = el('llmBaseUrl');
    if (bu) bu.addEventListener('blur', function () {
      var v = (bu.value || '').toLowerCase();
      var sel = el('llmFormat');
      if (!sel || sel.value === 'anthropic') return;
      if (v.indexOf('anthropic') >= 0 || v.indexOf('claude') >= 0) sel.value = 'anthropic';
    });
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
    if (opts.sources) state.sources = opts.sources;   /* §27.13 数据源凭据清单（旧名兼容） */
    /* v2 能力声明：显式 caps > sources 旧名拼装 > #wb-config 内嵌 > 保守默认 */
    var explicitCaps = opts.caps || null;
    if (!explicitCaps && opts.sources) {
      explicitCaps = { sourceKeys: opts.sources, commonSwitches: opts.commonSwitches === true };
    }
    state.caps = resolveCaps(explicitCaps);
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
    /* 数据源未保存输入快照（语言切换不得丢失，§27.13） */
    var srcSnap = {};
    (caps().sourceKeys || []).forEach(function (s) {
      var env = s.env || ''; var node = env ? el(srcInputId(env)) : null;
      if (node) srcSnap[env] = node.value;
    });
    var hadSrcForm = !!el('srcSaveBtn');
    host.innerHTML = render();
    if (hadForm) {
      fillForm(snapshot);
    } else {
      fillForm(loadConfig());
    }
    if (hadSrcForm) {
      (caps().sourceKeys || []).forEach(function (s) {
        var env = s.env || ''; var node = env ? el(srcInputId(env)) : null;
        if (node && srcSnap[env] != null) {
          node.value = srcSnap[env];
          var st = el(srcInputId(env) + '_st');
          if (st) { var has = !!node.value.trim(); st.textContent = T(has ? 'setSrcStatusOn' : 'setSrcStatusOff'); }
        }
      });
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
  /* 数据源凭据：叶子取此值拼进检索请求 body（与 llm_config 注入同构，§29.13） */
  window.wbCollectSourceKeys = collectSourceKeys;
  /* 控制台「配置即生效」需在进入设置页前就解析 skill；叶子可显式声明，缺省由 skillId() 兜底解析 */
  window.wbSetLlmSkill = function (s) { state.skill = s || ''; };

  return {
    init: init, render: render, bind: bind, rerender: rerender,
    loadConfig: loadConfig, isValid: isValid, refreshPreferStatus: refreshPreferStatus,
    collectSourceKeys: collectSourceKeys, loadSourceKeys: loadSourceKeys,
    setSkill: function (s) { state.skill = s || ''; },
    setSources: function (list) {
      state.sources = list || [];
      /* 兼容：设置 sources 后同步进 caps，使后续 render 能渲染凭据卡 */
      if (state.caps) state.caps.sourceKeys = state.sources;
    },
    sysOptsMount: function () { return el('wb-sys-opts-mount'); },
    _dict: I18N
  };
})();

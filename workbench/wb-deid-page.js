/*! wb-deid-page.js · B 档工作台「敏感信息屏蔽」完整子页面（单一真源 · ct-base）
 * §27 统一规范（2026-11-12 二次裁定）：所有 tier=B 工作台必须包含本子页面，
 * 视图 id=deid，位于视图列表最后或倒数第二（运行历史之上）。
 * 由 ct-datacheck/workbench/workbench.html 的实现（796-1020 行）移植组件化，
 * 三页（ct-sdtm / ct-adam / ct-datacheck）外链本文件，禁止页面级拷贝。
 *
 * 接口：
 *   WBDeidPage.render()  -> HTML 字符串（页面 switchView 时 innerHTML 进容器）
 *   WBDeidPage.bind()    -> 绑定编辑/导入/导出/清空/隐私开关与 ct-ctx 同步
 *   WBDeidPage.termsLocal() -> 本地词表文本（页面运行时脱敏管道复用）
 *   WBDeidPage.flags()   -> 隐私层开关（读 wb-capabilities.js；短期全开）
 * 2026-11-21：能力声明驱动——flags() 取自 WBCapabilities，隐私面板不再恒灰置；
 *   用户偏好存 localStorage（wb.dc.deidPrivacy / wb.dc.deidDateShift），与授权分离。
 * 语言：render 时读 window.WB_LANG（各页已同步），默认 zh。
 * 词表存储：localStorage 'wb.dc.deidTerms' + ct-ctx 'deid:terms'（时间戳最新者胜），
 * 三页共用同一键 —— 一处设置，全部生效。
 * 依赖：ct-ctx-sdk.js（window.CTX，可选，不可达时退化为纯本地）；
 *       WBDEID.parseTerms（wb-deid.js 或页面内嵌，组件内置同口径 fallback）。 */
window.WBDeidPage = (function () {
  'use strict';
  var LS_KEY = 'wb.dc.deidTerms', LS_TS = 'wb.dc.deidTermsTs';

  /* ---- 双语文案（§27.1 定稿口径；改动须同步 ct-base/references/workbench_ui.md §27.7） ---- */
  var I18N = {
    zh: {
      deidTitle: '敏感信息屏蔽',
      deidPageSub: '本页的功能是强制对用户上传的所有文档 / 数据信息立即做敏感信息的脱敏处理，最终上传/外发处理的信息均为脱敏后信息。具体分两部分：\n① 商业敏感信息屏蔽——通过敏感词表集中管理，经共享上下文在各ct技能间自动复用。敏感词对照表仅存于本机浏览器、绝不随数据上传；\n② 个人隐私脱敏（受试者伪名化 / 日期偏移等）——已启用，可按项目需要关闭。\n* 脱敏后的文档／资料在本地处理完毕后，下载时会自动反脱敏（把占位符还原为原始敏感信息），因此你最终拿到的是「含敏感信息的处理结果文件」——在确保敏感信息全程不外传的前提下，最大程度方便你直接使用。',
      deidSecCommTitle: '敏感信息屏蔽（商业敏感信息）',
      deidMapTitle: '占位符对照（每一条敏感词对应唯一占位符，反脱敏据此无歧义还原）',
      deidMapCat: '类别', deidMapTerm: '敏感词', deidMapPh: '脱敏占位符', deidMapEmpty: '（保存词表后显示各词对应的占位符）',
      deidSecCommSub: '屏蔽商业敏感信息（试验药物、申办方、机构/医院等），词表驱动、占位符跨列一致；运行时对上传数据自动应用，结果返回后按本机对照表映射回原文。',
      deidSharedNote: '🔗 CT 系列技能通用：本词表为全部 CT 系列工作台共享——一处设置，全部生效。在任一 CT 工作台修改后，其它工作台自动同步复用（经共享上下文，同设备同浏览器）。',
      deidTermsLabel: '敏感词表（每行一条，支持 分类:词 或 分类,词，如 试验药物:pembrolizumab / 药物,pembrolizumab；中英文分类均可；也可从 Excel/CSV 文件导入）',
      deidTermsPh: '—— 示例（每行一条，分类与词用「:」或「,」分隔）——\n试验药物:pembrolizumab\n公司/申办方,Acme Pharma\n机构/医院:协和医院\n（也可直接从 Excel / CSV 文件导入，两列＝分类,词；单列＝每行一个词）',
      deidPrivacyToggle: '受试者／站点伪名化（USUBJID→S-0001）',
      deidDateShiftToggle: '日期偏移（全研究统一平移，保序）',
      deidPrivacyNote: '隐私层按所选档位／开关启用：出站数据为脱敏值，原值留在本机映射表，下载结果时自动反脱敏还原。',
      /* 2026-11-22 档位预设统一入口（单一真源在 page 内置字典，T() 从这里取） */
      deidPresetTitle: '脱敏档位（统一入口）',
      deidPresetSub: '选择一个档位一次性设定下面各项；也可在「自定义」下逐项开关。档位仅决定本机脱敏强度，开关状态只存本机浏览器。',
      deidPresetSafeHarbor: '安全港 · HIPAA 18 类全量',
      deidPresetExpert: '专家判定 · 保留统计粒度',
      deidPresetMinimal: '最小层 · 仅伪名化+日期偏移',
      deidPresetCustom: '自定义 · 逐项选择',
      deidPresetNone: '（未选择档位，沿用逐项开关）',
      deidAgeGeneralize: '年龄泛化（AGE ≥90 → >=90）',
      deidGeoCoarsen: '地理降级（国家→大区、邮编留前 3 位）',
      deidPhiDeep: '自由文本 PHI 深度清洗（姓名/住址/证件/账号等）',
      deidBirthYearOnly: '出生日期只留年（BRTHDTC → YYYY）',
      deidPersonName: '研究者/中心名称伪名化（INVNAM → PERS-NNN）',
      deidHipaaFull: 'HIPAA 18 类全量标识符清洗',
      deidQuasiGeneralize: '准标识符泛化（SEX/RACE/ETHNIC 稀有类→OTHER）',
      deidAnalysisRiskNote: '警告：年龄等字段一旦脱敏，依赖这些字段的分析与统计结果必然出错——请在解读结果时注意。',
      deidOptDisabled: '（当前环境未开放此能力）',
      deidBtnImport: '导入 Excel / CSV', deidImportOk: '已导入 {n} 条词条', deidImportEmpty: '文件中没有可识别的词条',
      deidImportFail: '导入失败：{msg}',
      deidStatNone: '词表为空——出域强制闸门将阻断所有上传文档的外发请求（本机 127.0.0.1 工作台不受影响）',
      deidStatTotal: '共 {n} 条',
      deidSavedLocal: '本地已保存', deidSyncOk: '已同步到共享上下文（各工作台可复用）', deidSyncFail: '共享层不可达——仅本机保存',
      deidBtnSave: '保存并同步', deidBtnExport: '导出词表', deidBtnClear: '清空', deidClearConfirm: '再次点击确认清空',
      deidRestoredShared: '已从共享上下文恢复词表（CT 系列工作台的最新版本）',
      deidSecPrivTitle: '个人隐私层（受试者个人信息）',
      deidSecPrivSub: '面向受试者个人信息的保护层，已启用，可按需关闭；开关状态仅存于本机浏览器。',
      /* ---- 商业敏感扫描面板（§27.8 特征库；2026-11-14 由 ct-protocol 原型上收内联） ---- */
      scanTitle: '扫描文档，自动发现商业敏感词',
      scanNote: '可上传 Word（.docx）/ PowerPoint（.pptx）/ Markdown / 纯文本，或直接粘贴文本；**全程在本机浏览器内解析与匹配，文档不上传、不外传**。扫描有两条来源：① 按上方词表逐词命中；② 用内置特征库自动识别尚未登记的公司 / 申办方、机构 / 医院、方案 / 项目编号、药物代号。命中项列在下方，核对后可一键加入上方词表。',
      scanPickBtn: '上传文档扫描', scanPasteBtn: '粘贴文本扫描',
      scanDropHint: '也可把 Word / PowerPoint / 文本文件直接拖到这里',
      scanRunPaste: '扫描这段文本',
      scanPastePh: '在此粘贴文档纯文本（适用于 PDF 等无法直接解析的格式）……',
      scanRunning: '扫描中…',
      scanEmpty: '未发现商业敏感信息。如有特定词语需要屏蔽，可先在上方词表加入后再扫描。',
      scanDone: '扫描完成 —— 以下为商业敏感信息命中结果（不含原文），请勾选需处理的项目：',
      scanCountComm: '词表命中', scanCountAuto: '特征库自动识别（公司 / 机构 / 编号）',
      scanColHandle: '处理', scanColCat: '类别', scanColVal: '命中内容', scanColCount: '次数',
      scanSelectAll: '全选本组',
      scanSummary: '共命中 {n} 项 —— 词表 {a} 项 · 特征库 {b} 项。勾选后可加入词表，或生成脱敏预览。',
      scanTruncated: '（每类最多显示 {n} 条，其余已省略）',
      scanAdd: '加入敏感词表', scanMask: '生成脱敏预览',
      scanReport: '导出扫描报告', scanDownload: '下载脱敏副本',
      scanAdded: '已把 {n} 条加入上方敏感词表。',
      scanMaskHint: '下方为脱敏预览（勾选的商业敏感词按词表占位符替换）。',
      scanPdf: 'PDF 暂不支持直接解析——请另存为 .docx / .txt 后上传，或用「粘贴文本扫描」。',
      scanLegacy: '旧版二进制格式（.doc / .ppt）无法在浏览器内解析——请另存为 .docx / .pptx 后上传，或用「粘贴文本扫描」。',
      scanNoDecompress: '当前浏览器不支持本地解压（DecompressionStream），请升级浏览器或用「粘贴文本扫描」。',
      scanBadZip: '文件结构异常，无法在本地解析（若为加密或受保护的文档，请先解除保护再上传）。',
      scanUnsupported: '该文件类型无法在浏览器内直接解析，请改用文本格式或粘贴。',
      scanErr: '解析失败：{msg}', scanPickFirst: '请先选择文件或粘贴文本。',
      scanNoTermsBox: '未找到上方敏感词表文本框。',
      /* §28.16 脚本优先：下载副本时把双 sha256 登记进 ct-base 脱敏门（只传哈希，零正文出域）。 */
      gateReg: '脚本门登记：',
      gateRegOk: '已登记脱敏副本指纹（原文/副本 sha256），后续入库按白名单校验。',
      gateRegSkip: '未登记：粘贴文本无原文文件指纹，本副本不可直接入库；请用「上传文档扫描」后下载。',
      gateRegFail: '登记失败：{msg}（本副本仅本地下载，入库将被脚本门阻断）。',
      gateRegNoApi: '未登记：本工作台未启用脚本门登记接口（仅本地脱敏，不影响下载）。'
    },
    en: {
      deidTitle: 'Sensitive Information Masking',
      deidPageSub: 'This page mandatorily masks sensitive information in all uploaded documents / data immediately; only masked information is ever uploaded or sent out. It has two parts:\n\u2460 Commercially sensitive information masking \u2014 managed centrally via the sensitive term list and automatically shared across ct skills via the shared context; the sensitive-term mapping table stays in this browser only and never travels with the data.\n\u2461 Personal privacy masking (subject pseudonymization / date shift, etc.) \u2014 enabled and can be turned off as needed.\nIn addition, once the de-identified document/data is processed locally, downloading automatically reverses the masking (restores placeholders back to the original sensitive terms), so you receive the final processed file WITH the sensitive information \u2014 maximum convenience while ensuring the sensitive data never leaves your device.',
      deidSecCommTitle: 'Sensitive information masking (commercially sensitive information)',
      deidMapTitle: 'Placeholder mapping (each sensitive term has a unique placeholder; reversal restores it unambiguously)',
      deidMapCat: 'Category', deidMapTerm: 'Sensitive term', deidMapPh: 'Placeholder', deidMapEmpty: '(placeholders appear once the list is saved)',
      deidSecCommSub: 'Masks commercially sensitive information (trial drug, sponsor, institution/site), term-list driven with consistent placeholders; applied automatically to uploaded data at runtime, and findings are mapped back to the original wording via the mapping table kept in this browser.',
      deidSharedNote: '🔗 Shared across all CT-series skills: one setting applies everywhere. Edit the term list in any CT workbench and the others pick it up automatically (via the shared context, same device & browser).',
      deidTermsLabel: 'Sensitive term list (one per line; category and term separated by \':\' or \',\', e.g. DRUG:pembrolizumab / Drug,pembrolizumab; Chinese categories accepted; can also be imported from an Excel/CSV file)',
      deidTermsPh: '\u2014 Example (one per line; category and term separated by \':\' or \',\') \u2014\nDRUG:pembrolizumab\nSPONSOR,Acme Pharma\nSITE:General Hospital\n(or import directly from an Excel/CSV file: two columns = category,term; single column = one term per row)',
      deidPrivacyToggle: 'Subject / site pseudonymization (USUBJID \u2192 S-0001)',
      deidDateShiftToggle: 'Date shift (uniform offset across the study, order-preserving)',
      deidPrivacyNote: 'The privacy layer applies the selected preset/switches: outbound data is desensitized, originals stay in the local mapping table, and results are automatically restored on download.',
      /* 2026-11-22 preset entry (single source: page inline dict, read by T()) */
      deidPresetTitle: 'De-identification preset (single entry)',
      deidPresetSub: 'Pick one preset to set all options below at once; or choose Custom and toggle each. Presets only set local masking strength; toggle states stay in this browser.',
      deidPresetSafeHarbor: 'Safe Harbor - all 18 HIPAA identifiers',
      deidPresetExpert: 'Expert Determination - keep statistical granularity',
      deidPresetMinimal: 'Minimal - pseudonymization + date shift only',
      deidPresetCustom: 'Custom - pick each option',
      deidPresetNone: '(no preset selected; per-item toggles apply)',
      deidAgeGeneralize: 'Age generalization (AGE >=90 -> >=90)',
      deidGeoCoarsen: 'Geographic coarsening (country -> region, ZIP first 3 digits)',
      deidPhiDeep: 'Free-text PHI deep scrub (names/addresses/IDs/accounts)',
      deidBirthYearOnly: 'Birth date year only (BRTHDTC -> YYYY)',
      deidPersonName: 'Investigator/site name pseudonymization (INVNAM -> PERS-NNN)',
      deidHipaaFull: 'HIPAA all 18 identifier scrubbing',
      deidQuasiGeneralize: 'Quasi-identifier generalization (SEX/RACE/ETHNIC rare -> OTHER)',
      deidAnalysisRiskNote: 'Warning: once fields such as age are desensitized, any analysis or statistics that rely on them will be wrong - take this into account when interpreting the results.',
      deidOptDisabled: '(This capability is not enabled in this environment)',
      deidBtnImport: 'Import Excel / CSV', deidImportOk: 'Imported {n} terms', deidImportEmpty: 'No recognizable terms in the file',
      deidImportFail: 'Import failed: {msg}',
      deidStatNone: 'Term list is empty \u2014 the outbound gate blocks all outbound upload requests (the local 127.0.0.1 workbench is unaffected)',
      deidStatTotal: '{n} terms total',
      deidSavedLocal: 'Saved locally', deidSyncOk: 'Synced to shared context (reusable across workbenches)', deidSyncFail: 'Shared store unreachable \u2014 saved on this device only',
      deidBtnSave: 'Save & sync', deidBtnExport: 'Export terms', deidBtnClear: 'Clear', deidClearConfirm: 'Click again to confirm',
      deidRestoredShared: 'Term list restored from shared context (latest version from CT workbenches)',
      deidSecPrivTitle: 'Personal privacy layer (subject-level information)',
      deidSecPrivSub: 'A protection layer for subject-level personal information, enabled and can be turned off as needed; the toggle state is stored in this browser only.',
      /* ---- commercial scan panel (§27.8 pattern library; inlined 2026-11-14) ---- */
      scanTitle: 'Scan a document to discover commercially sensitive terms',
      scanNote: 'Upload Word (.docx) / PowerPoint (.pptx) / Markdown / plain text, or paste text directly; **everything is parsed and matched inside this browser — nothing is uploaded or sent out**. Two sources are scanned: \u2460 every term in the list above; \u2461 a built-in pattern library that auto-detects company / sponsor, institution / hospital, study / project codes and drug codes not yet registered. Hits are listed below; review them and add to the list above in one click.',
      scanPickBtn: 'Upload & scan', scanPasteBtn: 'Paste & scan',
      scanDropHint: 'Or drag a Word / PowerPoint / text file right here',
      scanRunPaste: 'Scan this text',
      scanPastePh: 'Paste the document plain text here (for PDF etc. that cannot be parsed directly)\u2026',
      scanRunning: 'Scanning\u2026',
      scanEmpty: 'No commercial sensitive information found. To mask specific words, add them to the term list above first.',
      scanDone: 'Scan complete \u2014 commercial hits below (no source text). Tick items to handle:',
      scanCountComm: 'Term-list hits', scanCountAuto: 'Auto-detected by pattern library (company / site / code)',
      scanColHandle: 'Handle', scanColCat: 'Category', scanColVal: 'Hit content', scanColCount: 'Count',
      scanSelectAll: 'Select all in group',
      scanSummary: '{n} hits in total \u2014 {a} from the term list \u00b7 {b} auto-detected. Tick items to add them to the list or produce a masked preview.',
      scanTruncated: '(showing up to {n} per category; the rest are omitted)',
      scanAdd: 'Add to term list', scanMask: 'Masked preview',
      scanReport: 'Export report', scanDownload: 'Download redacted copy',
      scanAdded: 'Added {n} terms to the term list above.',
      scanMaskHint: 'Masked preview below (checked commercial terms \u2192 list placeholders).',
      scanPdf: 'PDF cannot be parsed directly \u2014 save as .docx/.txt or use "Paste & scan".',
      scanLegacy: 'Legacy binary formats (.doc / .ppt) cannot be parsed in the browser \u2014 save as .docx / .pptx, or use "Paste & scan".',
      scanNoDecompress: 'This browser lacks local decompression (DecompressionStream); please upgrade it or use "Paste & scan".',
      scanBadZip: 'Malformed file structure, cannot parse locally (if the document is encrypted or protected, remove protection first).',
      scanUnsupported: 'This file type cannot be parsed in the browser; use a text format or paste it.',
      scanErr: 'Parse failed: {msg}', scanPickFirst: 'Please choose a file or paste text first.',
      scanNoTermsBox: 'Term-list textbox not found above.',
      /* §28.16 script-gate first: register both sha256 on download (hashes only, no content leaves the browser). */
      gateReg: 'Script gate: ',
      gateRegOk: 'Redacted copy fingerprint registered (original/copy sha256); later ingestion is whitelist-checked.',
      gateRegSkip: 'Not registered: pasted text has no source-file fingerprint; use "Upload & scan" then download.',
      gateRegFail: 'Registration failed: {msg} (local download only; ingestion will be blocked by the script gate).',
      gateRegNoApi: 'Not registered: this workbench has no script-gate registration endpoint (local masking only; download unaffected).'
    }
  };

  function lang() { return (window.WB_LANG === 'en') ? 'en' : 'zh'; }
  function T(k) { var d = I18N[lang()] || I18N.zh; return d[k] !== undefined ? d[k] : (I18N.zh[k] || k); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function parseTerms(text) {
    if (window.WBDEID && typeof window.WBDEID.parseTerms === 'function') return window.WBDEID.parseTerms(text);
    return (text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
    /* 分隔符容错：中英文冒号 `:` `：` 与中英文逗号 `,` `，` 均视为分类/词分界（2026-11-16 裁定）。 */
      var m = l.match(/^(.+?)[:：,，](.+)$/);
      return m ? { t: m[2].trim(), code: m[1].trim() } : { t: l, code: '' };
    }).filter(function (x) { return x.t; });
  }

  /* ---- 词表存取（三页共用同一 localStorage 键） ---- */
  function termsLocal() { try { return localStorage.getItem(LS_KEY) || ''; } catch (e) { return ''; } }
  function termsLocalSave(t) { try { localStorage.setItem(LS_KEY, t); } catch (e) { } }
  /* ---- 能力（授权）+ 用户偏好（localStorage）：能力为上限，偏好为实际值 ----
   * 能力来自 wb-capabilities.js（L2 声明）；偏好存本机（L3），二者分离。
   * 能力未开放时即使偏好为开也强制关；无 WBCapabilities 时 fail-safe 恒关。 */
  var LS_PRIV = 'wb.dc.deidPrivacy', LS_SHIFT = 'wb.dc.deidDateShift';
  /* 2026-11-22 档位预设 + 7 项开关的偏好键（与 wb-capabilities.js 能力位一一对应） */
  var EXTRA_KEYS = ['preset','ageGeneralize','geoCoarsen','phiDeepScrub',
                    'birthYearOnly','personNameMask','hipaaFull','quasiGeneralize'];
  var LS_EXTRA = {
    preset: 'wb.dc.deidPreset', ageGeneralize: 'wb.dc.deidAgeGeneralize',
    geoCoarsen: 'wb.dc.deidGeoCoarsen', phiDeepScrub: 'wb.dc.deidPhiDeepScrub',
    birthYearOnly: 'wb.dc.deidBirthYearOnly', personNameMask: 'wb.dc.deidPersonNameMask',
    hipaaFull: 'wb.dc.deidHipaaFull', quasiGeneralize: 'wb.dc.deidQuasiGeneralize'
  };
  function pref(key, dflt) {
    try { var v = localStorage.getItem(key); return v == null ? dflt : v === '1'; }
    catch (e) { return dflt; }
  }
  function prefSave(key, val) { try { localStorage.setItem(key, val ? '1' : '0'); } catch (e) { } }
  function prefStr(key, dflt) { try { return localStorage.getItem(key) || dflt; } catch (e) { return dflt; } }
  function prefStrSave(key, val) { try { localStorage.setItem(key, val || ''); } catch (e) { } }
  function caps() {
    return window.WBCapabilities
      ? window.WBCapabilities.flags()   // 2026-11-22：直接取能力件全量 flags（含 8 新位）
      : { privacy: false, dateShift: false, preset: false, ageGeneralize: false,
          geoCoarsen: false, phiDeepScrub: false, birthYearOnly: false,
          personNameMask: false, hipaaFull: false, quasiGeneralize: false };  // 能力件缺失 → fail-safe 恒关
  }
  function flags() {
    var c = caps(), f = {
      privacy: c.privacy && pref(LS_PRIV, true),       // 短期默认开（能力开放）
      dateShift: c.dateShift && pref(LS_SHIFT, true),
      preset: c.preset ? prefStr(LS_EXTRA.preset, '') : ''
    };
    EXTRA_KEYS.forEach(function (k) {
      if (k === 'preset') return;
      f[k] = !!c[k] && pref(LS_EXTRA[k], false);   // 7 项新增能力默认关，用户按需开启
    });
    return f;
  }
  function setPref(which, val) {
    if (which === 'privacy') prefSave(LS_PRIV, !!val);
    else if (which === 'dateShift') prefSave(LS_SHIFT, !!val);
    else if (which === 'preset') prefStrSave(LS_EXTRA.preset, val || '');
    else if (LS_EXTRA[which]) prefSave(LS_EXTRA[which], !!val);
  }
  /* 与 WBDeid._alloc 同口径的兜底分配（wb-deid.js 未加载时仍能显示对照）。
     正常路径优先用 window.WBDeid.previewMap，保证与实际脱敏编号完全一致。 */
  var MAP_LABEL = {
    DRUG: '药物', SPONSOR: '公司', SITE: '机构', STUDY: '方案', PERSON: '研究者', SENS: '敏感词',
    '试验药物': '药物', '药物': '药物', '公司/申办方': '公司', '公司': '公司', '申办方': '公司',
    '机构/医院': '机构', '机构': '机构', '医院': '机构', '方案/项目': '方案', '方案': '方案', '研究者': '研究者'
  };
  function fallbackPreview(terms) {
    var counters = {}, used = {}, out = [];
    terms.forEach(function (it) {
      if (!it.t || out.some(function (x) { return x.term === it.t; })) return;
      var label = MAP_LABEL[it.code || ''] || (it.code ? String(it.code) : '敏感词');
      var n = (counters[label] || 0) + 1, ph = '[' + label + n + ']';
      while (used[ph]) { n++; ph = '[' + label + n + ']'; }
      used[ph] = 1; counters[label] = n;
      out.push({ term: it.t, category: it.code || '', placeholder: ph });
    });
    return out;
  }
  function mappingHtml(terms) {
    var rows = (window.WBDeid && typeof window.WBDeid.previewMap === 'function')
      ? window.WBDeid.previewMap(terms) : fallbackPreview(terms);
    var head = '<div class="wb-deid-map-hd">' + esc(T('deidMapTitle')) + '</div>';
    if (!rows.length) return head + '<div class="wb-deid-map-empty">' + esc(T('deidMapEmpty')) + '</div>';
    var body = rows.map(function (r) {
      return '<div class="wb-deid-map-row"><span class="wb-deid-map-cat">' + esc(r.category || '\u2014') + '</span>'
        + '<span class="wb-deid-map-term">' + esc(r.term) + '</span>'
        + '<span class="wb-deid-map-arrow">\u2192</span>'
        + '<code class="wb-deid-map-ph">' + esc(r.placeholder) + '</code></div>';
    }).join('');
    return head + '<div class="wb-deid-map-cols"><span>' + esc(T('deidMapCat')) + '</span><span>' + esc(T('deidMapTerm'))
      + '</span><span></span><span>' + esc(T('deidMapPh')) + '</span></div>' + body;
  }
  function statsHtml(text) {
    var terms = parseTerms(text);
    if (!terms.length) return '<span class="wb-deid-stats-empty">' + esc(T('deidStatNone')) + '</span>';
    var by = {}; terms.forEach(function (x) { var k = x.code || '\u2014'; by[k] = (by[k] || 0) + 1; });
    var chips = Object.keys(by).sort().map(function (k) {
      return '<span class="wb-deid-chip"><b>' + esc(k) + '</b><i>\u00d7' + by[k] + '</i></span>';
    }).join('');
    return '<div class="wb-deid-statline">' + chips
      + '<span class="wb-deid-total">' + esc(T('deidStatTotal').replace('{n}', terms.length)) + '</span></div>'
      + '<div class="wb-deid-map">' + mappingHtml(terms) + '</div>';
  }

  /* ---- hero 文案结构化解构 ----
     定稿文案 deidPageSub 以本字典为单一真源（§27.7）：2026-11-22 按用户指示将中文末尾「此外，」改为「* 」；首行=总述，
     以 ①② 开头的行=两条要点（破折号前为小标题、后为说明），其余=末尾补充说明。
     纯结构拆分，不增删任何字符，中英同一套规则。 */
  function splitSub() {
    var raw = String(T('deidPageSub') || '');
    var lines = raw.split('\n'), out = { lead: (lines[0] || '').trim(), points: [], tip: '' };
    for (var i = 1; i < lines.length; i++) {
      var s = (lines[i] || '').trim(); if (!s) continue;
      var m = s.match(/^([\u2460-\u2463])\s*(.*)$/);
      if (m) {
        var parts = m[2].split(/\s*(?:\u2014\u2014|\u2014|--)\s*/);
        out.points.push({
          n: m[1], title: (parts[0] || '').trim(), desc: parts.slice(1).join(' \u2014 ').trim(),
          off: m[1] !== '\u2460'
        });
      } else { out.tip += (out.tip ? ' ' : '') + s; }
    }
    return out;
  }

  /* 文案里若带 🔗/🔒 之类前缀符号，渲染时去掉——图标统一用内联 SVG（§4.6-4 禁 emoji 当图标），
     否则会出现「emoji + SVG」两个图标并排。文案本体不改，保持 §27.7 单一真源。 */
  function stripEmoji(s) {
    return String(s == null ? '' : s).replace(/^[\u{1F300}-\u{1FAFF}\u{2190}-\u{27BF}\uFE0F]+\s*/u, '');
  }

  /* ---- 内联图标（§4.6-4：禁 emoji，图标一律内联 SVG） ---- */
  var SVG = {
    shield: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5.2c0 4.3-2.9 8-7 9.3-4.1-1.3-7-5-7-9.3V6l7-3z"/><path d="M9 12l2 2 4-4"/></svg>',
    link: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 007 0l2-2a5 5 0 00-7-7l-1 1"/><path d="M14 11a5 5 0 00-7 0l-2 2a5 5 0 007 7l1-1"/></svg>',
    undo: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8v5h5"/><path d="M3.5 13a8.5 8.5 0 108.5-8.5"/></svg>'
  };

  /* ---- 渲染（板块定稿见 §27.7；① 商业敏感词表可用 / ② 隐私层由能力声明决定可用或灰置预告） ----
     视觉层次：hero 说明卡（标题 / 总述 / ①②两条要点 / 反脱敏提示）→ 板块① 面板 → 板块② 隐私面板（能力开放则可用）。
     样式全部落在 tokens.css 的 .wb-deid 命名空间（§27.10），组件内不写内联色值。 */
  function render() {
    var d = splitSub();
    var pts = d.points.map(function (p) {
      return '<li' + (p.off ? ' class="off"' : '') + '><span class="wb-deid-num">' + esc(p.n) + '</span><div>'
        + '<div class="wb-deid-pt">' + esc(p.title) + '</div>'
        + (p.desc ? '<div class="wb-deid-pd">' + esc(p.desc) + '</div>' : '') + '</div></li>';
    }).join('');

    return '<div class="wb-deid">'
      /* ① hero 说明段 */
      + '<header class="wb-page-hero">'
      + '<div class="wb-page-hero-hd"><span class="wb-page-hero-ic">' + SVG.shield + '</span>'
      + '<h2>' + esc(T('deidTitle')) + '</h2></div>'
      + (d.lead ? '<p class="wb-page-hero-lead">' + esc(d.lead) + '</p>' : '')
      + (pts ? '<ul class="wb-deid-points">' + pts + '</ul>' : '')
      + (d.tip ? '<div class="wb-deid-tip"><span class="wb-deid-ic sm">' + SVG.undo + '</span><p>' + esc(d.tip) + '</p></div>' : '')
      + '</header>'
      /* ② 板块一：商业敏感信息 */
      + '<section class="wb-panel">'
      + '<header class="wb-panel-hd"><h3>' + esc(T('deidSecCommTitle')) + '</h3></header>'
      + '<div class="wb-panel-bd">'
      + '<p class="wb-deid-sub">' + esc(T('deidSecCommSub')) + '</p>'
      + '<div class="wb-deid-note"><span class="wb-deid-ic sm">' + SVG.link + '</span><p>' + esc(stripEmoji(T('deidSharedNote'))) + '</p></div>'
      + '<div class="wb-deid-field">'
      + '<label class="wb-deid-label" for="deidTermsFull">' + esc(T('deidTermsLabel')) + '</label>'
      + '<textarea class="wb-deid-ta" id="deidTermsFull" spellcheck="false" placeholder="' + esc(T('deidTermsPh')) + '">' + esc(termsLocal()) + '</textarea>'
      + '<div class="wb-deid-foot"><div class="wb-deid-stats" id="deidStats">' + statsHtml(termsLocal()) + '</div>'
      + '<button class="wb-btn wb-btn-ghost" id="deidImportBtn">' + esc(T('deidBtnImport')) + '</button>'
      + '<input type="file" id="deidImportFile" accept=".xlsx,.csv,.txt" style="display:none" /></div>'
      + '</div>'
      + '<div class="wb-deid-actions">'
      + '<button class="wb-btn primary" id="deidSaveBtn">' + esc(T('deidBtnSave')) + '</button>'
      + '<button class="wb-btn wb-btn-ghost" id="deidExportBtn">' + esc(T('deidBtnExport')) + '</button>'
      + '<button class="wb-btn wb-btn-ghost wb-btn-danger" id="deidClearBtn">' + esc(T('deidBtnClear')) + '</button></div>'
      + '<div class="wb-deid-status" id="deidStatus" role="status" aria-live="polite"></div>'
      /* 板块①末尾：商业敏感扫描面板（§27.8 / §27.10，虚线分隔，不单开卡片） */
      + renderScan()
      + '</div></section>'
      /* ③ 板块二：个人隐私层（能力驱动：开放则可用、关闭则灰置预告；不再挂徽章） */
      + renderPrivacyPanel(T)
      + '</div>';
  }

  /* 隐私层板块：能力为上限（决定灰置/禁用），用户偏好决定勾选。
     2026-11-22：档位预设（统一入口）在最上，下面 9 个独立开关（原 2 + 新 7）。
     档位切换会联动各开关（见 bind 的 applyPreset）；自定义档位下逐项自由选择。 */
  var PRESET_ORDER = ['safe_harbor', 'expert_determination', 'minimal', 'custom'];
  var PRESET_I18N = {
    safe_harbor: 'deidPresetSafeHarbor', expert_determination: 'deidPresetExpert',
    minimal: 'deidPresetMinimal', custom: 'deidPresetCustom'
  };
  var EXTRA_SWITCHES = [
    { key: 'ageGeneralize',   id: 'deidAgeOpt',    i18n: 'deidAgeGeneralize' },
    { key: 'geoCoarsen',      id: 'deidGeoOpt',    i18n: 'deidGeoCoarsen' },
    { key: 'phiDeepScrub',    id: 'deidPhiDeepOpt',i18n: 'deidPhiDeep' },
    { key: 'birthYearOnly',   id: 'deidBirthYOpt', i18n: 'deidBirthYearOnly' },
    { key: 'personNameMask',  id: 'deidPersonOpt', i18n: 'deidPersonName' },
    { key: 'hipaaFull',       id: 'deidHipaaOpt',  i18n: 'deidHipaaFull' },
    { key: 'quasiGeneralize', id: 'deidQuasiOpt',  i18n: 'deidQuasiGeneralize' }
  ];
  function renderPrivacyPanel(T) {
    var c = caps(), f = flags();
    var anyOn = c.privacy || c.dateShift || c.preset ||
      EXTRA_SWITCHES.some(function (x) { return !!c[x.key]; });
    var hintOff = '<span class="wb-deid-hint"> ' + esc(T('deidOptDisabled')) + '</span>';
    function sw(id, label, capOn, checked) {
      return '<label class="wb-deid-switch"><input type="checkbox" id="' + id + '"' +
        (capOn ? '' : ' disabled') + (checked ? ' checked' : '') + ' />' +
        '<span>' + esc(label) + (capOn ? '' : hintOff) + '</span></label>';
    }
    /* 档位选择器 */
    var curPreset = f.preset || '';
    var presetOpts = PRESET_ORDER.map(function (k) {
      return '<option value="' + k + '"' + (curPreset === k ? ' selected' : '') + '>' +
        esc(T(PRESET_I18N[k]) || k) + '</option>';
    }).join('');
    var presetHtml = c.preset
      ? '<div class="wb-deid-field"><label class="wb-deid-label" for="deidPresetSel">' + esc(T('deidPresetTitle')) + '</label>'
        + '<select class="wb-deid-select" id="deidPresetSel"><option value="">' + esc(T('deidPresetNone')) + '</option>' + presetOpts + '</select>'
        + '<p class="wb-deid-sub">' + esc(T('deidPresetSub') || '') + '</p></div>'
      : '';
    /* 基础 2 开关 */
    var baseHtml = sw('deidPrivacyOpt', T('deidPrivacyToggle'), c.privacy, f.privacy)
      + sw('deidDateShiftOpt', T('deidDateShiftToggle') || '日期偏移（统一平移所有日期）', c.dateShift, f.dateShift);
    /* 新增 7 开关 */
    var extraHtml = EXTRA_SWITCHES.map(function (x) {
      return sw(x.id, T(x.i18n) || x.key, !!c[x.key], !!f[x.key]);
    }).join('');
    return '<section class="wb-panel' + (anyOn ? '' : ' is-off') + '" id="deidPrivPanel">'
      + '<header class="wb-panel-hd"><h3>' + esc(T('deidSecPrivTitle')) + '</h3></header>'
      + '<div class="wb-panel-bd">'
      + '<p class="wb-deid-sub">' + esc(T('deidSecPrivSub') || '') + '</p>'
      + presetHtml
      + baseHtml + extraHtml
      + '<p class="wb-deid-sub wb-deid-coverage">' + esc(T('deidPrivacyNote')) + '</p>'
      + '<p class="wb-deid-sub wb-deid-hint"><strong style="color:var(--wb-err-fg)">' + esc(T('deidAnalysisRiskNote') || '') + '</strong></p>'
      + '</div></section>';
  }

  /* ==========================================================================
   * 商业敏感扫描面板（§27.8 特征库 + §27.10 板块①末尾内联）
   * 2026-11-14：由 ct-protocol 原型 wb-deid-scan.js + 共享件 wb-scan-core.js 合并内联，
   *   单一真源收敛到本文件——组件是唯一被 15 个技能共同加载的 deid 实现，
   *   内联后各技能零改动即获得扫描能力，也不必在叶子 HTML 里补 script 标签。
   * 红线：本段零网络（不 fetch / 不 XHR / 不调 LLM），文档内容只在内存中解析与匹配；
   *   扫描结果只含「词条 + 类别 + 次数」，不含文档原文。
   * 范围：只做商业敏感（公司/申办方、机构/医院、方案/项目编号、药物代号），
   *   不做任何个人隐私（PII）识别——隐私层属板块②，本版本不提供。
   * ====================================================================== */

  function xmlText(s) {
    return String(s || '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(+d); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&amp;/g, '&');
  }
  var TS_TEXT_RE = /\.(txt|text|md|markdown|csv|tsv|json|xml|log|htm|html?|tex|rtf?)$/i;

  /* ---- 浏览器内 ZIP 读取（Word/PPT 都是 zip） ----
     两个历史坑（曾导致 Word 报 "Failed to fetch"）：
       ① 数据区起点必须用【本地文件头】自报的 name/extra 长度（lho+26 / lho+28）；
          中央目录的长度可能与之不同（Word 常在本地头附加时间戳），拿错就切到错误字节。
       ② 中央目录 +20 是「压缩后大小」、+24 是「原始大小」；喂解压流必须用前者。 */
  function unzip(buf) {
    var dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder('utf-8');
    var eocd = -1, lim = Math.max(0, u8.length - 66000);
    for (var i = u8.length - 22; i >= 0 && i >= lim; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error(T('scanBadZip'));
    var n = dv.getUint16(eocd + 10, true), cdOff = dv.getUint32(eocd + 16, true), p = cdOff, files = {};
    for (var j = 0; j < n; j++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true);
      var csize = dv.getUint32(p + 20, true);
      var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      var lho = dv.getUint32(p + 42, true);
      var name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      if (lho + 30 <= u8.length) {
        var lnl = dv.getUint16(lho + 26, true), lel = dv.getUint16(lho + 28, true);
        var offLocal = lho + 30 + lnl + lel, offCentral = lho + 30 + nl + el;
        files[name] = {
          offs: offLocal === offCentral ? [offLocal] : [offLocal, offCentral],
          csize: csize, usize: dv.getUint32(p + 24, true), method: method
        };
      }
      p += 46 + nl + el + cl;
    }
    return files;
  }
  function readEntry(buf, e) {
    var u8 = new Uint8Array(buf);
    var offs = (e.offs && e.offs.length) ? e.offs : [e.off];
    function attempt(i) {
      var off = offs[i], body = u8.subarray(off, off + e.csize);
      var next = function () {
        return (i + 1 < offs.length) ? attempt(i + 1) : Promise.reject(new Error(T('scanBadZip')));
      };
      if (!body.length) return next();
      if (e.method === 0) return Promise.resolve(body);
      if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error(T('scanNoDecompress')));
      var s = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(s).arrayBuffer().then(function (ab) { return new Uint8Array(ab); }, next);
    }
    return attempt(0);
  }
  function collectRuns(xml, tag) {
    var re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'g'), m, out = [];
    while ((m = re.exec(xml)) !== null) out.push(xmlText(m[1]));
    return out;
  }
  function parasText(xml, pTag, tTag) {
    var paras = xml.split(new RegExp('<' + pTag + '(?:\\s[^>]*)?>', 'i')), out = [];
    paras.forEach(function (pa) {
      var runs = collectRuns(pa, tTag).join('');
      if (runs) out.push(runs);
    });
    return out.join('\n');
  }
  function docxText(buf) {
    var files = unzip(buf), doc = files['word/document.xml'];
    if (!doc) return Promise.reject(new Error(T('scanBadZip')));
    return readEntry(buf, doc).then(function (u8) {
      return parasText(new TextDecoder().decode(u8), 'w:p', 'w:t');
    });
  }
  function pptxText(buf) {
    var files = unzip(buf);
    var slides = Object.keys(files).filter(function (k) { return /^ppt\/slides\/slide\d+\.xml$/.test(k); });
    if (!slides.length) return Promise.reject(new Error(T('scanBadZip')));
    slides.sort(function (a, b) { return (+a.match(/(\d+)\.xml$/)[1]) - (+b.match(/(\d+)\.xml$/)[1]); });
    return Promise.all(slides.map(function (k) { return readEntry(buf, files[k]); })).then(function (arr) {
      return arr.map(function (u8, i) {
        var body = parasText(new TextDecoder().decode(u8), 'a:p', 'a:t');
        return body ? ('\u3010p' + (i + 1) + '\u3011\n' + body) : '';
      }).filter(Boolean).join('\n');
    });
  }
  function extractText(file) {
    var name = file.name || '';
    if (TS_TEXT_RE.test(name)) return file.text();
    if (/\.docx$/i.test(name)) return file.arrayBuffer().then(docxText);
    if (/\.pptx$/i.test(name)) return file.arrayBuffer().then(pptxText);
    if (/\.pdf$/i.test(name)) return Promise.reject(new Error(T('scanPdf')));
    if (/\.(doc|ppt|xls)$/i.test(name)) return Promise.reject(new Error(T('scanLegacy')));
    return file.text().catch(function () { return Promise.reject(new Error(T('scanUnsupported'))); });
  }

  /* ---- 商业敏感特征库（原 wb-scan-core.js 内联；code 与 wb-deid.js 的 CAT_ZH 同口径） ---- */
  /* 中文实体名常粘住前置引导语（中文无词边界），匹配后按停用词反复剥离。
     例：「本试验由深圳市塔吉瑞生物医药股份有限公司」→「深圳市塔吉瑞生物医药股份有限公司」。
     注：① 「和」**不在此列**——CN_CH 已刻意允许「和」（北京协和医院 / 和记黄埔医药），
        在此再剥会把「和记黄埔医药」切成「记黄埔医药」；② 及/与/在/的/了/由/为/是 等虽被
        CN_CH 排除、理论上不会出现在匹配首字，保留只为兜底（特征库改动时容错）。 */
  var LEAD_STOP = /^(?:本|该|我|贵|此|其|各|上述|以下|所有|全部|由|为|是|与|及|在|于|对|按|据|将|把|给|向|从|等|乙方|甲方|双方|所|申办方|申办单位|申办者|申办|试验方|研究者|研究单位|项目组|课题组|合同|协议|药品|药物|产品|样品|原料|试验用|委托|受托|生产|研发|销售|供应|厂家|单位|机构|公司|中心|医院|包括|涵盖|涉及|参研|协作|合作|牵头|组长|参加|入组|还|另有|另)+/;
  /* 中文无词边界：用排除法而非白名单。「和」必须保留（北京协和医院 / 和记黄埔医药），
     代价是「甲公司和乙公司」连写会被并成一条，属可接受的低概率漏判。 */
  var CN_CH = '[^\\s，。、；;：:,;（）()\\[\\]【】「」《》及与在的了由为是等本该我贵此其]';
  var ORG_SUFFIX = '股份有限公司|有限责任公司|有限公司|集团|控股|药业|制药|生物医药|生物科技|医药科技|医疗科技|生物技术|医药';
  var SITE_SUFFIX = '大学附属医院|附属医院|人民医院|中心医院|肿瘤医院|儿童医院|中医医院|医院|医科大学|医学院|医学研究院|研究院|研究所|临床研究中心|医学中心';
  var SCAN_PATTERNS = [
    { code: 'SPONSOR', re: new RegExp('(' + CN_CH + '{2,24}(?:' + ORG_SUFFIX + '))', 'g'), clean: trimOrg },
    { code: 'SPONSOR', re: /\b((?:[A-Z][A-Za-z&.,\-]*[ \t]+){1,4}(?:Inc|Ltd|LLC|GmbH|Corp|Corporation|Pharma|Pharmaceuticals|Biosciences?|Biotech|Therapeutics|Holdings))\b\.?/g, clean: null },
    { code: 'SITE', re: new RegExp('(' + CN_CH + '{2,24}(?:' + SITE_SUFFIX + '))', 'g'), clean: trimOrg },
    { code: 'SITE', re: /\b((?:[A-Z][A-Za-z&.,\-']*[ \t]+){1,5}(?:Hospital|University|Medical\s+Center|Cancer\s+Center|Institute|Clinic))\b/g, clean: null },
    { code: 'STUDY', re: /(?:项目|方案|课题|合同|订单|批件|受理|登记|申报|试验|研究|样品|批次|设备|SOP|文件)\s*(?:编号|编码|代码|号|No\.?|NO\.?)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9\-\/_.]{2,30})/g, clean: null },
    { code: 'STUDY', re: /\b([A-Z]{2,6}(?:[-_]\d{2,6}){1,3}[A-Z]?)\b/g, clean: null },
    { code: 'DRUG', re: /\b([A-Z]{2,5}\d{3,6})\b/g, clean: null }
  ];
  var SCAN_WHITELIST = /^(?:NCT\d{8}|E\d{1,3}|C\d{1,3}|ICD[A-Z]?\d{1,2}(?:\.\d{1,2})?|ISO\d{3,5}|ICH|CDISC|SDTM|ADaM|P\d{2,3}|AE|SAE)$/i;
  var SCAN_STOP = /^(?:SOP|ISO|ICH|NCT|GDPR|HIPAA|GCP|GMP|SAS|FDA|EMA|NMPA|CDE|CTD|EDC|PV|QC|QA|UL|CE)$/i;
  var SCAN_CODE2ZH = { DRUG: '试验药物', SPONSOR: '公司', SITE: '机构', STUDY: '方案', SENS: '' };

  function trimOrg(s) {
    var v = String(s || '').replace(/^[\s:：·,，、。;；-]+/, ''), prev;
    do { prev = v; v = v.replace(LEAD_STOP, ''); } while (v !== prev && v.length > 4);
    return v.replace(/[\s:：·,，、。;；]+$/, '');
  }
  function countOcc(text, term) {
    if (!term) return 0;
    var re = new RegExp(String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    var m, c = 0;
    while ((m = re.exec(text)) !== null) { c++; if (m.index === re.lastIndex) re.lastIndex++; }
    return c;
  }
  /* 文本 → 商业敏感命中。去重口径：词表按词、特征库按值；特征库内部按区间互斥，
     且不与词表区间互斥（词表只有「塔吉瑞」时仍应识别完整法定名）。 */
  function scanText(text, terms, opts) {
    text = String(text || '');
    opts = opts || {};
    var maxPerCat = opts.maxPerCat || 50;
    var hits = [], taken = [], seenVal = {};

    var norm = [], seen = {};
    (terms || []).forEach(function (it) {
      if (!it) return;
      var t = (typeof it === 'string') ? it : it.t;
      if (!t) return;
      t = String(t).trim();
      if (!t || seen[t.toLowerCase()]) return;
      seen[t.toLowerCase()] = 1;
      norm.push({ t: t, code: it.code || 'SENS' });
    });
    norm.sort(function (a, b) { return b.t.length - a.t.length; });

    norm.forEach(function (it) {
      var c = countOcc(text, it.t);
      if (c > 0) {
        hits.push({ t: it.t, code: it.code || 'SENS', count: c, src: 'list' });
        seenVal[it.code + '\u0001' + it.t.toLowerCase()] = 1;
      }
    });

    var byVal = {};
    SCAN_PATTERNS.forEach(function (p) {
      p.re.lastIndex = 0;
      var m;
      while ((m = p.re.exec(text)) !== null) {
        if (m.index === p.re.lastIndex) p.re.lastIndex++;
        var raw = (m[1] !== undefined && m[1] !== '') ? m[1] : m[0];
        var val = p.clean ? p.clean(raw) : raw;
        if (!val) continue;
        val = String(val).trim();
        if (val.length < 2) continue;
        var off = m[0].indexOf(raw);
        var s = m.index + (off > 0 ? off : 0), e = s + raw.length;
        var hitOverlap = false;
        for (var i = 0; i < taken.length; i++) { if (s < taken[i][1] && e > taken[i][0]) { hitOverlap = true; break; } }
        if (hitOverlap) continue;
        if (SCAN_WHITELIST.test(val) || SCAN_STOP.test(val)) continue;
        taken.push([s, e]);
        var key = p.code + '\u0001' + val.toLowerCase();
        if (seenVal[key]) continue;
        if (!byVal[key]) byVal[key] = { t: val, code: p.code, count: 0, src: 'pattern' };
        byVal[key].count++;
      }
    });
    Object.keys(byVal).forEach(function (k) { hits.push(byVal[k]); });

    var perCat = {}, kept = [];
    hits.sort(function (a, b) {
      if (a.src !== b.src) return a.src === 'list' ? -1 : 1;
      return b.count - a.count;
    });
    hits.forEach(function (h) {
      perCat[h.code] = (perCat[h.code] || 0) + 1;
      if (perCat[h.code] <= maxPerCat) kept.push(h);
    });
    var listCount = kept.filter(function (h) { return h.src === 'list'; }).length;
    return {
      commercial: kept, listCount: listCount, patternCount: kept.length - listCount,
      truncated: hits.length - kept.length, maxPerCat: maxPerCat
    };
  }
  function toTermLine(hit) {
    if (!hit || !hit.t) return '';
    var zh = SCAN_CODE2ZH[hit.code];
    return zh ? (zh + ':' + hit.t) : hit.t;
  }

  /* ---- 面板 DOM（追加在板块①末尾，虚线分隔；样式全部在 tokens.css 的 .wb-scan 段） ---- */
  var ICON_LOCK = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/></svg>';
  /* 说明文案的 **强调** → <b>；开头 🔒 之类符号去掉（图标统一内联 SVG，§4.6-4 禁 emoji 当图标） */
  function richText(s) {
    return esc(String(s == null ? '' : s).replace(/^[\u{1F300}-\u{1FAFF}\u{2190}-\u{27BF}\uFE0F]+\s*/u, ''))
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  }
  function renderScan() {
    return '<div class="wb-scan" id="wb-deid-scan">'
      + '<div class="wb-deid-label">' + esc(T('scanTitle')) + '</div>'
      + '<div class="wb-scan-note"><span class="wb-deid-ic sm">' + ICON_LOCK + '</span><p>' + richText(T('scanNote')) + '</p></div>'
      + '<div class="wb-scan-bar">'
      + '<button type="button" class="wb-scan-btn is-primary" id="scanPickBtn">' + esc(T('scanPickBtn')) + '</button>'
      + '<button type="button" class="wb-scan-btn" id="scanPasteBtn">' + esc(T('scanPasteBtn')) + '</button>'
      + '<input type="file" id="scanFile" accept=".txt,.md,.markdown,.csv,.tsv,.json,.xml,.log,.html,.htm,.docx,.pptx" style="display:none" />'
      + '</div>'
      + '<div id="scanPasteWrap" style="display:none;margin-top:10px">'
      + '<textarea class="wb-deid-ta" id="scanPaste" style="min-height:96px" spellcheck="false" placeholder="' + esc(T('scanPastePh')) + '"></textarea>'
      + '<div class="wb-scan-bar"><button type="button" class="wb-scan-btn is-primary" id="scanRunPasteBtn">' + esc(T('scanRunPaste')) + '</button></div></div>'
      + '<div id="scanDrop" class="wb-scan-drop" role="button" tabindex="0">' + esc(T('scanDropHint')) + '</div>'
      + '<div id="scanStatus" class="wb-scan-status" role="status" aria-live="polite"></div>'
      + '<div id="scanList"></div>'
      + '<div id="scanActions" class="wb-deid-actions" style="display:none">'
      + '<button type="button" class="wb-scan-btn is-primary" id="scanAddBtn">' + esc(T('scanAdd')) + '</button>'
      + '<button type="button" class="wb-scan-btn" id="scanMaskBtn">' + esc(T('scanMask')) + '</button>'
      + '<button type="button" class="wb-scan-btn is-ghost" id="scanReportBtn">' + esc(T('scanReport')) + '</button>'
      + '<button type="button" class="wb-scan-btn is-ghost" id="scanDownloadBtn" style="display:none">' + esc(T('scanDownload')) + '</button>'
      + '</div>'
      + '<div id="scanMaskHint" class="wb-scan-mask" style="display:none">' + esc(T('scanMaskHint')) + '</div>'
      + '<textarea class="wb-deid-ta" id="scanMaskedPreview" readonly style="min-height:150px;margin-top:10px;display:none"></textarea>'
      + '</div>';
  }

  /* ---- 扫描面板绑定；ta = 词表 textarea（写入走 ta.oninput，复用保存/同步链路） ---- */
  function bindScan(ta) {
    var pickBtn = document.getElementById('scanPickBtn');
    var fileInput = document.getElementById('scanFile');
    var pasteBtn = document.getElementById('scanPasteBtn');
    var pasteWrap = document.getElementById('scanPasteWrap');
    var paste = document.getElementById('scanPaste');
    var runPasteBtn = document.getElementById('scanRunPasteBtn');
    var list = document.getElementById('scanList');
    var actions = document.getElementById('scanActions');
    var statusEl = document.getElementById('scanStatus');
    if (!pickBtn || !list) return;
    var setStatus = function (m) { if (statusEl) statusEl.textContent = m || ''; };
    var _lastText = '', _results = null, _srcFile = null;

    /* §28.16 脚本优先：异步算 sha256（仅哈希，零正文出域），供下载时登记 ct-base 脱敏门。 */
    function sha256Hex(buf) {
      if (!window.crypto || !window.crypto.subtle || !window.crypto.subtle.digest) {
        return Promise.reject(new Error('WebCrypto unavailable'));
      }
      return window.crypto.subtle.digest('SHA-256', buf).then(function (d) {
        return Array.prototype.map.call(new Uint8Array(d), function (b) {
          return ('0' + b.toString(16)).slice(-2);
        }).join('');
      });
    }
    /* 能力探测：本技能工作台是否挂载了登记接口。未挂载（如未接入 ct-base 脱敏门的
       技能）时返回 false，前端静默跳过登记——不报错、不阻断本地下载。结果缓存。 */
    var _gateApiChecked = null;
    function gateApiAvailable() {
      if (_gateApiChecked !== null) return Promise.resolve(_gateApiChecked);
      return fetch('/api/desensitize/register', { method: 'GET' })
        .then(function (r) { _gateApiChecked = (r.status !== 404); return _gateApiChecked; })
        .catch(function () { _gateApiChecked = false; return false; });
    }
    function registerGate(originalSha, sanitizedSha, oname, sname) {
      return fetch('/api/desensitize/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          original_sha256: originalSha, sanitized_sha256: sanitizedSha,
          original_name: oname || '', sanitized_name: sname || ''
        })
      }).then(function (r) {
        if (!r.ok) return r.json().then(function (e) { throw new Error((e && (e.message || e.error)) || ('HTTP ' + r.status)); });
        return r.json();
      });
    }

    var getTerms = function () { return parseTerms(ta ? ta.value : termsLocal()); };
    var picked = function () {
      return [].slice.call(document.querySelectorAll('#wb-deid-scan .scan-chk'))
        .filter(function (c) { return c.checked; })
        .map(function (c) { return { t: c.getAttribute('data-val'), code: c.getAttribute('data-code') || 'SENS' }; });
    };

    if (pickBtn && fileInput) {
      pickBtn.onclick = function () { fileInput.click(); };
      fileInput.onchange = function () {
        var f = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (f) doScanFile(f);
      };
    }
    if (pasteBtn && pasteWrap) {
      pasteBtn.onclick = function () {
        var show = pasteWrap.style.display === 'none' || !pasteWrap.style.display;
        pasteWrap.style.display = show ? 'block' : 'none';
        if (show && paste) paste.focus();
      };
    }
    if (runPasteBtn) runPasteBtn.onclick = function () {
      var txt = (paste && paste.value || '').trim();
      if (!txt) { setStatus(T('scanPickFirst')); return; }
      doScanText(txt);
    };

    /* 虚线区是真拖放入口（dragenter/dragover 加 .hot），落盘全程走 FileReader */
    var drop = document.getElementById('scanDrop');
    if (drop) {
      ['dragenter', 'dragover'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.add('hot'); });
      });
      ['dragleave', 'dragend'].forEach(function (ev) {
        drop.addEventListener(ev, function () { drop.classList.remove('hot'); });
      });
      drop.addEventListener('drop', function (e) {
        e.preventDefault(); e.stopPropagation(); drop.classList.remove('hot');
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) doScanFile(f); else setStatus(T('scanPickFirst'));
      });
      drop.onclick = function () { if (fileInput) fileInput.click(); };
      drop.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (fileInput) fileInput.click(); }
      });
    }

    function doScanFile(f) {
      _srcFile = f;   // 保留原文 File，供下载脱敏副本时算原文指纹（不上传正文）
      setStatus(T('scanRunning'));
      extractText(f).then(doScanText).catch(function (e) {
        setStatus(T('scanErr').replace('{msg}', (e && e.message) || e));
      });
    }
    function doScanText(text) {
      _lastText = text;
      _results = scanText(text, getTerms());
      renderResults(_results);
      if (actions) actions.style.display = 'flex';
      setStatus(_results.commercial.length ? T('scanDone') : T('scanEmpty'));
    }

    function rowOf(x) {
      return '<tr><td><input type="checkbox" class="scan-chk" data-val="' + esc(x.t) + '" data-code="' + esc(x.code || 'SENS') + '" checked /></td>'
        + '<td><span class="wb-scan-cat">' + esc(x.code || 'SENS') + '</span></td>'
        + '<td style="word-break:break-all">' + esc(x.t) + '</td>'
        + '<td style="text-align:right;font-variant-numeric:tabular-nums">' + x.count + '</td></tr>';
    }
    function groupHtml(title, rows) {
      return '<div class="wb-scan-group"><div class="wb-scan-gh">'
        + '<input type="checkbox" class="scan-all" checked aria-label="' + esc(T('scanSelectAll')) + '" />'
        + '<span>' + esc(title) + '</span><span class="wb-scan-cnt">' + rows.length + '</span></div>'
        + '<table><thead><tr><th style="width:56px">' + esc(T('scanColHandle')) + '</th>'
        + '<th style="width:132px">' + esc(T('scanColCat')) + '</th><th>' + esc(T('scanColVal')) + '</th>'
        + '<th style="width:80px;text-align:right">' + esc(T('scanColCount')) + '</th></tr></thead><tbody>'
        + rows.map(rowOf).join('') + '</tbody></table></div>';
    }
    function renderResults(r) {
      var all = r.commercial || [];
      if (!all.length) { list.innerHTML = ''; return; }
      var fromList = all.filter(function (x) { return x.src !== 'pattern'; });
      var auto = all.filter(function (x) { return x.src === 'pattern'; });
      var sum = T('scanSummary').replace('{n}', all.length).replace('{a}', fromList.length).replace('{b}', auto.length);
      if (r.truncated > 0) sum += ' ' + T('scanTruncated').replace('{n}', r.maxPerCat || 50);
      var html = '<div class="wb-scan-sum">' + esc(sum) + '</div>';
      if (fromList.length) html += groupHtml(T('scanCountComm'), fromList);
      if (auto.length) html += groupHtml(T('scanCountAuto'), auto);
      list.innerHTML = html;
    }

    /* 组头全选走事件委托，不逐行绑事件 */
    list.addEventListener('change', function (e) {
      var t = e.target;
      if (!t || !t.classList || !t.classList.contains('scan-all')) return;
      var box = t.closest('.wb-scan-group');
      if (!box) return;
      [].slice.call(box.querySelectorAll('.scan-chk')).forEach(function (c) { c.checked = t.checked; });
    });

    var addBtn = document.getElementById('scanAddBtn');
    if (addBtn) addBtn.onclick = function () {
      var sel = picked();
      if (!sel.length) { setStatus(T('scanPickFirst')); return; }
      if (!ta) { setStatus(T('scanNoTermsBox')); return; }
      var lines = (ta.value || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      /* 已存在判定按「词条值」而非整行，避免「塔吉瑞」与「公司:塔吉瑞」被当成两条 */
      var existVals = {};
      lines.forEach(function (l) {
        var parsed = parseTerms(l);
        existVals[String(parsed.length ? parsed[0].t : l).toLowerCase()] = 1;
      });
      var added = 0;
      sel.forEach(function (h) {
        if (!h.t || existVals[String(h.t).toLowerCase()]) return;
        lines.push(toTermLine(h));
        existVals[String(h.t).toLowerCase()] = 1;
        added++;
      });
      ta.value = lines.join('\n');
      if (typeof ta.oninput === 'function') ta.oninput();   /* 触发本地保存 + 共享上下文同步 */
      setStatus(T('scanAdded').replace('{n}', added));
    };

    var maskBtn = document.getElementById('scanMaskBtn');
    if (maskBtn) maskBtn.onclick = function () {
      if (!_lastText) { setStatus(T('scanPickFirst')); return; }
      var sel = picked();
      if (!sel.length) { setStatus(T('scanPickFirst')); return; }
      var mp = document.getElementById('scanMaskedPreview');
      var text = _lastText;
      if (window.WBDeid && window.WBDeid.begin && window.WBDeid.applyText) {
        window.WBDeid.begin(getTerms().concat(sel));
        text = window.WBDeid.applyText(text).text;
      }
      if (mp) { mp.value = text; mp.style.display = 'block'; }
      var mh = document.getElementById('scanMaskHint'); if (mh) mh.style.display = 'block';
      var dl = document.getElementById('scanDownloadBtn'); if (dl) dl.style.display = 'inline-flex';
      setStatus('');
    };

    var dlBtn = document.getElementById('scanDownloadBtn');
    if (dlBtn) dlBtn.onclick = function () {
      var mp = document.getElementById('scanMaskedPreview');
      if (!mp || !mp.value) return;
      var outText = mp.value;
      var outName = 'masked_document.txt';
      /* §28.16：下载副本时把两条 sha256 登记进 ct-base 脱敏门（只传哈希，零正文出域）。
         未挂载登记接口的技能（能力探测失败）静默跳过，不报错、不阻断本地下载；
         WebCrypto 不可用时如实告知入库会被拦。无论登记成败都完成本地下载。 */
      function download() {
        var blob = new Blob([outText], { type: 'text/plain;charset=utf-8' });
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        a.download = outName; document.body.appendChild(a); a.click(); a.remove();
      }
      if (!_srcFile) { setStatus(T('gateReg') + T('gateRegSkip')); download(); return; }
      gateApiAvailable().then(function (ok) {
        if (!ok) { setStatus(T('gateReg') + T('gateRegNoApi')); download(); return; }
        var enc = new TextEncoder();
        return Promise.all([_srcFile.arrayBuffer(), sha256Hex(enc.encode(outText))])
          .then(function (r) { return sha256Hex(r[0]).then(function (osh) { return [osh, r[1]]; }); })
          .then(function (hs) {
            return registerGate(hs[0], hs[1], _srcFile.name, outName).then(function () {
              setStatus(T('gateReg') + T('gateRegOk'));
            });
          })
          .catch(function (e) {
            setStatus(T('gateReg') + T('gateRegFail').replace('{msg}', (e && e.message) || e));
          });
      }).then(download);
    };

    var repBtn = document.getElementById('scanReportBtn');
    if (repBtn) repBtn.onclick = function () {
      if (!_results) { setStatus(T('scanPickFirst')); return; }
      var report = {
        generated: new Date().toISOString(), locale: lang(), scope: 'commercial-terms',
        summary: { total: _results.commercial.length, list: _results.listCount, pattern: _results.patternCount },
        commercial: _results.commercial
      };
      var blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = 'deid_scan_report.json'; document.body.appendChild(a); a.click(); a.remove();
    };
  }

  /* ---- 绑定（编辑 / 保存 / 同步 / 导入 / 导出 / 清空 / 共享层仲裁） ---- */
  function bind() {
    var ta = document.getElementById('deidTermsFull'); if (!ta) return;
    var saveTimer = null, localTs = 0, clearArmed = false;
    var localTsGet = function () { try { return +(localStorage.getItem(LS_TS) || 0); } catch (e) { return 0; } };
    var localTsSave = function (ts) { try { localStorage.setItem(LS_TS, String(ts)); } catch (e) { } };
    var status = function (msg) { var el = document.getElementById('deidStatus'); if (el) el.textContent = msg; };
    var syncShared = function (text) {
      if (!window.CTX) return;
      window.CTX.init().then(function () { return window.CTX.set('deid:terms', { text: text, ts: localTs || Date.now(), app: 'ct-family' }); })
        .then(function () { status(T('deidSavedLocal') + ' \u00b7 ' + T('deidSyncOk')); })
        .catch(function () { status(T('deidSavedLocal') + ' \u00b7 ' + T('deidSyncFail')); });
    };
    var refresh = function () { var el = document.getElementById('deidStats'); if (el) el.innerHTML = statsHtml((document.getElementById('deidTermsFull') || ta).value); };
    ta.oninput = function () {
      termsLocalSave(ta.value); localTs = Date.now(); localTsSave(localTs); refresh();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(function () { syncShared(ta.value); }, 600);
    };
    /* 隐私层偏好绑定（能力开放时有效；写 localStorage，不写能力声明）
       2026-11-22：档位预设统一入口——选档位联动 9 开关，手改任一开关回落 custom。 */
    var pw = document.getElementById('deidPrivacyOpt');
    if (pw) pw.onchange = function () { setPref('privacy', pw.checked); markCustom(); };
    var ds = document.getElementById('deidDateShiftOpt');
    if (ds) ds.onchange = function () { setPref('dateShift', ds.checked); markCustom(); };
    /* 新增 7 开关：id ↔ 偏好键映射（与 EXTRA_SWITCHES 一致） */
    var extraIdKey = {
      deidAgeOpt: 'ageGeneralize', deidGeoOpt: 'geoCoarsen', deidPhiDeepOpt: 'phiDeepScrub',
      deidBirthYOpt: 'birthYearOnly', deidPersonOpt: 'personNameMask',
      deidHipaaOpt: 'hipaaFull', deidQuasiOpt: 'quasiGeneralize'
    };
    Object.keys(extraIdKey).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.onchange = function () { setPref(extraIdKey[id], el.checked); markCustom(); };
    });
    /* 档位选择：applyPreset 把档位的开关值写入 localStorage 并同步 checkbox。
       档位表与 wb-deid.js::PRESETS 同源（这里只取布尔，label 由 i18n 提供）。 */
    var PRESET_BOOLS = {
      safe_harbor: { privacy: 1, dateShift: 1, ageGeneralize: 1, geoCoarsen: 1, phiDeepScrub: 1,
        birthYearOnly: 1, personNameMask: 1, hipaaFull: 1, quasiGeneralize: 1 },
      expert_determination: { privacy: 1, dateShift: 1, ageGeneralize: 1, geoCoarsen: 1, phiDeepScrub: 1,
        birthYearOnly: 0, personNameMask: 1, hipaaFull: 0, quasiGeneralize: 0 },
      minimal: { privacy: 1, dateShift: 1, ageGeneralize: 0, geoCoarsen: 0, phiDeepScrub: 0,
        birthYearOnly: 0, personNameMask: 0, hipaaFull: 0, quasiGeneralize: 0 }
    };
    function syncCheckboxes() {
      var f = flags();
      if (pw) pw.checked = !!f.privacy;
      if (ds) ds.checked = !!f.dateShift;
      Object.keys(extraIdKey).forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.checked = !!f[extraIdKey[id]];
      });
    }
    function markCustom() {
      var sel = document.getElementById('deidPresetSel');
      if (sel && sel.value !== 'custom' && sel.value !== '') {
        sel.value = 'custom'; setPref('preset', 'custom');
      }
    }
    var presetSel = document.getElementById('deidPresetSel');
    if (presetSel) presetSel.onchange = function () {
      var p = presetSel.value;
      setPref('preset', p);
      if (PRESET_BOOLS[p]) {
        Object.keys(PRESET_BOOLS[p]).forEach(function (k) { setPref(k, !!PRESET_BOOLS[p][k]); });
      }
      syncCheckboxes();
    };
    var saveBtn = document.getElementById('deidSaveBtn');
    if (saveBtn) saveBtn.onclick = function () { localTs = Date.now(); termsLocalSave(ta.value); localTsSave(localTs); syncShared(ta.value); };
    /* 共享层恢复：时间戳最新者胜 + onChange 跨页自动刷新 */
    var applyShared = function (rec) {
      if (!rec || typeof rec.text !== 'string') return false;
      var el = document.getElementById('deidTermsFull');
      if (!el || !el.isConnected) return false;
      if (rec.ts && rec.ts <= (localTsGet() || 0)) return false;
      if (rec.text === el.value) return false;
      el.value = rec.text; termsLocalSave(rec.text); if (rec.ts) localTsSave(rec.ts);
      refresh(); status(T('deidRestoredShared'));
      return true;
    };
    if (window.CTX) {
      window.CTX.init().then(function () { return window.CTX.get('deid:terms'); }).then(function (rec) { applyShared(rec); }).catch(function () { });
      try { if (window.__deidUnsub) window.__deidUnsub(); } catch (e) { }
      window.__deidUnsub = window.CTX.onChange(function (key) {
        if (key !== 'deid:terms') return;
        window.CTX.get('deid:terms').then(function (rec) { applyShared(rec); }).catch(function () { });
      });
    }
    /* ===== 文件导入：Excel(.xlsx) / CSV / TXT（极简 zip 直读，无第三方库） ===== */
    var HEADER_RE = /^(分类|类别|类型|词|敏感词|词条|词汇|术语|词汇表|category|type|term|terms|name|word|sensitive\s*terms?)$/i;
    var rowsToLines = function (rows) {
      var out = [];
      (rows || []).forEach(function (r, idx) {
        var cells = (r || []).map(function (c) { return String(c == null ? '' : c).trim(); }).filter(Boolean);
        if (!cells.length) return;
        if (idx === 0 && cells.every(function (c) { return HEADER_RE.test(c); })) return;
        out.push(cells.length === 1 ? cells[0] : cells.slice(0, 2).join(':'));
      });
      return out;
    };
    var csvRows = function (text) {
      text = String(text).replace(/^\uFEFF/, '');
      var rows = [], row = [], cur = '', q = false;
      for (var i = 0; i < text.length; i++) {
        var ch = text[i];
        if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',' || ch === '\t') { row.push(cur); cur = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(cur); rows.push(row); row = []; cur = ''; }
        else cur += ch;
      }
      if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
      return rows;
    };
    var xmlText = function (s) { return String(s || '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(+d); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&amp;/g, '&'); };
    var xlsxRows = function (buf) {
      var dv = new DataView(buf), u8 = new Uint8Array(buf);
      var eocd = -1;
      for (var i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--) {
        if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
      }
      if (eocd < 0) return Promise.reject(new Error('not a zip/xlsx'));
      var n = dv.getUint16(eocd + 10, true), cdOff = dv.getUint32(eocd + 16, true);
      var dec = new TextDecoder(); var files = {}; var p = cdOff;
      for (var j = 0; j < n; j++) {
        if (dv.getUint32(p, true) !== 0x02014b50) break;
        var method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 24, true);
        var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
        // 数据区起点以【本地文件头】自报的 name/extra 长度为准；中央目录长度仅作回退候选
        // （Excel/Word 常在本地头附加扩展时间戳，两者不等时用中央目录长度会切错字节）
        var lnl = dv.getUint16(lho + 26, true), lel = dv.getUint16(lho + 28, true);
        var offL = lho + 30 + lnl + lel, offC = lho + 30 + nl + el;
        files[dec.decode(u8.subarray(p + 46, p + 46 + nl))] = {
          offs: offL === offC ? [offL] : [offL, offC],
          csize: dv.getUint32(p + 20, true), size: size, method: method
        };
        p += 46 + nl + el + cl;
      }
      var inflate = function (e) {
        var cand = e.offs || [e.off], len = e.csize || e.size;
        var tryAt = function (i) {
          var off = cand[i];
          if (e.method === 0) return Promise.resolve(dec.decode(u8.subarray(off, off + len)));
          var s = new Blob([u8.subarray(off, off + len)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return new Response(s).arrayBuffer().then(function (ab) { return dec.decode(ab); },
            function () { return i + 1 < cand.length ? tryAt(i + 1) : Promise.reject(new Error('bad zip entry')); });
        };
        return tryAt(0);
      };
      var shared = [];
      var pShared = files['xl/sharedStrings.xml']
        ? inflate(files['xl/sharedStrings.xml']).then(function (x) {
            shared = (x.match(/<si>([\s\S]*?)<\/si>/g) || []).map(function (m) {
              // 注意：match 得到的是整段 "<t ...>文本</t>"，须去掉标签取内文；
              // 早期误用 m[1]（正则未加捕获组时等于第 2 个字符）会把每个词条读成字母 "t"。
              return (m.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(function (t) {
                return xmlText(t.replace(/^<t[^>]*>/, '').replace(/<\/t>$/, ''));
              }).join('');
            });
          }).catch(function () { })
        : Promise.resolve();
      var sheetKey = Object.keys(files).filter(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(k); }).sort()[0];
      if (!sheetKey) return Promise.reject(new Error('no worksheet found'));
      return pShared.then(function () {
        return inflate(files[sheetKey]).then(function (x) {
          var rows = [];
          var rm;
          var reRow = /<row[^>]*>([\s\S]*?)<\/row>/g;
          while ((rm = reRow.exec(x)) !== null) {
            var cells = {};
            var cm;
            var reCell = /<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
            while ((cm = reCell.exec(rm[1])) !== null) {
              var attrs = cm[1], body = cm[2] || '';
              var ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1];
              var col = 0; if (ref) { for (var k = 0; k < ref.length; k++) col = col * 26 + (ref.charCodeAt(k) - 64); col--; }
              var t = (attrs.match(/t="(\w+)"/) || [])[1]; var val = '';
              if (t === 'inlineStr') val = (body.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(function (m) { return xmlText(m.replace(/^<t[^>]*>/, '').replace(/<\/t>$/, '')); }).join('');
              else { var v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
                if (v !== undefined) val = t === 's' ? (shared[+v] || '') : xmlText(v); }
              if (val) cells[col] = String(val).trim();
            }
            var arr = []; Object.keys(cells).forEach(function (k) { arr[+k] = cells[k]; });
            rows.push(arr);
          }
          return rows;
        });
      });
    };
    var impBtn = document.getElementById('deidImportBtn'), impFile = document.getElementById('deidImportFile');
    if (impBtn && impFile) {
      impBtn.onclick = function () { impFile.click(); };
      impFile.onchange = function () {
        var f = impFile.files && impFile.files[0]; impFile.value = '';
        if (!f) return;
        var run = /\.xlsx$/i.test(f.name) ? Promise.resolve(f.arrayBuffer()).then(xlsxRows)
                                          : Promise.resolve(f.text()).then(csvRows);
        run.then(function (rows) {
          var lines = rowsToLines(rows);
          var n = parseTerms(lines.join('\n')).length;
          if (!n) throw new Error(T('deidImportEmpty'));
          ta.value = lines.join('\n'); ta.oninput();
          status(T('deidImportOk').replace('{n}', n));
        }).catch(function (e) { status(T('deidImportFail').replace('{msg}', e && e.message || e)); });
      };
    }
    var exBtn = document.getElementById('deidExportBtn');
    if (exBtn) exBtn.onclick = function () {
      var blob = new Blob([ta.value], { type: 'text/plain;charset=utf-8' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = 'deid_terms.txt'; document.body.appendChild(a); a.click(); a.remove();
    };
    var clBtn = document.getElementById('deidClearBtn');
    if (clBtn) clBtn.onclick = function () {
      if (!clearArmed) { clearArmed = true; clBtn.textContent = T('deidClearConfirm');
        setTimeout(function () { clearArmed = false; if (clBtn.isConnected) clBtn.textContent = T('deidBtnClear'); }, 3000);
        return; }
      clearArmed = false; clBtn.textContent = T('deidBtnClear');
      ta.value = ''; localTs = Date.now(); termsLocalSave(''); localTsSave(localTs); refresh();
      if (window.CTX) window.CTX.set('deid:terms', { text: '', ts: localTs, app: 'ct-family' }).catch(function () { });
      status(T('deidSavedLocal'));
    };
    /* 共享层仲裁（与 ct-ctx v1 纪律一致）：兼容旧格式纯字符串 */
    if (window.CTX) {
      window.CTX.init().then(function () { return window.CTX.get('deid:terms'); }).then(function (v) {
        if (!ta.isConnected) return;
        if (typeof v === 'string') v = { text: v, ts: 0 };
        if (v && typeof v === 'object' && typeof v.text === 'string' && v.text !== ta.value) {
          if (v.ts > localTs && v.text) { ta.value = v.text; termsLocalSave(v.text); refresh(); }
          else if (localTs > v.ts && ta.value.trim()) { syncShared(ta.value); }
        }
      }).catch(function () { });
    }
    /* 板块①末尾的扫描面板：与词表同一 bind 周期绑定，写入复用 ta.oninput 链路 */
    bindScan(ta);
  }

  return { render: render, bind: bind, termsLocal: termsLocal, flags: flags, statsHtml: statsHtml, T: T, scanText: scanText };
})();

/* wb-deid-i18n.js — B 档「敏感信息屏蔽」页面级补充文案（ct-base 单一真源，2026-11-21 上移）
 *
 * 来源：原 ct-datacheck（deidRunHint/MappedNote/QuickTitle/QuickDesc 等）、ct-sdtm
 * （deidCap/Bar/Gate/Scope 等状态条与概览卡）、ct-sas2r（deidGateBlocked）私藏的
 * deid 文案键，统一上移。组件自身的 60+ 键仍以 wb-deid-page.js 内置字典为真源，
 * 本件只承载「页面级补充」键，二者不重叠。
 *
 * 能力声明（wb-capabilities.js）短期全开 → 隐私层相关文案为「已启用/可关闭」，
 * 不再出现「免费版不提供」。未来若能力关闭，机检（C16）要求同句带免责声明。
 *
 * 用法：<script src="./wb-deid-i18n.js"></script>
 *   var T = function(k){ return (window.WB_LANG==='en' ? WBDeidI18N.en : WBDeidI18N.zh)[k] || k; };
 */
(function () {
  'use strict';

  var zh = {
    /* 运行视图 / 结果页补充提示（原 datacheck 私藏） */
    deidRunHint: '敏感信息屏蔽：已配置 {n} 条词条，运行时自动应用；词表与隐私层在「敏感信息屏蔽」页集中管理',
    deidMappedNote: '🔒 已按脱敏运行：商业敏感词已屏蔽为占位符（对照表仅保存在本浏览器，如需留存请下载）',
    deidQuickTitle: '敏感信息屏蔽',
    deidQuickDesc: '上传前自动屏蔽药物/申办方/机构等商业敏感信息（词表驱动）；受试者编号伪名化与日期偏移已启用，可按需关闭；对照表仅存本浏览器，结果自动映射回原文。',
    deidManage: '前往管理',
    /* 概览卡 / 只读状态条（原 sdtm 私藏） */
    deidCapTitle: '敏感信息屏蔽',
    deidCapDesc: '上传客户自有数据前，按项目词表自动屏蔽试验药物名、申办方/公司、机构与方案代号等商业敏感信息，核查结果自动映射回原文。词表在 DataCheck 工作台「敏感信息屏蔽」页统一维护，本页只读复用；隐私层（受试者伪名化、日期偏移）已启用，可按需关闭。所有携带上传文档的出域请求由闸门统一强制脱敏；本机 127.0.0.1 工作台的正向映射、反向 CRF 匹配与修复下载保持原始数据。未配置词表时出域请求一律阻断。',
    deidBarOn: '敏感信息屏蔽：已启用共享词表 {n} 条，检查请求发送前自动屏蔽，返回结果自动映射回原文。',
    deidBarOff: '敏感信息屏蔽：共享词表未设置，前往 DataCheck 工作台「敏感信息屏蔽」页设置后自动生效。',
    deidScopeNote: '适用范围：所有携带上传文档内容的出域请求（含在线部署态的 /api/*）；本机 127.0.0.1 同源请求不算出域（§28.15）。',
    deidGateOn: '出域强制闸门：已启用。上传文档出站前自动屏蔽商业敏感词，词表未就绪则阻断，绝不原文出站。',
    deidGateOff: '出域强制闸门：共享词表未设置，所有出域上传请求将被阻断；本机 127.0.0.1 工作台仍可正常使用。',
    deidGateBlocked: '已阻断出域请求（{reason}）：请先在 DataCheck 工作台「敏感信息屏蔽」页配置项目词表；未配置前上传文档不会离开本机。'
    /* 2026-11-22 档位预设文案在 wb-deid-page.js 内置 I18N（T() 只读那里），本件不再重复，避免双源。 */
  };

  var en = {
    deidRunHint: 'Sensitive information masking: {n} terms configured and applied automatically at runtime; terms and the privacy layer are managed centrally on the Sensitive Information Masking page',
    deidMappedNote: '🔒 Ran with masking: commercially sensitive terms are replaced by placeholders (the mapping table stays in this browser only; download it if you need to keep it)',
    deidQuickTitle: 'Sensitive Information Masking',
    deidQuickDesc: 'Commercially sensitive values (drug, sponsor, site) are masked before upload (term-list driven); subject pseudonymization and date shift are enabled and can be turned off; the mapping table stays in this browser and findings are mapped back to the original text.',
    deidManage: 'Manage',
    deidCapTitle: 'Sensitive information masking',
    deidCapDesc: 'Before client-owned data leaves the browser, a project term list masks commercially sensitive values (study drug, sponsor/company, site, protocol code); findings are mapped back automatically. The list is managed once on the DataCheck workbench and reused here read-only; the privacy layer (subject pseudonymization, date shift) is enabled and can be turned off. All outbound requests carrying uploaded documents are masked by the mandatory gate; dataset mapping, reverse CRF matching and fix downloads keep original values only when the workbench runs locally on 127.0.0.1. Outbound requests are blocked when no term list is configured.',
    deidBarOn: 'Sensitive information masking: {n} shared term(s) active - outbound check payloads are masked and returned findings are mapped back to the original text.',
    deidBarOff: 'Sensitive information masking: no shared term list yet - set it on the DataCheck workbench Sensitive Information Masking and it applies here automatically.',
    deidScopeNote: 'Scope: every outbound request carrying uploaded documents (including /api/* in an online deployment); same-origin requests on local 127.0.0.1 are not outbound (§28.15).',
    deidGateOn: 'Outbound gate active: commercially sensitive terms are masked before any upload leaves the device; requests are blocked when the term list is not ready, never sent as plaintext.',
    deidGateOff: 'Outbound gate: no shared term list configured, all outbound upload requests are blocked; the local 127.0.0.1 workbench still works.',
    deidGateBlocked: 'Outbound request blocked ({reason}): configure the project term list on the DataCheck workbench Sensitive Information Masking first; no uploaded document leaves this device until then.'
    /* 2026-11-22 preset copy lives in wb-deid-page.js inline I18N (T() reads there only); not duplicated here. */
  };

  window.WBDeidI18N = { zh: zh, en: en };
})();

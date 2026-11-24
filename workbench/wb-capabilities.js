/* wb-capabilities.js — B 档能力声明单一真源（ct-base，参考 docs/18-desensitize.md §28.14）
 *
 * 三层分离：L1 求值源（本文件的 DEFAULTS / 未来 entitlement）→ L2 本声明 → L3 消费点
 * （UI 呈现 / 机检规则 / 引擎调用）。未来商业化只替换 L1 的求值来源，L3 零改动。
 *
 * 短期（2026-11-21 裁定）：隐私层常量全开，推动 B 档使用；中长期接 entitlement 后，
 * 由授权层调 setRuntime() 覆盖，或直接改 enabled() 内部实现，消费点不变。
 *
 * 红线：本件只声明「能力是否可用」（授权），不承载用户偏好。用户偏好存 localStorage
 * 属 L3，不在此处；不要把本件塞进 systemOptions.sections（用户可编辑 ≠ 授权）。
 */
(function () {
  'use strict';

  /* 能力位（2026-11-22 扩展，用户拍板「档位预设统一入口 + 7 项能力全做」）：
   *   既有：privacyMasking（伪名化）/ dateShift（日期偏移）
   *   新增：preset（档位预设入口）、ageGeneralize（年龄泛化）、geoCoarsen（地理降级）、
   *         phiDeepScrub（自由文本 PHI 深度清洗）、birthYearOnly（BRTHDTC 只留年）、
   *         personNameMask（研究者/中心名称）、hipaaFull（HIPAA 18 类）、
   *         quasiGeneralize（性别/种族/民族准标识符泛化）。
   *   短期全开（用户明确「暂不考虑免费版」）；机检 C16 只读前两位，保持不变。 */
  var DEFAULTS = {
    privacyMasking: true, dateShift: true,
    preset: true, ageGeneralize: true, geoCoarsen: true, phiDeepScrub: true,
    birthYearOnly: true, personNameMask: true, hipaaFull: true, quasiGeneralize: true
  };
  var OVERRIDE = {};

  function enabled(key) {
    return Object.prototype.hasOwnProperty.call(OVERRIDE, key)
      ? !!OVERRIDE[key] : !!DEFAULTS[key];
  }
  function setRuntime(overrides) {
    Object.keys(overrides || {}).forEach(function (k) { OVERRIDE[k] = !!overrides[k]; });
  }
  function flags() {
    return {
      privacy: enabled('privacyMasking'), dateShift: enabled('dateShift'),
      preset: enabled('preset'), ageGeneralize: enabled('ageGeneralize'),
      geoCoarsen: enabled('geoCoarsen'), phiDeepScrub: enabled('phiDeepScrub'),
      birthYearOnly: enabled('birthYearOnly'), personNameMask: enabled('personNameMask'),
      hipaaFull: enabled('hipaaFull'), quasiGeneralize: enabled('quasiGeneralize')
    };
  }

  window.WBCapabilities = {
    enabled: enabled,
    setRuntime: setRuntime,
    flags: flags,
    DEFAULTS: DEFAULTS
  };
})();

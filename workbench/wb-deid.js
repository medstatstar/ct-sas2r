/* wb-deid.js — 文档脱敏共享组件（ct-base 单一真源，docs/18-desensitize.md §28.14）
 *
 * 定位（2026-11-11 二次裁定）：上传的是客户自有数据，脱敏主目的是屏蔽对客户重要的
 * 商业敏感信息（试验药物名、申办方/公司、机构、方案代号等，词表驱动、默认开启）；
 * 受试者隐私层（伪名化 / 日期偏移）默认关闭，本组件不实现、也不预留隐式开关。
 *
 * 与 deid_tabular.py 的分工：Python 侧负责引擎内结构化表格变换；本组件负责
 * 「上传边界」的字符串级词表屏蔽与「结果返回后」的自动反映射。词表替换不解析
 * CSV、不改变列名/行数/分隔符，属结构保持型变换。
 *
 * 词表由 DataCheck 工作台「文档脱敏」页统一管理（ct-ctx 键 deid:terms），
 * 其它工作台只读复用；映射表只存在于当前页面内存，绝不随数据上传。
 *
 * 红线：映射语义依赖原始取值的链路（SDTM 正向映射 /api/map、反向 CRF 匹配、
 * 修复下载）禁止调用本组件，详见 §28.14。
 *
 * 用法：<script src="./wb-deid.js"></script>
 *   WBDeid.begin(WBDeid.parseTerms(text));            // 一次运行开始时建立映射
 *   body.csv = WBDeid.applyText(body.csv).text;       // 或多字段 applyFields
 *   issues   = WBDeid.remapRows(issues);              // 结果反映射回原始词
 *   WBDeid.clear();                                  // 运行结束 / 无词表时
 */
(function () {
  'use strict';

  var CAT_ZH = {
    '试验药物': 'DRUG', '药物': 'DRUG',
    '公司/申办方': 'SPONSOR', '公司': 'SPONSOR', '申办方': 'SPONSOR',
    '机构/医院': 'SITE', '机构': 'SITE', '医院': 'SITE',
    '方案/项目': 'STUDY', '方案': 'STUDY', '研究者': 'PERSON'
  };

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  var WBDeid = {
    MAPPING: null,
    _terms: [],

    /* 词表行解析：`词` 或 `分类:词`（与 DataCheck WBDEID.parseTerms 同口径）。
       未登记分类走大写缩写，无法缩写时归 SENS。 */
    parseTerms: function (text) {
      return String(text || '').split(/\r?\n/).map(function (line) {
        var l = line.trim();
        if (!l) return null;
        var m = l.match(/^(.+?)[:：](.+)$/);
        if (m) {
          var cat = m[1].trim(), t = m[2].trim();
          var code = CAT_ZH[cat] || cat.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'SENS';
          return { t: t, code: code };
        }
        return { t: l, code: 'SENS' };
      }).filter(function (x) { return x && x.t; });
    },

    /* 一次运行开始：长词优先，保证「Acme Pharma」先于「Acme」被替换。 */
    begin: function (terms) {
      this._terms = (terms || []).slice().sort(function (a, b) { return b.t.length - a.t.length; });
      this.MAPPING = { version: 3, mode: 'commercial-only', privacy: false, date_shift: false, terms: {} };
      return this.MAPPING;
    },

    clear: function () { this._terms = []; this.MAPPING = null; },

    /* 对单段文本做词表屏蔽。opts.terms 提供时自动 begin；否则复用本次运行的
       映射，使跨字段 / 跨 run 的占位符编号稳定，反映射不会漏项。 */
    applyText: function (text, opts) {
      opts = opts || {};
      if (opts.terms || !this.MAPPING) this.begin(opts.terms || []);
      var m = this.MAPPING;
      var rev = {};
      Object.keys(m.terms).forEach(function (p) { rev[m.terms[p]] = p; });

      var out = String(text == null ? '' : text);
      this._terms.forEach(function (it) {
        var t = it.t, code = it.code || 'SENS';
        if (!t || out.indexOf(t) < 0) return;
        var ph = rev[t];
        if (!ph) {
          var n = 1;
          while (m.terms['<' + code + '_' + pad2(n) + '>']) n++;
          ph = '<' + code + '_' + pad2(n) + '>';
          rev[t] = ph;
          m.terms[ph] = t;
        }
        out = out.split(t).join(ph);
      });
      return { text: out, mapping: m };
    },

    /* 对请求体的若干文本字段一次性屏蔽（共享同一份 MAPPING）。 */
    applyFields: function (obj, keys) {
      var self = this;
      (keys || []).forEach(function (k) {
        if (obj && typeof obj[k] === 'string' && obj[k]) obj[k] = self.applyText(obj[k]).text;
      });
      return obj;
    },

    _remapString: function (s) {
      var m = this.MAPPING;
      if (!m || !m.terms) return s;
      var pairs = Object.keys(m.terms).map(function (p) { return [p, m.terms[p]]; })
        .sort(function (a, b) { return b[0].length - a[0].length; });
      var out = String(s == null ? '' : s);
      for (var i = 0; i < pairs.length; i++) out = out.split(pairs[i][0]).join(pairs[i][1]);
      return out;
    },

    remapText: function (s) { return this._remapString(s); },

    /* 结果反映射：对象数组只处理字符串字段；字符串数组亦可直接传入。 */
    remapRows: function (rows) {
      var self = this;
      if (!this.MAPPING || !rows) return rows;
      return (rows || []).map(function (r) {
        if (typeof r === 'string') return self._remapString(r);
        var o = {};
        Object.keys(r).forEach(function (k) {
          o[k] = (typeof r[k] === 'string') ? self._remapString(r[k]) : r[k];
        });
        return o;
      });
    }
  };

  window.WBDeid = WBDeid;
})();

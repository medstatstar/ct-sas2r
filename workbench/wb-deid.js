/* wb-deid.js — 文档脱敏共享组件（ct-base 单一真源，docs/18-desensitize.md §28.14）
 *
 * 定位（2026-11-11 二次裁定，2026-11-21 扩展）：上传的是客户自有数据，脱敏主目的是
 * 屏蔽对客户重要的商业敏感信息（试验药物名、申办方/公司、机构、方案代号等，词表驱动、
 * 默认开启）；受试者隐私层（伪名化 / 日期偏移）能力是否可用由 wb-capabilities.js 声明
 * （短期全开），开关状态由调用方 flags 传入——本组件不自行决定授权。
 *
 * 与 deid_tabular.py 的分工：Python 侧负责引擎内结构化表格变换；本组件负责
 * 「上传边界」的字符串级词表屏蔽与「结果返回后」的自动反映射。词表替换不解析
 * CSV、不改变列名/行数/分隔符，属结构保持型变换。
 *
 * 2026-11-21 上移：原 ct-datacheck / ct-adam 各自内嵌的 WBDEID（CSV 对象数组引擎 +
 * 隐私层）已合并到本件，叶子删除内嵌、改为调用 WBDeid.applyFiles/mapObject/remapResult。
 * 伪名编号（S-0001 / SITE-001）、偏移算法（100+hash%900）、PII 模式与 deid_tabular.py
 * 逐字对齐。两套映射表禁止同页并存（§28.14）。
 *
 * 2026-11-22 扩展（MAPPING version 5）：档位预设（PRESETS）作为统一入口 + 7 项能力
 * （年龄泛化 / 地理降级 / PHI 深度清洗 / 出生只留年 / 人名伪名化 / HIPAA 全量 /
 * 准标识符泛化），正则与列模式与 deid_tabular.py 逐字对齐——改一侧必须同步另一侧。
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
  /* 占位符中文可读名（2026-11-16 用户裁定）：占位符按词条分配唯一编号，形如
     [机构1] / [机构2]，同类别内递增、跨类别各自计数。反脱敏靠 MAPPING 精确
     一对一映射，编号稳定即可无歧义还原。未知分类回退为「敏感词」。 */
  var CODE_LABEL = {
    /* 英文缩写（wb-deid.js parseTerms / CAT_ZH 口径） */
    DRUG: '药物', SPONSOR: '公司', SITE: '机构', STUDY: '方案',
    PERSON: '研究者', SENS: '敏感词',
    /* 中文分类名（wb-deid-page.js 内置 fallback parseTerms 直接透传 code） */
    '试验药物': '药物', '药物': '药物',
    '公司/申办方': '公司', '公司': '公司', '申办方': '公司',
    '机构/医院': '机构', '机构': '机构', '医院': '机构',
    '方案/项目': '方案', '方案': '方案', '研究者': '研究者'
  };
  function labelOf(code) { return CODE_LABEL[code] || (code ? String(code) : '敏感词'); }

  var WBDeid = {
    MAPPING: null,
    _terms: [],

    /* 词表行解析：`词` 或 `分类:词`（与 DataCheck WBDEID.parseTerms 同口径）。
       分隔符容错（2026-11-16 用户裁定）：中英文冒号 `:` `：` 与中英文逗号 `,` `，` 均可，
       覆盖习惯性输入中文标点；非贪婪取第一个分隔符，词内逗号原样保留。
       未登记分类走大写缩写，无法缩写时归 SENS。 */
    parseTerms: function (text) {
      return String(text || '').split(/\r?\n/).map(function (line) {
        var l = line.trim();
        if (!l) return null;
        var m = l.match(/^(.+?)[:：,，](.+)$/);
        if (m) {
          var cat = m[1].trim(), t = m[2].trim();
          var code = CAT_ZH[cat] || cat.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'SENS';
          return { t: t, code: code };
        }
        return { t: l, code: 'SENS' };
      }).filter(function (x) { return x && x.t; });
    },

    /* 占位符分配（单一真源）：按词表「原始行顺序」为每个词条分配唯一编号，
       同类别内 1,2,3… 递增 [机构1]/[机构2]，跨类别各自计数；长词优先排序只用于
       替换阶段（begin），不参与编号，保证「机构1」恒等于词表第一行那条机构。
       begin() 与 previewMap() 共用本函数，界面显示的对照与实际脱敏编号永远一致。 */
    _alloc: function (terms) {
      var counters = {}, map = {};
      (terms || []).forEach(function (it) {
        var t = it && it.t;
        if (!t) return;
        var label = labelOf((it && it.code) || '');
        var n = (counters[label] || 0) + 1;
        var ph = '[' + label + n + ']';
        while (map[ph]) { n++; ph = '[' + label + n + ']'; } // 兜底防撞号
        counters[label] = n;
        map[ph] = t;
      });
      return map; // placeholder → 原词
    },

    /* 一次运行开始：长词优先，保证「Acme Pharma」先于「Acme」被替换。
       占位符在 begin 时一次性分配完毕（按词表行顺序），跨字段 / 跨 run 稳定。 */
    begin: function (terms) {
      var list = (terms || []).slice();
      this.MAPPING = { version: 5, mode: 'commercial-only', privacy: false, date_shift: false, terms: this._alloc(list) };
      /* 替换用长词优先（独立于编号顺序的副本） */
      this._terms = list.slice().sort(function (a, b) { return b.t.length - a.t.length; });
      return this.MAPPING;
    },

    /* 界面词表对照：返回 [{term, category, placeholder}]，按词表行顺序；
       与 begin 共用 _alloc，编号规则完全一致，供 wb-deid-page.js 渲染。 */
    previewMap: function (terms) {
      var list = (terms || []).slice(), phOf = this._alloc(list), byTerm = {}, out = [];
      Object.keys(phOf).forEach(function (p) { byTerm[phOf[p]] = p; });
      list.forEach(function (it) {
        if (it && it.t && !out.some(function (x) { return x.term === it.t; })) {
          out.push({ term: it.t, category: it.code || '', placeholder: byTerm[it.t] || '' });
        }
      });
      return out;
    },

    clear: function () { this._terms = []; this.MAPPING = null; },

    /* 对单段文本做词表屏蔽。opts.terms 提供时自动 begin；否则复用本次运行的
       映射，使跨字段 / 跨 run 的占位符编号稳定，反映射不会漏项。 */
    applyText: function (text, opts) {
      opts = opts || {};
      if (opts.terms || !this.MAPPING) this.begin(opts.terms || []);
      var m = this.MAPPING;
      /* 占位符已在 begin() 按词表行顺序分配（[机构1]/[机构2]…），此处只查表替换，
         不再按命中顺序懒分配——否则编号会随文本命中先后漂移，界面对照也对不上。 */
      var rev = {};
      Object.keys(m.terms).forEach(function (p) { rev[m.terms[p]] = p; });

      var out = String(text == null ? '' : text);
      this._terms.forEach(function (it) {
        var t = it.t;
        if (!t || out.indexOf(t) < 0) return;
        var ph = rev[t];
        if (!ph) return; // 理论上不会：begin 已为全部词条分配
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

    /* ---- 2026-11-22 混合回查：按 domain/row/col 定位泛化原值（与 Python remap_findings 对齐） ---- */
    _intVal: function (v) {
      if (v === null || v === undefined || v === '' || v === '-') return null;
      var n = parseInt(String(v).trim(), 10);
      return isNaN(n) ? null : n;
    },
    _rowCtx: function (r, idx) {
      if (!r || typeof r !== 'object') return null;
      var dom = r.domain || r.DOMAIN || r.dataset || '';
      var col = r.variable || r.VAR || r.col || r.column || '';
      var rr = this._intVal(r.row !== undefined ? r.row : r.ROW);
      if (rr === null) rr = idx;
      return { domain: String(dom || '').toUpperCase(), row: rr, col: String(col || '').toUpperCase() };
    },
    _uniqGens: function (list) {
      var by = {};
      (list || []).forEach(function (g) {
        var k = String(g.deid == null ? '' : g.deid);
        (by[k] = by[k] || []).push(g);
      });
      return Object.keys(by).map(function (k) { return by[k]; })
        .filter(function (v) { return v.length === 1; }).map(function (v) { return v[0]; });
    },
    _genCandidates: function (ctx) {
      var gens = (this.MAPPING || {}).generalizations || [];
      if (!gens.length || !ctx) return [];
      var self = this, pool = gens.filter(function (g) {
        if (ctx.domain && String(g.domain || '').toUpperCase() !== ctx.domain) return false;
        if (ctx.col && String(g.col || '').toUpperCase() !== ctx.col) return false;
        return true;
      });
      var exact = pool.filter(function (g) { return self._intVal(g.row) === ctx.row; });
      if (exact.length) return this._uniqGens(exact);
      var near = pool.filter(function (g) {
        var r = self._intVal(g.row);
        return r === ctx.row - 1 || r === ctx.row - 2;
      });
      if (near.length) return this._uniqGens(near);
      return this._uniqGens(pool);
    },
    /* 映射条目缺 orig 时（旧映射/外部映射），用页面登记的原始数据按定位键兜底回查。 */
    _origFromFiles: function (ctx) {
      var files = this.ORIGINALS || [];
      if (!ctx || !files.length) return '';
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        if (ctx.domain && this._inferDomain(f.name) !== ctx.domain) continue;
        var p = this.csvParse(f.csv || '');
        for (var d = ctx.row; d >= ctx.row - 2 && d >= 0; d--) {
          var row = p.rows[d];
          if (row && row[ctx.col] !== undefined && row[ctx.col] !== '') return String(row[ctx.col]);
        }
      }
      return '';
    },
    _applyGens: function (s, cands, ctx) {
      var self = this, out = String(s == null ? '' : s);
      (cands || []).slice().sort(function (a, b) {
        return String(b.deid || '').length - String(a.deid || '').length;
      }).forEach(function (g) {
        var d = String(g.deid == null ? '' : g.deid), orig = String(g.orig == null ? '' : g.orig);
        if (!orig) orig = self._origFromFiles(ctx);
        if (!d || !orig) return;
        if (d.length <= 3) { if (out.trim() === d) out = orig; return; }
        var esc = d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (/^\w/.test(d)) esc = '(?<!\\w)' + esc + '(?!\\w)';
        else if ('<>[:,'.indexOf(d.charAt(0)) >= 0) esc = '(?<!\\S)' + esc + '(?!\\S)';
        out = out.replace(new RegExp(esc, 'g'), function () { return orig; });
      });
      return out;
    },
    _remapString: function (s, ctx) {
      var self = this, m = this.MAPPING;
      if (!m) return s;
      var out = String(s == null ? '' : s);
      /* 2026-11-22 修复顺序：日期逆偏移 → 泛化回查 → 占位符替换。
         ① 日期逆偏移先做：只作用于脱敏态 YYYY-MM-DD；出生只留年（"1920"）不匹配，
            避免 gens 还原成完整日期后被二次偏移。
         ② gens 早于 terms：gen.deid 含 <DRUG_01> 等商业词占位符，先替换 terms 会破坏
            整段键，同段 PHI（<NAME>/<MRN>）无法还原； gens 还原后对原文无键可匹配。
         纯占位符字符串（无 gens/无 ctx）路径不变——向后兼容。 */
      if (m.date_shift && m.date_offset_days) {
        out = out.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, function (d) { return self._unshiftDate(d, m.date_offset_days); });
      }
      if ((m.generalizations || []).length && ctx) out = this._applyGens(out, this._genCandidates(ctx), ctx);
      var pairs = Object.keys(m.terms || {}).map(function (p) { return [p, m.terms[p]]; })
        .sort(function (a, b) { return b[0].length - a[0].length; });
      for (var i = 0; i < pairs.length; i++) out = out.split(pairs[i][0]).join(pairs[i][1]);
      /* 2026-11-22：CSV 引擎路径的伪名/人名/部分日期也须反映射（sdtm/adam 的 remapRows
         走本函数）。商业词表路径的 MAPPING 无这些字段，行为不变——向后兼容。
         与 Python remap_findings 对齐。 */
      ['subjects', 'sites', 'persons', 'dates_partial'].forEach(function (key) {
        var obj = m[key] || {};
        Object.keys(obj).sort(function (a, b) { return b.length - a.length; })
          .forEach(function (p) { out = out.split(p).join(obj[p]); });
      });
      return out;
    },

    remapText: function (s) { return this._remapString(s); },

    /* 结果反映射：对象数组只处理字符串字段；字符串数组亦可直接传入。 */
    remapRows: function (rows) {
      var self = this;
      if (!this.MAPPING || !rows) return rows;
      return (rows || []).map(function (r, i) {
        if (typeof r === 'string') return self._remapString(r);
        var ctx = self._rowCtx(r, i);
        var o = {};
        Object.keys(r).forEach(function (k) {
          o[k] = (typeof r[k] === 'string') ? self._remapString(r[k], ctx) : r[k];
        });
        return o;
      });
    },

    /* ===== 2026-11-21 上移：CSV 对象数组引擎（原叶子内嵌 WBDEID） =====
     * 与 deid_tabular.py 口径逐字对齐；privacy/dateShift 由调用方 flags 传入，
     * 能力是否可用由 wb-capabilities.js 决定（本组件不自行判定授权）。
     * 2026-11-22：MAPPING v5，新增 PRESETS + 7 项能力，与 Python 侧逐字同步。 */

    /* 档位预设（与 deid_tabular.py::PRESETS 同源）：档位决定 9 项开关组合，
       调用方显式 opts 覆盖预设。顺序即强弱。 */
    PRESETS: {
      safe_harbor: { privacy: true, dateShift: true, ageGeneralize: true, geoCoarsen: true,
        phiDeepScrub: true, birthYearOnly: true, personNameMask: true, hipaaFull: true,
        quasiGeneralize: true, label: 'HIPAA \u5b89\u5168\u6e2f（18 \u7c7b\u5168\u91cf）' },
      expert_determination: { privacy: true, dateShift: true, ageGeneralize: true, geoCoarsen: true,
        phiDeepScrub: true, birthYearOnly: false, personNameMask: true, hipaaFull: false,
        quasiGeneralize: false, label: '\u4e13\u5bb6\u5224\u5b9a\uff08\u4fdd\u7559\u7edf\u8ba1\u7c92\u5ea6\uff09' },
      minimal: { privacy: true, dateShift: true, ageGeneralize: false, geoCoarsen: false,
        phiDeepScrub: false, birthYearOnly: false, personNameMask: false, hipaaFull: false,
        quasiGeneralize: false, label: '\u6700\u5c0f\u5c42\uff08\u4ec5\u4f2a\u540d\u5316 + \u65e5\u671f\u504f\u79fb\uff09' },
      custom: { label: '\u81ea\u5b9a\u4e49\uff08\u9010\u9879\u9009\u62e9\uff09' }
    },
    /* 档位 + 显式覆盖 → 最终开关（与 Python _resolve_opts 同口径） */
    _resolveOpts: function (preset, o) {
      var base = (preset && this.PRESETS[preset]) || {};
      function pick(key) {
        if (o[key] !== undefined && o[key] !== null) return !!o[key];
        return !!base[key];
      }
      return {
        privacy: pick('privacy'), dateShift: pick('dateShift'),
        ageGeneralize: pick('ageGeneralize'), geoCoarsen: pick('geoCoarsen'),
        phiDeepScrub: pick('phiDeepScrub'), birthYearOnly: pick('birthYearOnly'),
        personNameMask: pick('personNameMask'), hipaaFull: pick('hipaaFull'),
        quasiGeneralize: pick('quasiGeneralize')
      };
    },
    /* 国家 → 大区（与 Python COUNTRY_TO_REGION 逐字对齐） */
    COUNTRY_TO_REGION: {
      CN: 'ASIA', CHN: 'ASIA', CHINA: 'ASIA', '\u4e2d\u56fd': 'ASIA',
      JP: 'ASIA', JPN: 'ASIA', KR: 'ASIA', KOR: 'ASIA', IND: 'ASIA',
      US: 'AMERICAS', USA: 'AMERICAS', CA: 'AMERICAS', CAN: 'AMERICAS',
      BR: 'AMERICAS', MX: 'AMERICAS',
      GB: 'EMEA', UK: 'EMEA', DE: 'EMEA', FR: 'EMEA', ES: 'EMEA',
      IT: 'EMEA', NL: 'EMEA', CH: 'EMEA', AU: 'EMEA', NZ: 'EMEA'
    },
    QUASI_KEEP: {
      SEX: ['M','F','MALE','FEMALE','U','UNKNOWN','UNK'],
      RACE: ['WHITE','BLACK','ASIAN','AMERICAN INDIAN','PACIFIC ISLANDER','OTHER'],
      ETHNIC: ['HISPANIC','LATINO','NOT HISPANIC','NOT LATINO','OTHER']
    },

    _hash01: function (s) {
      var h = 0;
      for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
      return Math.abs(h);
    },
    _offset: function (study) { return 100 + (this._hash01('date-shift:' + study) % 900); },
    _isID: function (c) { c = String(c || '').toUpperCase(); return c === 'USUBJID' || c === 'SUBJID'; },
    _isSite: function (c) { c = String(c || '').toUpperCase(); return c === 'SITEID' || c === 'INVID'; },
    _isDate: function (c) { return /DTC$|DT$/.test(String(c || '').toUpperCase()); },
    _isText: function (c) { var u = String(c || '').toUpperCase(); return /TERM$/.test(u) || u.indexOf('COMMENT') >= 0; },
    _isAge: function (c) { var u = String(c || '').toUpperCase(); return u === 'AGE' || u === 'AGEU'; },
    _isBirth: function (c) { var u = String(c || '').toUpperCase(); return u === 'BRTHDTC' || u === 'BRTHDYR'; },
    _isCountry: function (c) { var u = String(c || '').toUpperCase(); return u === 'COUNTRY' || u === 'COUNTR'; },
    _isZip: function (c) { var u = String(c || '').toUpperCase(); return u === 'ZIP' || u === 'POSTALCD' || u === 'POSTCD'; },
    _isPerson: function (c) { var u = String(c || '').toUpperCase(); return ['INVNAM','INVNAME','IECAN','PHYSICIAN','INVESTIGATOR','AUTHOR'].indexOf(u) >= 0; },
    _isQuasi: function (c) { var u = String(c || '').toUpperCase(); return u === 'SEX' || u === 'RACE' || u === 'ETHNIC'; },
    /* 混合回查（2026-11-22）：从文件名推断域，供结果条目按 domain/row/col 定位原值。 */
    _inferDomain: function (name) {
      return String(name || '').split(/[\\/]/).pop().replace(/\.(csv|tsv|txt)$/i, '').toUpperCase();
    },
    _generalizeAge: function (v) {
      var n = parseFloat(String(v).trim());
      return isNaN(n) ? String(v) : (n >= 90 ? '>=90' : String(v));
    },
    _coarsenCountry: function (v) {
      var k = String(v).trim().toUpperCase();
      return this.COUNTRY_TO_REGION[k] || 'OTHER';
    },
    _coarsenZip: function (v) {
      var s = String(v).trim().replace(/[^\dA-Za-z]/g, '');
      return s.length >= 3 ? s.slice(0, 3) + '**' : '**';
    },
    _generalizeQuasi: function (col, v) {
      var keep = this.QUASI_KEEP[String(col || '').toUpperCase()];
      if (!keep) return String(v);
      return keep.indexOf(String(v).trim().toUpperCase()) >= 0 ? String(v) : 'OTHER';
    },
    /* 基础 PII + 可选深度层（顺序与 Python _PII_DEEP_PATTERNS 逐字对齐：
       带标签标识符先于纯数字邮编，避免 "MRN: 12345" 被 <ZIP> 抢先匹配）。 */
    _scrub: function (s, deep) {
      var out = String(s)
        .replace(/(?<!\d)\d{17}[\dXx](?!\d)/g, '<ID>')
        .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '<PHONE>')
        .replace(/[A-Za-z0-9.+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/g, '<EMAIL>');
      if (deep) {
        out = out
          .replace(/\b(?:MRN|medical record)[:\s]*#?\d+\b/gi, '<MRN>')
          .replace(/\b(?:account|acct)[:\s]*#?\d{6,}\b/gi, '<ACCOUNT>')
          .replace(/\b(?:license|certificate|cert)[:\s]*#?\d{6,}\b/gi, '<LICENSE>')
          .replace(/\b(?:fax|facsimile)[:\s]*\d{3}[-.]?\d{3}[-.]?\d{4}\b/gi, '<FAX>')
          .replace(/(?<!\d)\d{3}[-. ]?\d{2}[-. ]?\d{4}(?!\d)/g, '<SSN>')
          .replace(/(?<!\d)(?:\d{1,3}\.){3}\d{1,3}(?!\d)/g, '<IP>')
          .replace(/(?<!\d)\d{5}(?:-\d{4})?(?!\d)/g, '<ZIP>')
          .replace(/https?:\/\/[^\s]+/gi, '<URL>')
          .replace(/[\u4e00-\u9fa5]{2,4}(?:省|市|区|县|街道|路|号)[\u4e00-\u9fa5\d]*/g, '<ADDRESS>')
          .replace(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}\b/g, '<NAME>');
      }
      return out;
    },
    _shiftDate: function (iso, days) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); },
    _unshiftDate: function (iso, days) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); },

    csvParse: function (text) {
      var rows = [], row = [], cur = '', q = false;
      for (var i = 0; i < text.length; i++) {
        var c = text[i];
        if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
        else if (c === '"') q = true;
        else if (c === ',') { row.push(cur); cur = ''; }
        else if (c === '\n' || c === '\r') {
          if (c === '\r' && text[i + 1] === '\n') i++;
          row.push(cur); cur = '';
          if (row.length > 1 || row[0] !== '') rows.push(row);
          row = [];
        } else cur += c;
      }
      if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
      if (!rows.length) return { header: [], rows: [] };
      var header = rows[0].map(function (h) { return h.trim(); }), out = [];
      for (var j = 1; j < rows.length; j++) {
        var o = {};
        header.forEach(function (h, k) { o[h] = rows[j][k] !== undefined ? rows[j][k] : ''; });
        out.push(o);
      }
      return { header: header, rows: out };
    },
    csvSerialize: function (header, rows) {
      function esc(v) { var s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
      return [header.map(esc).join(',')].concat(rows.map(function (r) { return header.map(function (h) { return esc(r[h]); }).join(','); })).join('\n');
    },

    /* 一次运行：对上传的 CSV 文件数组做商业词表屏蔽 + 可选隐私层，返回脱敏文件 + 映射表。
       files=[{name,csv}]；opts={terms:[{t,code}], privacy:bool, dateShift:bool}。
       隐私开关仅作参数；能力可用性由调用方先查 WBCapabilities.flags()。 */
    applyFiles: function (files, opts) {
      opts = opts || {};
      var self = this;
      /* 档位预设（统一入口）+ 显式覆盖。不传 preset 且 opts 全空时 = 旧版默认全关。 */
      var o = this._resolveOpts(opts.preset, opts);
      var privacy = o.privacy, dateShift = o.dateShift;
      var deep = o.phiDeepScrub || o.hipaaFull;
      var terms = (opts.terms || []).slice().sort(function (a, b) { return b.t.length - a.t.length; });
      var termHits = {};
      function termRepl(s) {
        for (var i = 0; i < terms.length; i++) {
          var t = terms[i].t, code = terms[i].code;
          if (t && s.indexOf(t) >= 0) {
            if (!termHits[t]) {
              var n = 1;
              Object.keys(termHits).forEach(function (k) { if (termHits[k][0] === code) n++; });
              termHits[t] = [code, '<' + code + '_' + ('0' + n).slice(-2) + '>'];
            }
            s = s.split(t).join(termHits[t][1]);
          }
        }
        return s;
      }
      var parsed = (files || []).map(function (f) {
        var p = self.csvParse(f.csv);
        return { name: f.name, header: p.header, rows: p.rows };
      });
      var study = '';
      for (var a = 0; a < parsed.length && !study; a++) {
        for (var b = 0; b < parsed[a].rows.length; b++) {
          if (parsed[a].rows[b].STUDYID) { study = String(parsed[a].rows[b].STUDYID); break; }
        }
      }
      if (!study) study = 'study-' + parsed.length + 'files';
      var offset = this._offset(study);
      var subjects = {}, sites = {}, persons = {}, datesPartial = {};
      /* 2026-11-22 混合回查：泛化项出站语义不变，原值按域/行/列留本机映射表。 */
      var generalizations = [];
      function recordGen(file, domain, ri, col, kind, orig, deid) {
        if (String(orig) !== String(deid)) generalizations.push({
          domain: String(domain || '').toUpperCase(), file: String(file || ''),
          row: ri, col: String(col || '').toUpperCase(), kind: kind,
          deid: String(deid), orig: String(orig)
        });
      }
      if (privacy || o.personNameMask) {
        var sorted = parsed.slice().sort(function (x, y) { return x.name < y.name ? -1 : 1; });
        sorted.forEach(function (p) {
          p.rows.forEach(function (r) {
            Object.keys(r).forEach(function (c) {
              var cu = String(c || '').toUpperCase(), v = String(r[c] == null ? '' : r[c]).trim();
              if (!v) return;
              if (privacy && self._isID(cu) && !(v in subjects)) subjects[v] = 'S-' + ('000' + (Object.keys(subjects).length + 1)).slice(-4);
              if (privacy && self._isSite(cu) && !(v in sites)) sites[v] = 'SITE-' + ('00' + (Object.keys(sites).length + 1)).slice(-3);
              if (o.personNameMask && self._isPerson(cu) && !(v in persons)) persons[v] = 'PERS-' + ('00' + (Object.keys(persons).length + 1)).slice(-3);
            });
          });
        });
      }
      var out = [];
      parsed.forEach(function (p) {
        var rows = p.rows.map(function (r, ri) {
          var nr = {};
          Object.keys(r).forEach(function (c) {
            var cu = String(c || '').toUpperCase(), raw = r[c];
            var origVal = String(raw == null ? '' : raw).trim();
            var v = origVal;
            if (terms.length) v = termRepl(v);
            /* 优先级：ID/站点/人名伪名 → 出生只留年 → 日期偏移 → 年龄泛化 →
               地理降级 → 准标识符泛化 → 文本 PHI 清洗（与 Python apply_datasets 对齐） */
            if (privacy && self._isID(cu) && v && subjects[v]) nr[c] = subjects[v];
            else if (privacy && self._isSite(cu) && v && sites[v]) nr[c] = sites[v];
            else if (o.personNameMask && self._isPerson(cu) && v && persons[v]) nr[c] = persons[v];
            else if (o.birthYearOnly && self._isBirth(cu) && v) {
              var ym = v.match(/^(\d{4})/); var nd = ym ? ym[1] : v;
              nr[c] = nd; recordGen(p.name, self._inferDomain(p.name), ri, c, 'birth_year_only', origVal, nd);
            }
            else if (dateShift && self._isDate(cu) && /^\d{4}-\d{2}-\d{2}$/.test(v)) nr[c] = self._shiftDate(v, offset);
            else if (dateShift && self._isDate(cu) && /^\d{4}(-\d{2})?$/.test(v)) { var key = '<PD:' + cu + '|' + v + '>'; if (!(key in datesPartial)) datesPartial[key] = v; nr[c] = key; }
            else if (o.ageGeneralize && self._isAge(cu) && v) {
              var ndAge = self._generalizeAge(v);
              nr[c] = ndAge; recordGen(p.name, self._inferDomain(p.name), ri, c, 'age_generalize', origVal, ndAge);
            }
            else if (o.geoCoarsen && self._isCountry(cu) && v) {
              var ndCountry = self._coarsenCountry(v);
              nr[c] = ndCountry; recordGen(p.name, self._inferDomain(p.name), ri, c, 'geo_country', origVal, ndCountry);
            }
            else if (o.geoCoarsen && self._isZip(cu) && v) {
              var ndZip = self._coarsenZip(v);
              nr[c] = ndZip; recordGen(p.name, self._inferDomain(p.name), ri, c, 'geo_zip', origVal, ndZip);
            }
            else if (o.quasiGeneralize && self._isQuasi(cu) && v) {
              var ndQuasi = self._generalizeQuasi(cu, v);
              nr[c] = ndQuasi; recordGen(p.name, self._inferDomain(p.name), ri, c, 'quasi_generalize', origVal, ndQuasi);
            }
            else if ((privacy || deep) && self._isText(cu) && v) {
              var ndText = self._scrub(v, deep);
              nr[c] = ndText; recordGen(p.name, self._inferDomain(p.name), ri, c, 'phi_scrub', origVal, ndText);
            }
            else nr[c] = v;   // 2026-11-21 修正：v 已过 termRepl（商业词替换），不得回退用 raw 丢失屏蔽
          });
          return nr;
        });
        out.push({ name: p.name.replace(/\.csv$/i, '_deid.csv'), csv: self.csvSerialize(p.header, rows) });
      });
      /* v6：泛化项不再标不可逆——原值按定位键留 generalizations，结果回本机后回查还原。
         irreversible 保留空数组兼容旧消费者。 */
      var mapping = {
        version: 6, study: study, date_offset_days: offset, created: new Date().toISOString(),
        preset: opts.preset || 'custom', options: o,
        privacy: privacy, date_shift: dateShift, irreversible: [],
        subjects: invert(subjects), sites: invert(sites), persons: invert(persons),
        dates_partial: datesPartial, terms: invert(termHits, true),
        generalizations: generalizations,
        reversible_via: { generalizations: generalizations.map(function (g) { return g.kind; })
          .filter(function (k, i, a) { return a.indexOf(k) === i; }).sort() }
      };
      function invert(obj, byValue) {
        var r = {};
        /* 2026-11-22 修正：原实现 byValue=false 分支误写 r[obj[k]]=obj[k]（伪名→伪名），
           导致 subjects/sites/persons 反映射失效。正确应为 r[key]=原 key：
           obj={原文:伪名} → invert → {伪名:原文}；termHits={term:[code,ph]} 走 byValue=true。 */
        Object.keys(obj).forEach(function (k) { r[byValue ? obj[k][1] : obj[k]] = k; });
        return r;
      }
      this.MAPPING = mapping;
      return { files: out, mapping: mapping };
    },

    /* 正向：sae_log / audit_events 等辅助对象同步脱敏（复用本次 applyFiles 的 MAPPING）。 */
    mapObject: function (obj) {
      if (!this.MAPPING) return obj;
      var self = this, m = this.MAPPING;
      function orig2pseudo(s) {
        var t = String(s);
        Object.keys(m.terms || {}).forEach(function (o) { t = t.split(o).join(m.terms[o]); });
        if (m.privacy) {
          Object.keys(m.subjects || {}).forEach(function (o) { t = t.split(o).join(m.subjects[o]); });
          Object.keys(m.sites || {}).forEach(function (o) { t = t.split(o).join(m.sites[o]); });
        }
        Object.keys(m.persons || {}).forEach(function (o) { t = t.split(o).join(m.persons[o]); });
        if (m.date_shift) t = t.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, function (d) { return self._shiftDate(d, m.date_offset_days); });
        return t;
      }
      return JSON.parse(orig2pseudo(JSON.stringify(obj)));
    },

    /* 反映射（CSV 引擎口径）：伪名/站点/部分日期/占位符/泛化值 → 原始，日期逆偏移。
       2026-11-22 起复用 _remapString，后者按 ctx 做泛化原值回查。 */
    _remapCsvString: function (s, ctx) { return this._remapString(s, ctx); },
    remapResult: function (r) {
      var self = this;
      if (!this.MAPPING || !r) return;
      if (r.issues) r.issues = r.issues.map(function (row, i) { return self._remapRowsCsv(row, i); });
      if (r.rows) r.rows = r.rows.map(function (row, i) { return self._remapRowsCsv(row, i); });
      if (r.summaries) { try { r.summaries = JSON.parse(self._remapCsvString(JSON.stringify(r.summaries), null)); } catch (e) { /* keep */ } }
      /* 2026-11-22：结构自检结果嵌在 report.issues（不同于常规 issues），同样自动反映射——
         保证「下载/查看结果即原文」在所有结果路径成立，不留脱敏值死角。 */
      if (r.report && r.report.issues) {
        r.report.issues = r.report.issues.map(function (row, i) { return self._remapRowsCsv(row, i); });
      }
      if (r.report && r.report.summary) {
        try { r.report.summary = self._remapCsvString(r.report.summary, null); } catch (e) { /* keep */ }
      }
    },
    _remapRowsCsv: function (row, idx) {
      var self = this, ctx = this._rowCtx(row, idx), o = {};
      Object.keys(row || {}).forEach(function (k) { o[k] = typeof row[k] === 'string' ? self._remapCsvString(row[k], ctx) : row[k]; });
      return o;
    }
  };

  window.WBDeid = WBDeid;
})();

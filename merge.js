/* ============================================================
 * merge.js — 上传总表与已有数据的「增量比对」
 *
 * 用途：项目人员上传的 Excel 里往往同时含有前几期已录过的数据
 *       和本期新增数据。本模块把上传的每一行归类为：
 *         same     与已有记录完全一致 → 跳过，避免重复录入
 *         added    已有数据中找不到 → 新增
 *         conflict 能对应到已有记录，但内容被改动过 → 标红，交用户修改
 *
 * 判定口径（可在页面说明里看到）：
 *   - 内容指纹：所有「可编辑字段」的值拼成字符串，完全相同才算 same
 *   - 行身份：施工日期 + 隧道名称 + 循环起止里程（缺日期时退化为
 *             隧道 + 围岩 + 关键指标），用于把上传行配对到已有行
 *
 * 依赖：processor.js（P.FIELDS / P.FIELDS[].label）
 * 暴露：window.Merge
 * ============================================================ */
(function (global) {
  'use strict';
  var P = global.Processor;
  var EDITABLE = (P && P.FIELDS ? P.FIELDS : []).filter(function (f) {
    return f.type !== 'derived';
  });

  function pad(n) { return String(n).length < 2 ? '0' + n : '' + n; }
  function val(v) { return (v === null || v === undefined) ? '' : String(v); }

  // 统一日期写法：2026.12.4 / 2026-12-04 / 12.4 → 可比较的字符串
  function normDate(v) {
    var s = String(v == null ? '' : v);
    var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (m) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
    m = s.match(/(?:^|\D)(\d{1,2})\D+(\d{1,2})(?:\D|$)/);
    if (m) return '____-' + pad(m[1]) + '-' + pad(m[2]);
    return s.replace(/\s+/g, '');
  }
  function normText(v) { return String(v == null ? '' : v).replace(/\s+/g, '').toLowerCase(); }

  // 行身份：判断「是不是同一条循环记录」
  function identity(r) {
    var tunnel = normText(r.tunnel);
    var date = normDate(r.date);
    var sm = normText(r.startMile);
    var em = normText(r.endMile);
    if (tunnel && date) return ['D', tunnel, date, sm, em].join('|');
    if (tunnel) return ['T', tunnel, normText(r.rock), val(r.avgLinearOver), val(r.maxOver), val(r.shotActual)].join('|');
    return ['C', val(r.date), val(r.rock), val(r.avgLinearOver), val(r.shotActual)].join('|');
  }

  // 内容指纹：所有可编辑字段的值按顺序拼接，完全相同才算「一样」
  function fingerprint(r) {
    return EDITABLE.map(function (f) { return val(r[f.k]); }).join('\u0001');
  }

  // 列出两条记录之间被改动的字段
  function diffOf(a, b) {
    var out = [];
    EDITABLE.forEach(function (f) {
      var x = val(a[f.k]), y = val(b[f.k]);
      if (x !== y) out.push({ key: f.k, label: f.label, old: x, neu: y });
    });
    return out;
  }

  /**
   * 比对上传数据与已有数据
   * @param {Array} uploaded  上传表解析出的行（已经过 normalizeRow）
   * @param {Array} existing  已有全部期次的行（会读取 __ownerPeriod）
   * @returns {{inputCount:number,sameCount:number,addedCount:number,
   *            conflictCount:number,conflicts:Array,rows:Array}}
   *          rows 只含 added + conflict，每条带 __merge/__diff 标记
   */
  function compare(uploaded, existing) {
    uploaded = uploaded || [];
    existing = existing || [];
    // 上传文件内部（多 Sheet / 同一表重复行）若同一循环出现多次，先按循环唯一键去重
    if (P && P.dedupeRows) uploaded = P.dedupeRows(uploaded);

    var exact = {};
    var byId = {};
    existing.forEach(function (r, idx) {
      exact[fingerprint(r)] = true;
      var k = identity(r);
      (byId[k] || (byId[k] = [])).push({ row: r, idx: idx, claimed: false });
    });

    var rows = [], conflicts = [], nSame = 0, nAdded = 0;
    uploaded.forEach(function (u, ui) {
      // 1) 完全一致 → 重复，直接跳过
      if (exact[fingerprint(u)]) { nSame++; return; }

      // 2) 找同身份、尚未被配对的已有行
      var list = byId[identity(u)] || [];
      var hit = null;
      for (var i = 0; i < list.length; i++) {
        if (!list[i].claimed) { hit = list[i]; break; }
      }

      var c = Object.assign({}, u);
      if (hit) {
        hit.claimed = true;
        var diffs = diffOf(hit.row, u);
        c.__merge = 'conflict';
        c.__diff = diffs;
        c.__matchPeriod = hit.row.__ownerPeriod || '';
        conflicts.push({ row: c, diffs: diffs, index: ui });
      } else {
        c.__merge = 'added';
        c.__diff = [];
        nAdded++;
      }
      rows.push(c);
    });

    return {
      inputCount: uploaded.length,
      sameCount: nSame,
      addedCount: nAdded,
      conflictCount: conflicts.length,
      conflicts: conflicts,
      rows: rows
    };
  }

  global.Merge = {
    compare: compare, identity: identity, fingerprint: fingerprint,
    diffOf: diffOf, normDate: normDate, EDITABLE: EDITABLE
  };
})(window);

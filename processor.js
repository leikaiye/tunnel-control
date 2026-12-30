/* ============================================================
 * processor.js — 010 报送表解析 + 全字段在线填报 + 自动归纳
 * 依据两张真实表反推的字段映射与统计规则
 *  - 010 报送表共 49 列(A=0 ... AW=48)，两级表头，数据从第5行起
 *  - 平均超挖 = 平均线性超挖(AD列)的平均值
 *  - 消耗系数 = 实耗量/应耗量
 * ============================================================ */
(function (global) {
  'use strict';

  // ===== 完整 49 列字段定义（顺序严格对应 010 表 A..AW）=====
  // type: num=数字输入, text=文本输入, derived=自动计算(只读)
  // group: 两级表头的分组
  var FIELDS = [
    {k:'seq',           label:'序号',                 group:'基础信息', type:'text'},
    {k:'date',          label:'施工日期',             group:'基础信息', type:'text', ph:'2026.12.4'},
    {k:'tunnel',        label:'隧道名称',             group:'基础信息', type:'text', required:true},
    {k:'startMile',     label:'循环起点里程',         group:'基础信息', type:'text'},
    {k:'endMile',       label:'循环终点里程',         group:'基础信息', type:'text'},
    {k:'rock',          label:'围岩等级',             group:'基础信息', type:'text', ph:'Ⅲ/Ⅳ/Ⅴ'},
    {k:'owner',         label:'现场管控责任人/职务',   group:'基础信息', type:'text'},
    {k:'deform',        label:'预留变形量及依据(cm)',  group:'基础信息', type:'text'},
    {k:'method',        label:'开挖方法',             group:'基础信息', type:'text'},
    {k:'machine',       label:'大机配套现场情况',      group:'基础信息', type:'text'},
    {k:'blastTech',     label:'爆破工艺',             group:'基础信息', type:'text'},
    {k:'supportTech',   label:'初支工艺',             group:'基础信息', type:'text'},
    {k:'advance',       label:'循环进尺(m)',          group:'基础信息', type:'text', ph:'要求/实际'},
    {k:'hours',         label:'循环用时(h)',          group:'基础信息', type:'num'},
    {k:'rebound',       label:'喷射混凝土回弹率',      group:'基础信息', type:'text'},
    {k:'designShot',    label:'设计喷射砼厚度(cm)',    group:'基础信息', type:'num'},
    {k:'actualShot',    label:'实际喷射砼厚度(cm)',    group:'基础信息', type:'num'},
    {k:'designVol',     label:'设计开挖方量(m³)',      group:'基础信息', type:'num'},
    {k:'designLin',     label:'设计衬砌砼厚度(cm)',    group:'基础信息', type:'num'},
    {k:'actualLin',     label:'实际衬砌砼厚度(cm)',    group:'基础信息', type:'num'},

    {k:'E',             label:'周边眼间距E(cm)',      group:'爆破设计情况', type:'num'},
    {k:'W',             label:'周边眼抵抗线W(cm)',    group:'爆破设计情况', type:'num'},
    {k:'EW',            label:'相对距离(E/W)',        group:'爆破设计情况', type:'derived'},
    {k:'chargeStruct',  label:'周边眼装药结构',        group:'爆破设计情况', type:'text'},
    {k:'holes',         label:'炮孔总数(个)',         group:'爆破设计情况', type:'num'},
    {k:'holeCheck',     label:'现场验孔情况',          group:'爆破设计情况', type:'text'},
    {k:'explosive',     label:'循环炸药量(kg)',        group:'爆破设计情况', type:'num'},
    {k:'explosiveUnit', label:'炸药单耗(kg/m³)',       group:'爆破设计情况', type:'derived'},

    {k:'maxOver',       label:'最大超挖(cm)',         group:'超欠挖(cm)', type:'num'},
    {k:'avgLinearOver', label:'平均线性超挖(cm)',      group:'超欠挖(cm)', type:'num'},
    {k:'maxUnder',      label:'最大欠挖(cm)',         group:'超欠挖(cm)', type:'num'},
    {k:'avgUnder',      label:'平均欠挖(cm)',         group:'超欠挖(cm)', type:'num'},

    {k:'shotShould',    label:'应耗量',  group:'喷射混凝土消耗(m³)', type:'num', sub:'喷砼'},
    {k:'shotActual',    label:'实耗量',  group:'喷射混凝土消耗(m³)', type:'num', sub:'喷砼'},
    {k:'shotOver',      label:'超耗量',  group:'喷射混凝土消耗(m³)', type:'derived', sub:'喷砼'},
    {k:'shotCoef',      label:'消耗系数',group:'喷射混凝土消耗(m³)', type:'derived', sub:'喷砼'},

    {k:'wallShould',    label:'应耗量',  group:'拱墙衬砌砼消耗(m³)', type:'num'},
    {k:'wallActual',    label:'实耗量',  group:'拱墙衬砌砼消耗(m³)', type:'num'},
    {k:'wallOver',      label:'超耗量',  group:'拱墙衬砌砼消耗(m³)', type:'derived'},
    {k:'wallCoef',      label:'消耗系数',group:'拱墙衬砌砼消耗(m³)', type:'derived'},

    {k:'invertShould',  label:'应耗量',  group:'仰拱衬砌砼消耗(m³)', type:'num'},
    {k:'invertActual',  label:'实耗量',  group:'仰拱衬砌砼消耗(m³)', type:'num'},
    {k:'invertOver',    label:'超耗量',  group:'仰拱衬砌砼消耗(m³)', type:'derived'},
    {k:'invertCoef',    label:'消耗系数',group:'仰拱衬砌砼消耗(m³)', type:'derived'},

    {k:'fillShould',    label:'应耗量',  group:'仰拱填充砼消耗(m³)', type:'num'},
    {k:'fillActual',    label:'实耗量',  group:'仰拱填充砼消耗(m³)', type:'num'},
    {k:'fillOver',      label:'超耗量',  group:'仰拱填充砼消耗(m³)', type:'derived'},
    {k:'fillCoef',      label:'消耗系数',group:'仰拱填充砼消耗(m³)', type:'derived'},

    {k:'note',          label:'还需特别说明的事项', group:'备注', type:'text'}
  ];

  var FIELD_KEYS = FIELDS.map(function(f){return f.k;});
  var LABEL_MAP = {}; FIELDS.forEach(function(f){LABEL_MAP[f.k]=f.label;});

  // 围岩等级标准取值（在线填报下拉选项、解析时统一替换成这些）
  var ROCK_OPTIONS = ['Ⅰ','Ⅱ','Ⅲ','Ⅳ','Ⅴ'];
  FIELDS.forEach(function(f){ if(f.k==='rock') f.options = ROCK_OPTIONS; });

  // 兼容旧代码里 window.Processor.HEADERS 的用法
  var HEADERS = LABEL_MAP;

  var COL = {}; FIELD_KEYS.forEach(function(k,i){COL[k]=i;});

  function toNum(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = String(v).trim();
    if (s === '/' || s === '—' || s === '-') return null;
    var m = s.match(/-?\d+(?:\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  }
  function advanceNum(v) {
    if (v === null || v === undefined) return null;
    var s = String(v);
    var m = s.match(/实际[：:\s]*([\d.]+)/);
    if (m) return parseFloat(m[1]);
    return toNum(s);
  }
  // 围岩等级：任何写法统一为罗马数字 Ⅰ/Ⅱ/Ⅲ/Ⅳ/Ⅴ
  // 兼容：1/2/3/4/5、一/二/三/四/五、壹/贰/叁/肆/伍、I/II/III/IV/V、全角字符、带“级/围岩/类”等说明
  var ROCK_ALIAS = {
    'Ⅰ':'Ⅰ','I':'Ⅰ','1':'Ⅰ','一':'Ⅰ','壹':'Ⅰ',
    'Ⅱ':'Ⅱ','II':'Ⅱ','2':'Ⅱ','二':'Ⅱ','贰':'Ⅱ','两':'Ⅱ',
    'Ⅲ':'Ⅲ','III':'Ⅲ','3':'Ⅲ','三':'Ⅲ','叁':'Ⅲ',
    'Ⅳ':'Ⅳ','IV':'Ⅳ','4':'Ⅳ','四':'Ⅳ','肆':'Ⅳ',
    'Ⅴ':'Ⅴ','V':'Ⅴ','5':'Ⅴ','五':'Ⅴ','伍':'Ⅴ'
  };
  // 夹杂写法时的匹配顺序（长罗马数字优先，避免 III 被 II/I 抢先匹配，IV 被 V 抢先匹配）
  var ROCK_ALIAS_ORDER = ['III','IV','II','V','I','Ⅲ','Ⅳ','Ⅱ','Ⅴ','Ⅰ','3','4','2','5','1','三','四','二','五','一','叁','肆','贰','伍','壹'];
  function normRock(v) {
    if (v === null || v === undefined) return '';
    var raw = String(v).trim();
    if (!raw) return '';
    // 全角转半角
    var s = '';
    for (var i=0;i<raw.length;i++) {
      var c = raw.charCodeAt(i);
      if (c === 0x3000) s += ' ';
      else if (c >= 0xFF01 && c <= 0xFF5E) s += String.fromCharCode(c - 0xFEE0);
      else s += raw.charAt(i);
    }
    s = s.toUpperCase().replace(/\s+/g,'')
         .replace(/^[（(【\[：:]+|[)）】\]：:]+$/g,'')
         .replace(/级围岩|围岩等级|围岩级别|围岩|等级|级别|类|级/g,'');
    if (!s) return '';
    if (Object.prototype.hasOwnProperty.call(ROCK_ALIAS, s)) return ROCK_ALIAS[s];
    for (var j=0;j<ROCK_ALIAS_ORDER.length;j++) {
      if (s.indexOf(ROCK_ALIAS_ORDER[j]) >= 0) return ROCK_ALIAS[ROCK_ALIAS_ORDER[j]];
    }
    return raw;
  }
  function clean(v) { return (v===null||v===undefined)?'':String(v).trim(); }
  function r3(v){ return v===null?null:+v.toFixed(3); }

  // 清洗 + 派生计算：在线填报保存前、上传解析后都调用
  function normalizeRow(r){
    var o = {};
    FIELDS.forEach(function(f){ o[f.k] = (r[f.k]===undefined||r[f.k]===null)?'':r[f.k]; });
    // 数字字段规整
    ['hours','designShot','actualShot','designVol','designLin','actualLin',
     'E','W','holes','explosive','maxOver','avgLinearOver','maxUnder','avgUnder',
     'shotShould','shotActual','wallShould','wallActual','invertShould','invertActual',
     'fillShould','fillActual'].forEach(function(k){ o[k]=toNum(o[k]); });
    o.advance = advanceNum(o.advance);
    o.rock = normRock(o.rock);
    // 派生：相对距离 E/W
    o.EW = (o.E!==null && o.W) ? r3(o.E/o.W) : null;
    // 派生：炸药单耗
    o.explosiveUnit = (o.explosive!==null && o.designVol) ? r3(o.explosive/o.designVol) : null;
    // 派生：各组超耗量 / 消耗系数
    [['shot',''],['wall',''],['invert',''],['fill','']].forEach(function(pair){
      var p=pair[0];
      var should=o[p+'Should'], actual=o[p+'Actual'];
      o[p+'Over'] = (should!==null&&actual!==null)?r3(actual-should):null;
      o[p+'Coef'] = (should)?r3(actual/should):null;
    });
    return o;
  }

  function findDataStart(aoa) {
    for (var i=0;i<aoa.length;i++) {
      var a = aoa[i] || [];
      if (clean(a[0]) === '序号' && clean(a[2]) === '隧道名称') {
        for (var j=i+1;j<Math.min(i+4,aoa.length);j++) {
          var b = aoa[j] || [];
          if (clean(b[20]).indexOf('周边眼间距')>=0) return j+1;
        }
        return i+1;
      }
    }
    return -1;
  }

  // 解析单个 sheet 的数据区（找不到 010 表头则返回 null，表示不是数据表）
  function parseSheet(aoa) {
    var start = findDataStart(aoa);
    if (start < 0) return null;
    var rows = [];
    for (var i=start;i<aoa.length;i++) {
      var a = aoa[i] || [];
      var tunnel = clean(a[COL.tunnel]);
      if (!tunnel) continue;
      var raw = {};
      FIELD_KEYS.forEach(function(k){ raw[k] = a[COL[k]]; });
      rows.push(normalizeRow(raw));
    }
    return rows;
  }

  // 归一化日期为 yyyy-mm-dd（只用数字顺序做键，兼容 2026.12.4 / 2026-12-04 / 12.4）
  function normIdDate(v) {
    var s = String(v == null ? '' : v);
    var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (m) return m[1]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[3]).slice(-2);
    m = s.match(/(?:^|\D)(\d{1,2})\D+(\d{1,2})(?:\D|$)/);
    if (m) return '____-'+('0'+m[1]).slice(-2)+'-'+('0'+m[2]).slice(-2);
    return s.replace(/\s+/g, '');
  }
  function idText(v){ return String(v == null ? '' : v).replace(/\s+/g, '').toLowerCase(); }
  function idVal(v){ return (v === null || v === undefined) ? '' : String(v).trim(); }

  // 循环记录唯一键：同一天 + 同一隧道 + 同一循环起止里程 = 同一次循环
  // 用于多 Sheet 合并、跨期按日汇总时去重，避免同一循环被重复统计
  function cycleKey(r) {
    r = r || {};
    var tunnel = idText(r.tunnel);
    var date = normIdDate(r.date);
    var sm = idText(r.startMile), em = idText(r.endMile);
    if (tunnel && date && (sm || em)) return ['D', tunnel, date, sm, em].join('|');
    if (tunnel) return ['T', tunnel, idText(r.rock), idVal(r.avgLinearOver), idVal(r.maxOver), idVal(r.shotActual), date, sm, em].join('|');
    return ['C', date, idText(r.rock), idVal(r.avgLinearOver), idVal(r.maxOver), idVal(r.shotActual), tunnel, sm, em].join('|');
  }

  // 行完整度：非派生、非序号字段中有值的个数。同一循环在多处出现且内容有差异时，保留信息更全的一条
  function rowRichness(r) {
    if (!r) return 0;
    var n = 0;
    FIELDS.forEach(function(f){
      if (f.k === 'seq' || f.type === 'derived') return;
      var v = r[f.k];
      if (v !== null && v !== undefined && String(v).trim() !== '') n++;
    });
    return n;
  }

  // 按循环唯一键去重（同一循环信息有差异时保留更完整的一条）
  function dedupeRows(rows) {
    var idx = {}, out = [];
    (rows || []).forEach(function(r){
      if (!r) return;
      var k = cycleKey(r);
      if (Object.prototype.hasOwnProperty.call(idx, k)) {
        var oi = idx[k];
        if (rowRichness(r) > rowRichness(out[oi])) out[oi] = r;
        return;
      }
      idx[k] = out.length;
      out.push(r);
    });
    return out;
  }

  // 解析 Excel → 完整字段行数组
  // 支持多 Sheet 工作簿：一个文件左下角有多个 Sheet（常按隧道或日期范围拆分）时，
  // 逐个 Sheet 识别 010 表头并读取，全部合并；非报送表 Sheet（封面/汇总等）自动跳过。
  // 多个 Sheet 存在重叠循环（同一 日期+隧道+起止里程）时自动去重，保留信息最全的一条。
  function parseWorkbook(arrayBuffer, opts) {
    var wb = XLSX.read(arrayBuffer, { type:'array' });
    var names = wb.SheetNames || [];
    var rows = [], idx = {}, sheetInfo = [], sawHeader = false, skipped = [];
    var rawCount = 0, dupCount = 0;
    names.forEach(function(name){
      var ws = wb.Sheets[name];
      if (!ws) return;
      var aoa = XLSX.utils.sheet_to_json(ws, { header:1, raw:false, defval:'' });
      var part = parseSheet(aoa);
      if (part === null) { skipped.push(name); return; }
      sawHeader = true;
      rawCount += part.length;
      part.forEach(function(r){
        var k = cycleKey(r);
        if (Object.prototype.hasOwnProperty.call(idx, k)) {
          dupCount++;
          var oi = idx[k];
          if (rowRichness(r) > rowRichness(rows[oi])) rows[oi] = r;
          return;
        }
        idx[k] = rows.length;
        rows.push(r);
      });
      sheetInfo.push({ name:name, count:part.length });
    });
    if (!rows.length) {
      if (sawHeader) throw new Error('未解析到任何有效数据行');
      throw new Error('未找到有效的报送表表头（需包含"序号/隧道名称/周边眼间距"）');
    }
    // 记录各 Sheet 解析情况（不可枚举，不污染行对象与本地存储）
    var info = { sheets:sheetInfo, skipped:skipped, rawCount:rawCount, duplicateCount:dupCount };
    try { Object.defineProperty(rows, '__sheets', { value:info, enumerable:false }); } catch(e){}
    if (opts && opts.detailed) return { rows:rows, sheets:sheetInfo, skipped:skipped, rawCount:rawCount, duplicateCount:dupCount };
    return rows;
  }

  function mean(arr) { return arr.length ? arr.reduce(function(a,b){return a+b;},0)/arr.length : null; }
  function maxWith(arr) {
    var best = null;
    arr.forEach(function(o){ if(o.v!==null && (!best || o.v>best.v)) best=o; });
    return best;
  }
  function round(v,n){ return v===null?null:+v.toFixed(n===undefined?2:n); }

  // 把施工日期解析成可比较的数值键（兼容 2026.12.4 / 2026-12-04 / 12.4 / 12/4）
  // 返回 year*10000+month*100+day，解析失败给一个很大的值排到最后
  function dateKey(s){
    var m=String(s==null?'':s).match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
    if(m) return (+m[1])*10000+(+m[2])*100+(+m[3]);
    m=String(s==null?'':s).match(/(?:^|\D)(\d{1,2})[.\-/](\d{1,2})(?:\D|$)/);
    if(m) return 900000+(+m[1])*100+(+m[2]);
    return 999999;
  }
  function sortByDate(list, getDate){
    return list.slice().sort(function(a,b){ return dateKey(getDate(a))-dateKey(getDate(b)); });
  }

  // 归纳为汇总表统计口径（兼容精简行与完整行）
  function consolidate(rows) {
    var byRock = {}, tunnels = {}, byDate = {};
    rows.forEach(function(r){
      var rock = r.rock || '未分类';
      if (!byRock[rock]) byRock[rock] = { over:[], coef:[], maxOver:[], rows:0 };
      if (r.avgLinearOver !== null && r.avgLinearOver !== undefined) byRock[rock].over.push(+r.avgLinearOver);
      if (r.shotCoef !== null && r.shotCoef !== undefined) byRock[rock].coef.push(+r.shotCoef);
      if (r.maxOver !== null && r.maxOver !== undefined) byRock[rock].maxOver.push(+r.maxOver);
      byRock[rock].rows++;
      var t = r.tunnel;
      if (!tunnels[t]) tunnels[t] = { over:[], coef:[], rows:0, rock:rock };
      if (r.avgLinearOver !== null && r.avgLinearOver !== undefined) tunnels[t].over.push(+r.avgLinearOver);
      if (r.shotCoef !== null && r.shotCoef !== undefined) tunnels[t].coef.push(+r.shotCoef);
      tunnels[t].rows++;
      var d = r.date || '未知日期';
      if (!byDate[d]) byDate[d] = { over:[], coef:[], rows:0 };
      if (r.avgLinearOver !== null && r.avgLinearOver !== undefined) byDate[d].over.push(+r.avgLinearOver);
      if (r.shotCoef !== null && r.shotCoef !== undefined) byDate[d].coef.push(+r.shotCoef);
      byDate[d].rows++;
    });
    var rockStats = {};
    Object.keys(byRock).forEach(function(k){
      var g = byRock[k];
      var maxOverEntry = maxWith(g.over.map(function(v,i){return {v:v,i:i};}));
      var maxCoefEntry = maxWith(g.coef.map(function(v,i){return {v:v,i:i};}));
      rockStats[k] = {
        rows: g.rows,
        avgOver: round(mean(g.over),1),
        maxAvgLinearOver: maxOverEntry ? round(maxOverEntry.v,1) : null,
        avgCoef: round(mean(g.coef),2),
        maxCoef: maxCoefEntry ? round(maxCoefEntry.v,2) : null
      };
    });
    Object.keys(byRock).forEach(function(k){
      var entries = rows.filter(function(r){ return (r.rock||'未分类')===k && r.avgLinearOver!=null; });
      if (rockStats[k].maxAvgLinearOver!==null) {
        var mo = entries.find(function(r){ return Math.abs(+r.avgLinearOver - rockStats[k].maxAvgLinearOver) < 0.05; });
        rockStats[k].maxOverTunnel = mo ? mo.tunnel : '';
      }
      var centries = rows.filter(function(r){ return (r.rock||'未分类')===k && r.shotCoef!=null; });
      if (rockStats[k].maxCoef!==null) {
        var mc = centries.find(function(r){ return Math.abs(+r.shotCoef - rockStats[k].maxCoef) < 0.005; });
        rockStats[k].maxCoefTunnel = mc ? mc.tunnel : '';
      }
    });
    var allOver = rows.map(function(r){return r.avgLinearOver;}).filter(function(v){return v!=null;}).map(Number);
    var allCoef = rows.map(function(r){return r.shotCoef;}).filter(function(v){return v!=null;}).map(Number);
    var overArr = rows.map(function(r){return r.maxOver;}).filter(function(v){return v!=null;}).map(Number);
    var gTotal = {
      rows: rows.length,
      avgOver: round(mean(allOver),1),
      maxOver: overArr.length?round(Math.max.apply(null,overArr),1):null,
      avgCoef: round(mean(allCoef),2),
      maxCoef: allCoef.length?round(Math.max.apply(null,allCoef),2):null,
      overStandardRate: round(100*allOver.filter(function(v){return v<=15;}).length/Math.max(allOver.length,1),1),
      coefStandardRate: round(100*allCoef.filter(function(v){return v<=2.0;}).length/Math.max(allCoef.length,1),1)
    };
    var tunnelRank = Object.keys(tunnels).map(function(t){
      return { tunnel:t, avgOver:round(mean(tunnels[t].over),1), avgCoef:round(mean(tunnels[t].coef),2), rows:tunnels[t].rows, rock:tunnels[t].rock };
    }).sort(function(a,b){return (b.avgOver||0)-(a.avgOver||0);});
    var daily = sortByDate(Object.keys(byDate), function(d){return d;}).map(function(d){
      return { date:d, avgOver:round(mean(byDate[d].over),1), avgCoef:round(mean(byDate[d].coef),2), rows:byDate[d].rows };
    });
    var dist = { '优秀(≤1.5)':0, '良好(1.5-2.5)':0, '偏高(2.5-3.5)':0, '超标(>3.5)':0 };
    allCoef.forEach(function(v){
      if (v<=1.5) dist['优秀(≤1.5)']++;
      else if (v<=2.5) dist['良好(1.5-2.5)']++;
      else if (v<=3.5) dist['偏高(2.5-3.5)']++;
      else dist['超标(>3.5)']++;
    });
    return { total: gTotal, byRock: rockStats, tunnels: tunnelRank, daily: daily, dist: dist, generatedAt: new Date().toISOString() };
  }

  function buildSummaryText(stats, rows) {
    stats = stats || { byRock:{} };
    var order = ['Ⅲ','Ⅳ','Ⅴ','Ⅱ'];
    var lines = [];
    order.forEach(function(k){
      var s = (stats.byRock||{})[k];
      if (!s || !s.rows) return;
      var txt = k+'级：平均超挖'+s.avgOver+'cm，最大平均线性超挖'+s.maxAvgLinearOver+'cm';
      if (s.maxOverTunnel) txt += '（'+s.maxOverTunnel+'）';
      txt += '；喷射混凝土平均消耗系数'+s.avgCoef;
      if (s.maxCoef!==null) {
        txt += '，最大消耗系数'+s.maxCoef;
        if (s.maxCoefTunnel) txt += '（'+s.maxCoefTunnel+'）';
      }
      txt += '。';
      lines.push(txt);
    });
    // 010 表最后一列「还需特别说明的事项」有内容的，逐条并入归纳摘要
    var notes = [], seenNote = {};
    (rows||[]).forEach(function(r){
      if(!r) return;
      var t = (r.note===null||r.note===undefined)?'':String(r.note).trim();
      if(!t) return;
      var parts=[];
      if(r.date) parts.push(String(r.date).trim());
      if(r.tunnel) parts.push(String(r.tunnel).trim());
      var line = (parts.length?parts.join(' · ')+'：':'')+t;
      if(seenNote[line]) return;
      seenNote[line]=1;
      notes.push(line);
    });
    if(notes.length){
      lines.push('【还需特别说明的事项】\n'+notes.map(function(n,i){return (i+1)+'. '+n;}).join('\n'));
    }
    return lines.join('\n') || '暂无可归纳的数据。';
  }

  function scores(stats) {
    stats = stats || {};
    var t = stats.total || {};
    var overScore = t.avgOver===null?0:Math.max(0,Math.min(100,100-(t.avgOver-10)*4));
    var coefScore = t.avgCoef===null?0:Math.max(0,Math.min(100,100-(t.avgCoef-1.2)*30));
    var stdScore = t.overStandardRate===null?0:Math.min(100,t.overStandardRate*1.4);
    var maxScore = t.maxOver===null?0:Math.max(0,Math.min(100,100-(t.maxOver-25)*2.5));
    var consistScore = stats.dist ? Math.max(0,100-(stats.dist['超标(>3.5)']||0)/Math.max(t.rows,1)*180) : 0;
    return {
      '超挖控制': round(overScore,0), '材料消耗': round(coefScore,0),
      '达标水平': round(stdScore,0), '极值管控': round(maxScore,0), '稳定性': round(consistScore,0),
      '综合': round(mean([overScore,coefScore,stdScore,maxScore,consistScore]),0)
    };
  }

  global.Processor = {
    FIELDS: FIELDS, FIELD_KEYS: FIELD_KEYS, COL: COL, HEADERS: HEADERS,
    ROCK_OPTIONS: ROCK_OPTIONS,
    parseWorkbook: parseWorkbook, normalizeRow: normalizeRow,
    consolidate: consolidate, buildSummaryText: buildSummaryText, scores: scores,
    toNum: toNum, advanceNum: advanceNum, normRock: normRock,
    dateKey: dateKey, sortByDate: sortByDate,
    cycleKey: cycleKey, rowRichness: rowRichness, dedupeRows: dedupeRows
  };
})(window);

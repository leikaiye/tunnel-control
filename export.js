/* ============================================================
 * export.js — 把归纳后的数据导出为与"汇总表"格式一致的 Excel
 * 完全复刻原表：49列(A..AW)、两级表头、标题/信息/摘要行、
 * 宋体字体、黄色摘要底纹、细边框、列宽、行高、合并单元格。
 * 依赖 xlsx-js-style（支持写样式），全局 XLSX。
 * ============================================================ */
(function (global) {
  'use strict';
  var P = global.Processor;
  var FIELDS = P.FIELDS;

  // 两级表头：按原表精确分组（组名 + 覆盖列范围 + 各列标签）
  // 原表行4为一级表头，行5为二级表头
  var HEAD_GROUPS = [
    { name: null, start: 0,  end: 19 },   // 基础信息：每列纵向合并 A4:A5
    { name: '爆破设计情况', start: 20, end: 27 },
    { name: '超欠挖（cm）', start: 28, end: 31 },
    { name: '喷射混凝土消耗（m³）', start: 32, end: 35 },
    { name: '拱墙衬砌混凝土消耗（m³）', start: 36, end: 39 },
    { name: '仰拱衬砌混凝土消耗（m³）', start: 40, end: 43 },
    { name: '仰拱填充混凝土消耗（m³）', start: 44, end: 47 },
    { name: null, start: 48, end: 48 }    // 备注：纵向合并
  ];

  // 原表二级表头重写（覆盖 processor 的简化 label，还原原文案）
  var SUB_LABELS = {
    deform:'预留变形量\n（cm）', method:'开挖方法', machine:'大机配套现场情况',
    advance:'循环进尺\n（m）', hours:'循环用时\n（h）', rebound:'喷射混凝土回弹率',
    designShot:'设计喷射混凝土厚度（cm）', actualShot:'实际喷射混凝土厚度（cm）',
    designVol:'设计开挖方量\n（m³）', designLin:'设计衬砌混凝土厚度（cm）',
    actualLin:'实际衬砌混凝土厚度（cm）',
    E:'周边眼间距E\n（cm）', W:'周边眼抵抗线W\n（cm）', EW:'相对距离\n（E/W）',
    chargeStruct:'周边眼装药结构', holes:'炮孔总数\n（个）', holeCheck:'现场验孔情况',
    explosive:'循环炸药量\n（kg）', explosiveUnit:'炸药单耗\n（kg/m³）',
    maxOver:'最大超挖', avgLinearOver:'平均线性超挖', maxUnder:'最大欠挖', avgUnder:'平均欠挖'
  };

  // 原表列宽（列字母 -> 宽），未列示的用默认
  var COL_WIDTH = {
    A:6.5,B:15.5,C:18.6,D:17.1,E:17.1,F:14.6,G:15.6,H:15.5,I:13.6,J:28.9,
    K:13.6,L:13.6,M:15.5,N:13.6,O:15.5,P:17.5,Q:17.5,R:17.5,S:22.4,T:22.4,
    U:21.9,V:21.0,W:15.3,X:19.1,Y:14.4,Z:16.9,AA:14.4,AB:16.9,
    AC:13.1,AD:16.6,AE:13.1,AF:13.1,
    AG:13.1,AH:13.1,AI:13.1,AJ:13.1,
    AK:12.7,AL:13.3,AM:12.7,AN:13.3,
    AO:12.7,AP:13.3,AQ:12.7,AR:13.3,
    AS:12.7,AT:13.3,AU:12.7,AV:13.3,
    AW:55.4
  };

  function idx2col(n){
    var s=''; n=n+1;
    while(n>0){ var m=(n-1)%26; s=String.fromCharCode(65+m)+s; n=Math.floor((n-1)/26); }
    return s;
  }
  function bn(n,border){ return {name:'宋体',sz:n,bold:!!border,color:{rgb:'FF000000'}}; }
  function center(){ return {horizontal:'center',vertical:'center',wrapText:true}; }
  function thin(){ return {top:{style:'thin',color:{rgb:'FF000000'}},bottom:{style:'thin',color:{rgb:'FF000000'}},left:{style:'thin',color:{rgb:'FF000000'}},right:{style:'thin',color:{rgb:'FF000000'}}}; }

  // 生成单个 sheet 的 AOA + 合并 + 样式。行索引：0标题 1信息 2摘要 3一级表头 4二级表头 5+明细
  function buildSheet(rows, stats, meta){
    meta=meta||{};
    var project=meta.project||'项目', reporter=meta.reporter||'', period=meta.period||'';
    var N=FIELDS.length; // 49
    var aoa=[], merges=[], styles={};

    // 行0 标题
    var title=Array(N).fill(''); title[0]='中铁五局贵州公司隧道爆破施工及超挖超耗管控情况统计';
    aoa.push(title);
    merges.push({s:{r:0,c:0},e:{r:0,c:7}});
    merges.push({s:{r:0,c:8},e:{r:0,c:N-1}});
    styles['A1']={font:{name:'宋体',sz:22,bold:true,color:{rgb:'FF000000'}},alignment:center()};

    // 行1 项目信息
    var info=Array(N).fill('');
    info[0]='项目名称：'+project+'   填报人：'+(reporter||'')+'    施工日期：'+(period||'');
    aoa.push(info);
    merges.push({s:{r:1,c:0},e:{r:1,c:17}});
    merges.push({s:{r:1,c:20},e:{r:1,c:N-1}});
    styles['A2']={font:bn(18),alignment:{horizontal:'left',vertical:'center',wrapText:true}};

    // 行2 摘要（原表黄底）
    var sum=Array(N).fill('');
    sum[0]=(stats&&stats.summary)||meta.summary||'';
    aoa.push(sum);
    merges.push({s:{r:2,c:0},e:{r:2,c:N-1}});
    styles['A3']={font:bn(14),fill:{fgColor:{rgb:'FFFFFF00'}},alignment:{horizontal:'left',vertical:'center',wrapText:true}};

    // 行3/4 两级表头
    var h1=Array(N).fill(''), h2=Array(N).fill('');
    HEAD_GROUPS.forEach(function(g){
      if(g.name){
        h1[g.start]=g.name;
        if(g.end>g.start) merges.push({s:{r:3,c:g.start},e:{r:3,c:g.end}});
        else merges.push({s:{r:3,c:g.start},e:{r:4,c:g.start}});
        for(var i=g.start;i<=g.end;i++) h2[i]=SUB_LABELS[FIELDS[i].k]||FIELDS[i].label;
      }else{
        for(var j=g.start;j<=g.end;j++){ h1[j]=SUB_LABELS[FIELDS[j].k]||FIELDS[j].label; merges.push({s:{r:3,c:j},e:{r:4,c:j}}); }
      }
    });
    aoa.push(h1); aoa.push(h2);
    // 表头单元格样式：宋体14、居中、边框
    for(var c=0;c<N;c++){
      var col=idx2col(c);
      styles[col+'4']={font:bn(14),alignment:center(),border:thin()};
      styles[col+'5']={font:bn(14),alignment:center(),border:thin()};
    }

    // 明细行
    rows.forEach(function(r,ri){
      var line=FIELDS.map(function(f){
        var v=r[f.k];
        if(v===null||v===undefined||v==='') return '';
        if(f.type==='derived' && typeof v==='number') return +v.toFixed(6);
        return v;
      });
      aoa.push(line);
      var rn=6+ri;
      for(var c=0;c<N;c++){
        styles[idx2col(c)+rn]={font:bn(14),alignment:center(),border:thin()};
      }
    });

    return {aoa:aoa, merges:merges, styles:styles, colWidth:COL_WIDTH, rowCount:aoa.length};
  }

  function applyBuild(ws, built){
    for(var addr in built.styles){ if(!ws[addr]) ws[addr]={t:'s',v:''}; ws[addr].s=built.styles[addr]; }
    ws['!merges']=built.merges;
    var cols=[]; for(var i=0;i<FIELDS.length;i++){ var L=idx2col(i); cols.push({wch:+((COL_WIDTH[L]||13)*0.96).toFixed(2)}); }
    ws['!cols']=cols;
    var rows=[{hpt:73},{hpt:39},{hpt:85},{hpt:30},{hpt:40}];
    for(var r=5;r<built.rowCount;r++) rows.push({hpt:138});
    ws['!rows']=rows;
  }

  // 导出一期
  function downloadExcel(rows, stats, meta){
    var built=buildSheet(rows,stats,meta);
    var ws=XLSX.utils.aoa_to_sheet(built.aoa);
    applyBuild(ws,built);
    var wb=XLSX.utils.book_new();
    var sheetName=String(meta&&meta.period||'汇总').slice(0,31).replace(/[\\\/:*?\[\]]/g,'-');
    XLSX.utils.book_append_sheet(wb,ws,sheetName);
    var fileName='隧道爆破超挖超耗管控统计_'+(meta&&meta.project||'汇总')+'_'+(meta&&meta.period||'')+'.xlsx';
    XLSX.writeFile(wb,fileName);
    return fileName;
  }

  // 导出一个项目下全部期次（每期一个 sheet），含既有与新增
  function downloadAll(reports, projectName){
    var wb=XLSX.utils.book_new();
    var used={};
    (reports||[]).forEach(function(rep){
      var rows=rep.raw_rows||[]; if(!rows.length) return;
      if(P.dedupeRows) rows=P.dedupeRows(rows);
      var stats=rep.stats||P.consolidate(rows);
      var built=buildSheet(rows,stats,{project:projectName,reporter:rep.reporter||'',period:rep.period||'',summary:rep.summary_text||''});
      var ws=XLSX.utils.aoa_to_sheet(built.aoa);
      applyBuild(ws,built);
      var base=String(rep.period||('第'+rep.id+'期')).slice(0,28).replace(/[\\\/:*?\[\]]/g,'-');
      var name=base, k=2; while(used[name]){ name=base+'('+(k++)+')'; } used[name]=1;
      XLSX.utils.book_append_sheet(wb,ws,name);
    });
    var fileName='隧道爆破超挖超耗管控统计_'+(projectName||'汇总')+'_全部期次.xlsx';
    XLSX.writeFile(wb,fileName);
    return fileName;
  }

  // 按施工日期范围导出：范围内每天一个 sheet（用于「下载日期范围」勾选按天分表）
  // days: [{ date, period, scope, raw_rows, stats, reporter, summary_text }]
  // opts.suffix: 追加到文件名末尾的说明（如按隧道筛选时传隧道名）
  function downloadDaySheets(days, projectName, opts){
    days=days||[];
    opts=opts||{};
    var wb=XLSX.utils.book_new();
    var used={};
    days.forEach(function(d){
      var rows=d.raw_rows||[]; if(!rows.length) return;
      var stats=d.stats||P.consolidate(rows);
      var period=String(d.period||d.date||'')+(d.scope?('（'+d.scope+'）'):'');
      var built=buildSheet(rows,stats,{
        project:projectName, reporter:d.reporter||'', period:period,
        summary:d.summary_text||P.buildSummaryText(stats,rows)
      });
      var ws=XLSX.utils.aoa_to_sheet(built.aoa);
      applyBuild(ws,built);
      var base=period.slice(0,28).replace(/[\\\/:*?\[\]]/g,'-');
      var name=base, k=2; while(used[name]){ name=base+'('+(k++)+')'; } used[name]=1;
      XLSX.utils.book_append_sheet(wb,ws,name);
    });
    var first=days.length?String(days[0].period||days[0].date||''):'';
    var last=days.length?String(days[days.length-1].period||days[days.length-1].date||''):'';
    var suffix=opts.suffix?('_'+String(opts.suffix).replace(/[\\\/:*?\[\]]/g,'-')):'';
    var fileName='隧道爆破超挖超耗管控统计_'+(projectName||'汇总')+'_'+first+'至'+last+suffix+'.xlsx';
    XLSX.writeFile(wb,fileName);
    return fileName;
  }

  global.Exporter={ buildSheet:buildSheet, applyBuild:applyBuild,
    downloadExcel:downloadExcel, downloadAll:downloadAll, downloadDaySheets:downloadDaySheets };
})(window);

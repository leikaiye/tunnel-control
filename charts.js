/* charts.js — Chart.js 可视化
 * 分两类：
 *   A. 看板「当期明细图」——聚焦当前所选日期/汇总自身的横截面，不做时间趋势
 *      · 围岩等级超挖 / 消耗拆成两张图，各自与「可切换的对比基准」并排比较
 *      · 分布区间图带柱子引线 + 右侧各区间对应循环明细
 *   B. 历史「趋势图」——按施工日期排列的跨期走势，放在历史数据 tab
 */
(function (global) {
  'use strict';
  var instances = {};
  var C = { primary:'#1f5fd0', green:'#0f9d76', orange:'#e8833a', red:'#d64545', purple:'#8b5cf6',
            grid:'#e8edf5', text:'#5a6b86', line:'#94a3b8', ref:'#b7c5da' };

  function destroy(id){ if(instances[id]){ instances[id].destroy(); delete instances[id]; } }
  function destroyAll(ids){ ids.forEach(destroy); }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }

  function baseOptions(yTitle){
    return {
      responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{ labels:{ color:C.text, usePointStyle:true, boxWidth:8, font:{size:11} } } },
      scales:{
        x:{ grid:{display:false}, ticks:{color:C.text, font:{size:10}} },
        y:{ title:{display:!!yTitle,text:yTitle,color:C.text,font:{size:11}}, grid:{color:C.grid}, ticks:{color:C.text, font:{size:10}} }
      }
    };
  }

  // 日期显示统一带上年份（2026.12.4），避免 2027 年数据与今年混淆
  function shortDate(s){
    if(!s) return '';
    var m = String(s).match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
    if(m) return m[1]+'.'+parseInt(m[2])+'.'+parseInt(m[3]);
    return String(s);
  }

  // 取当期明细行（去空值），最多展示前 max 条，避免汇总时柱子过密
  function fieldRows(report, field, max){
    var rows=((report&&report.raw_rows)||[]).filter(function(r){
      return r && r[field]!==null && r[field]!==undefined && r[field]!=='';
    }).map(function(r){
      return { v:+r[field], tunnel:r.tunnel||'—', date:r.date||'', rock:r.rock||'',
               startMile:r.startMile||'', endMile:r.endMile||'' };
    });
    if(max && rows.length>max) rows=rows.slice(0,max);
    return rows;
  }

  // 横轴写清楚隧道名称：序号 + 完整隧道名（重名靠序号区分）
  function cycleLabels(rows){ return rows.map(function(r,i){ return (i+1)+' '+r.tunnel; }); }
  function cycleXAxis(){
    return { grid:{display:false}, ticks:{ color:C.text, font:{size:9}, autoSkip:false,
             maxRotation:70, minRotation:35, padding:2 } };
  }
  function cycleTooltipTitle(rows, unit){
    return function(items){
      var r=rows[items[0].dataIndex];
      return '循环 '+(items[0].dataIndex+1)+' · '+r.tunnel+
        (r.startMile?('\n里程 '+r.startMile+(r.endMile?(' — '+r.endMile):'')):'')+
        (r.rock?('\n'+r.rock+'级围岩'):'')+(r.date?('\n'+shortDate(r.date)):'');
    };
  }

  // ===== 看板当期明细图 =====

  // 1) 单循环平均线性超挖明细（柱 + 15cm 标准线）
  function cycleOver(id, report){
    destroy(id);
    var el=document.getElementById(id); if(!el) return;
    var rows=fieldRows(report,'avgLinearOver',40);
    if(!rows.length){ empty(el); return; }
    var vals=rows.map(function(r){ return r.v; });
    var std=rows.map(function(){ return 15; });
    instances[id]=new Chart(el,{type:'bar',data:{labels:cycleLabels(rows),datasets:[
      {label:'平均线性超挖(cm)',data:vals,backgroundColor:vals.map(function(v){return v>15?C.red:C.green;}),borderRadius:3,order:2},
      {label:'控制线 15cm',data:std,type:'line',borderColor:C.text,borderDash:[5,4],borderWidth:1.5,pointRadius:0,fill:false,order:1}
    ]},options:{
      responsive:true,maintainAspectRatio:false,
      plugins:{legend:{labels:{color:C.text,usePointStyle:true,boxWidth:8,font:{size:10}}},
        tooltip:{callbacks:{title:cycleTooltipTitle(rows)}}},
      scales:{x:cycleXAxis(),y:baseOptions('cm').scales.y}
    }});
  }

  // 2) 单循环喷射砼消耗系数明细（柱 + 2.0 标准线）
  function cycleCoef(id, report){
    destroy(id);
    var el=document.getElementById(id); if(!el) return;
    var rows=fieldRows(report,'shotCoef',40);
    if(!rows.length){ empty(el); return; }
    var vals=rows.map(function(r){ return r.v; });
    var std=rows.map(function(){ return 2.0; });
    instances[id]=new Chart(el,{type:'bar',data:{labels:cycleLabels(rows),datasets:[
      {label:'消耗系数',data:vals,backgroundColor:vals.map(function(v){return v>2.0?C.red:C.green;}),borderRadius:3,order:2},
      {label:'控制线 2.0',data:std,type:'line',borderColor:C.text,borderDash:[5,4],borderWidth:1.5,pointRadius:0,fill:false,order:1}
    ]},options:{
      responsive:true,maintainAspectRatio:false,
      plugins:{legend:{labels:{color:C.text,usePointStyle:true,boxWidth:8,font:{size:10}}},
        tooltip:{callbacks:{title:cycleTooltipTitle(rows)}}},
      scales:{x:cycleXAxis(),y:baseOptions('系数').scales.y}
    }});
  }

  // 3) 各隧道超挖排行 Top10
  function tunnelRank(id, report){
    destroy(id);
    var el=document.getElementById(id); if(!el) return;
    var list=((report.stats&&report.stats.tunnels)||[]).slice(0,10);
    if(!list.length){ empty(el); return; }
    instances[id]=new Chart(el,{type:'bar',data:{labels:list.map(function(t){return t.tunnel;}),datasets:[{
      label:'平均线性超挖(cm)',data:list.map(function(t){return t.avgOver;}),
      backgroundColor:list.map(function(t){return t.avgOver>15?C.red:C.green;}),borderRadius:5
    }]},options:{
      indexAxis:'y',responsive:true,maintainAspectRatio:false,
      plugins:{legend:{display:false}},
      scales:{x:{grid:{color:C.grid},ticks:{color:C.text}},y:{grid:{display:false},ticks:{color:C.text,font:{size:10}}}}
    }});
  }

  // 4) 各隧道消耗系数对比（按消耗系数降序）
  function tunnelCoef(id, report){
    destroy(id);
    var el=document.getElementById(id); if(!el) return;
    var list=((report.stats&&report.stats.tunnels)||[]).filter(function(t){return t.avgCoef!=null;})
      .sort(function(a,b){return (b.avgCoef||0)-(a.avgCoef||0);}).slice(0,10);
    if(!list.length){ empty(el); return; }
    instances[id]=new Chart(el,{type:'bar',data:{labels:list.map(function(t){return t.tunnel;}),datasets:[{
      label:'平均消耗系数',data:list.map(function(t){return t.avgCoef;}),
      backgroundColor:list.map(function(t){return t.avgCoef>2.0?C.red:C.green;}),borderRadius:5
    }]},options:{
      indexAxis:'y',responsive:true,maintainAspectRatio:false,
      plugins:{legend:{display:false}},
      scales:{x:{grid:{color:C.grid},ticks:{color:C.text}},y:{grid:{display:false},ticks:{color:C.text,font:{size:10}}}}
    }});
  }

  // 5/6) 各围岩等级对比：当期 vs 参照基准，超挖与消耗拆成两张图
  // baseline = { label:'历史平均（…）', stats: consolidate(...) } 或 null
  function rockKeys(report, baseline){
    var a=(report.stats&&report.stats.byRock)||{};
    var b=(baseline&&baseline.stats&&baseline.stats.byRock)||{};
    var keys=[], seen={};
    function has(o,k){ return o[k] && o[k].rows; }
    ['Ⅲ','Ⅳ','Ⅴ','Ⅱ'].forEach(function(k){ if(has(a,k)||has(b,k)){ seen[k]=1; keys.push(k); } });
    Object.keys(a).concat(Object.keys(b)).forEach(function(k){
      if(!seen[k] && (has(a,k)||has(b,k))){ seen[k]=1; keys.push(k); }
    });
    return keys;
  }
  function rockCompare(id, report, baseline, field, curLabel, yTitle){
    destroy(id);
    var el=document.getElementById(id); if(!el) return;
    var a=(report.stats&&report.stats.byRock)||{};
    var b=(baseline&&baseline.stats&&baseline.stats.byRock)||{};
    var keys=rockKeys(report,baseline);
    if(!keys.length){ empty(el); return; }
    // 对比类图固定用蓝色（当期）与橙色（基准）区分两组，不按达标与否着色
    var datasets=[{
      label:curLabel, data:keys.map(function(k){return a[k]?a[k][field]:null;}),
      backgroundColor:C.primary, borderRadius:4, barPercentage:.72, categoryPercentage:.72
    }];
    if(baseline) datasets.push({
      label:baseline.label||'对比基准', data:keys.map(function(k){return b[k]?b[k][field]:null;}),
      backgroundColor:C.orange, borderRadius:4, barPercentage:.72, categoryPercentage:.72
    });
    instances[id]=new Chart(el,{type:'bar',data:{labels:keys.map(function(k){return k+'级围岩';}),datasets:datasets},
      options:Object.assign(baseOptions(yTitle),{
        plugins:{ legend:{labels:{color:C.text,usePointStyle:true,boxWidth:8,font:{size:10}}},
          tooltip:{callbacks:{label:function(c){return c.dataset.label+'：'+(c.parsed.y==null?'—':c.parsed.y)+(field==='avgOver'?' cm':'');}}} }
      })});
  }

  // 7) 超挖分布直方图（各区间循环数）+ 柱顶引线编号 + 右侧各区间循环明细
  var BIN_DEFS=[{l:'≤5',a:-1e9,b:5},{l:'5-10',a:5,b:10},{l:'10-15',a:10,b:15},
    {l:'15-20',a:15,b:20},{l:'20-25',a:20,b:25},{l:'>25',a:25,b:1e9}];
  // ≤15cm 达标用绿色，>15cm 超标用红色（与 15cm 控制线口径一致）
  var BIN_COLORS=[C.green,C.green,C.green,C.red,C.red,C.red];

  // 在每根柱子顶端画一条虚线引出线 + 编号圆圈，与右侧明细面板的编号对应
  var binLeadPlugin={
    id:'binLead',
    afterDatasetsDraw:function(chart,args,opts){
      var bins=(opts&&opts.bins)||[];
      var meta=chart.getDatasetMeta(0);
      var ctx=chart.ctx;
      ctx.save();
      meta.data.forEach(function(bar,i){
        var b=bins[i];
        if(!b || !b.items.length) return;
        var x=bar.x, y=bar.y;
        ctx.strokeStyle=C.line; ctx.lineWidth=1; ctx.setLineDash([3,3]);
        ctx.beginPath(); ctx.moveTo(x,y-4); ctx.lineTo(x,y-17); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle=b.color; ctx.beginPath(); ctx.arc(x,y-26,9,0,Math.PI*2); ctx.fill();
        ctx.fillStyle='#fff'; ctx.font='11px sans-serif'; ctx.textAlign='center'; ctx.textBaseline='middle';
        ctx.fillText(String(i+1),x,y-26);
      });
      ctx.restore();
    }
  };

  function renderBinDetail(elId, bins){
    var el=document.getElementById(elId); if(!el) return;
    el.innerHTML='<div class="bin-detail-title">各区间对应的循环（编号与柱顶引线一致）</div>'+
      bins.map(function(b,i){
        var shown=b.items.slice(0,8);
        var body=shown.length?shown.map(function(r,j){
          return '<div class="bin-cycle"><b>'+(j+1)+'</b> '+esc(r.tunnel||'—')+
            (r.startMile?('<span>'+esc(r.startMile)+'</span>'):'')+
            '<em>'+r.v+' cm</em></div>';
        }).join(''):'<div class="bin-cycle muted">该区间暂无循环</div>';
        if(b.items.length>shown.length) body+='<div class="bin-cycle muted">…其余 '+(b.items.length-shown.length)+' 个循环</div>';
        return '<div class="bin-group"><div class="bin-head">'+
          '<span class="bin-leader"></span><span class="bin-no" style="background:'+b.color+'">'+(i+1)+'</span>'+
          esc(b.l)+' cm · '+b.items.length+' 个循环</div>'+body+'</div>';
      }).join('');
  }

  function overHistogram(id, report, detailId){
    destroy(id);
    var el=document.getElementById(id); if(!el) return;
    var rows=fieldRows(report,'avgLinearOver',9999);
    var bins=BIN_DEFS.map(function(d,i){
      return { l:d.l, a:d.a, b:d.b, color:BIN_COLORS[i],
               items:rows.filter(function(r){return r.v>d.a && r.v<=d.b;}) };
    });
    if(detailId) renderBinDetail(detailId,bins);
    if(!rows.length){ empty(el); return; }
    instances[id]=new Chart(el,{type:'bar',data:{labels:bins.map(function(b){return b.l+' cm';}),datasets:[{
      label:'循环数',data:bins.map(function(b){return b.items.length;}),backgroundColor:BIN_COLORS,borderRadius:5
    }]},plugins:[binLeadPlugin],options:Object.assign(baseOptions('循环数'),{
      layout:{padding:{top:34}},
      plugins:{legend:{display:false},binLead:{bins:bins},
        tooltip:{callbacks:{afterLabel:function(c){
          var b=bins[c.dataIndex];
          return b.items.slice(0,6).map(function(r){return '· '+r.tunnel+' '+r.v+'cm';}).join('\n')+
            (b.items.length>6?('\n…其余 '+(b.items.length-6)+' 个'):'');
        }}}}
    })});
  }

  // 8) 综合管控雷达
  function radar(id, report){
    destroy(id);
    var el=document.getElementById(id); if(!el) return;
    var sc=global.Processor.scores(report.stats||{});
    var keys=['超挖控制','材料消耗','达标水平','极值管控','稳定性'];
    instances[id]=new Chart(el,{type:'radar',data:{labels:keys,datasets:[{
      label:'当期得分',data:keys.map(function(k){return sc[k];}),
      borderColor:C.primary,backgroundColor:'rgba(31,95,208,.18)',pointBackgroundColor:C.primary,pointRadius:3
    }]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{labels:{color:C.text,font:{size:11}}}},
      scales:{r:{min:0,max:100,ticks:{stepSize:20,color:C.text,backdropColor:'transparent',font:{size:9}},
        grid:{color:C.grid},angleLines:{color:C.grid},pointLabels:{color:C.text,font:{size:11}}}}}});
  }

  function empty(el){
    var ctx=el.getContext('2d');
    ctx.clearRect(0,0,el.width,el.height);
    ctx.fillStyle=C.text; ctx.font='13px sans-serif'; ctx.textAlign='center';
    ctx.fillText('该范围暂无可绘制的数据',el.width/2,el.height/2);
  }

  // ===== 历史趋势图（独立，放历史 tab）=====
  // points: [{label, value, current}]
  function trend(id, points, label, color, yTitle, limit){
    destroy(id);
    var el=document.getElementById(id); if(!el) return;
    if(!points.length){ empty(el); return; }
    var labels=points.map(function(p){return p.label;});
    var data=points.map(function(p){return p.value;});
    // 各期数据点按是否超过控制标准着色：超标红、达标绿；本期点加深加圈
    var colors=points.map(function(p){
      if(limit!=null && p.value!=null) return p.value>limit?C.red:C.green;
      return p.current?color:C.line;
    });
    var borders=points.map(function(p){return p.current?C.primary:'#fff';});
    instances[id]=new Chart(el,{type:'line',data:{labels:labels,datasets:[{
      label:label,data:data,borderColor:color,backgroundColor:'rgba(31,95,208,.08)',fill:true,tension:.25,
      pointRadius:function(c){return points[c.dataIndex]&&points[c.dataIndex].current?6:4;},
      pointBackgroundColor:colors,pointBorderColor:borders,
      pointBorderWidth:function(c){return points[c.dataIndex]&&points[c.dataIndex].current?2:1;},spanGaps:true
    }]},options:baseOptions(yTitle)});
  }

  // 看板：渲染当期明细图。baseline 由 app.js 按用户选择的对比基准计算
  function renderDashboard(report, baseline){
    var curLabel = report && report.__viewLabel ? report.__viewLabel : '当期';
    cycleOver('chartCycleOver', report);
    cycleCoef('chartCycleCoef', report);
    tunnelRank('chartTunnel', report);
    tunnelCoef('chartTunnelCoef', report);
    rockCompare('chartRockOver', report, baseline, 'avgOver', curLabel, '超挖(cm)');
    rockCompare('chartRockCoef', report, baseline, 'avgCoef', curLabel, '消耗系数');
    overHistogram('chartOverHist', report, 'overHistDetail');
    radar('chartRadar', report);
  }

  // 历史：渲染 2 张跨期趋势图（points 由 app.js 按施工日期构造）
  function renderHistory(points){
    trend('chartHistOver', points.over||[], '平均线性超挖(cm)', C.primary, 'cm', 15);
    trend('chartHistCoef', points.coef||[], '平均消耗系数', C.orange, '系数', 2.0);
  }

  var DASH_IDS=['chartCycleOver','chartCycleCoef','chartTunnel','chartTunnelCoef',
                'chartRockOver','chartRockCoef','chartOverHist','chartRadar'];
  var HIST_IDS=['chartHistOver','chartHistCoef'];

  global.Charts = {
    renderDashboard:renderDashboard, renderHistory:renderHistory,
    destroy:destroy, destroyAll:destroyAll,
    clearDashboard:function(){
      destroyAll(DASH_IDS);
      var d=document.getElementById('overHistDetail'); if(d) d.innerHTML='';
    },
    clearHistory:function(){ destroyAll(HIST_IDS); },
    shortDate:shortDate
  };
})(window);

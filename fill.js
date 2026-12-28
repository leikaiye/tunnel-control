/* ============================================================
 * fill.js — 在线填报表格（与 010 报送表 49 列格式一致）
 * 支持：逐行编辑 / 增删行 / 派生列自动计算 / Excel 解析填入
 * ============================================================ */
(function (global) {
  'use strict';

  var P = global.Processor;
  var FIELDS = P.FIELDS;

  var NUMERIC_KEYS = {};
  FIELDS.forEach(function(f){ if(f.type==='num') NUMERIC_KEYS[f.k]=true; });

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }

  // 按 group 顺序汇总连续分组（用于第一级表头 colspan）
  function groupSpans(){
    var spans=[], i=0;
    while(i<FIELDS.length){
      var g=FIELDS[i].group, j=i+1;
      while(j<FIELDS.length && FIELDS[j].group===g) j++;
      spans.push({group:g,start:i,count:j-i});
      i=j;
    }
    return spans;
  }

  function emptyRow(){ var o={}; FIELDS.forEach(function(f){o[f.k]='';}); return o; }

  // 把行对象规整为可编辑显示值（null→''）
  function displayVal(v){ return (v===null||v===undefined)?'':v; }

  function renderTable(container, rows){
    container._rows = rows; // 缓存引用：冲突标记在逐格修改时要能被清掉
    var head1='<tr>', head2='<tr>';
    groupSpans().forEach(function(sp){
      head1+='<th colspan="'+sp.count+'" class="grp-th">'+esc(sp.group)+'</th>';
      for(var i=sp.start;i<sp.start+sp.count;i++){
        var f=FIELDS[i];
        head2+='<th class="col-th" title="'+esc(f.label)+'">'+esc(f.label)+'</th>';
      }
    });
    head1+='</tr>'; head2+='</tr>';

    var body = rows.map(function(r,ri){
      var isConflict = r.__merge==='conflict';
      var isAdded = r.__merge==='added';
      var diffMap = {};
      (r.__diff||[]).forEach(function(d){ diffMap[d.key]=d; });
      var tds=FIELDS.map(function(f){
        var val=displayVal(r[f.k]);
        var ro=(f.type==='derived');
        var d=diffMap[f.k];
        var cls=(ro?' derived-input ':'')+(NUMERIC_KEYS[f.k]?' num-input':'')+(d?' conflict-cell':'');
        var ph=f.ph||'';
        var tip=d?('与「'+(r.__matchPeriod||'已有期次')+'」不一致：原 '+d.old+' → 上传 '+d.neu+'，请确认或修改'):'';
        return '<td'+(d?' class="conflict-td"':'')+'><input class="cell'+cls+'" data-row="'+ri+'" data-key="'+f.k+'" '+
          'value="'+esc(val)+'" '+(ro?'readonly':'')+' title="'+esc(tip)+'" placeholder="'+esc(ph)+'"></td>';
      }).join('');
      var flag = isConflict?'<span class="row-flag conflict" title="该循环与已有记录不一致，红格为改动处">改</span>'
               :(isAdded?'<span class="row-flag added" title="该循环为新增">新</span>':'');
      return '<tr class="fill-row'+(isConflict?' conflict-row':(isAdded?' added-row':''))+'">'+
        '<td class="row-ctrl"><button type="button" class="row-del" data-row="'+ri+'" title="删除该循环">×</button>'+
        '<span class="row-no">'+(ri+1)+'</span>'+flag+'</td>'+tds+'</tr>';
    }).join('');

    var ctrlHead='<th class="row-ctrl">操作</th>';
    container.innerHTML='<div class="fill-scroll"><table class="fill-table">'+
      '<thead>'+head1.replace('<tr>','<tr>'+ctrlHead)+head2.replace('<tr>','<tr><th class="row-ctrl">#</th>')+'</thead>'+
      '<tbody>'+body+'</tbody></table></div>';
    bindLiveCalc(container);
  }

  // 输入变化后，重算当前行的派生列并回填；用户一旦改动冲突格，立即取消该格红标
  function bindLiveCalc(container){
    container.oninput=function(e){
      var inp=e.target;
      if(!inp.classList||!inp.classList.contains('cell')||inp.classList.contains('derived-input')) return;
      var ri=+inp.getAttribute('data-row');
      var key=inp.getAttribute('data-key');
      var row=readRow(container,ri);
      var norm=P.normalizeRow(row);
      ['EW','explosiveUnit','shotOver','shotCoef','wallOver','wallCoef','invertOver','invertCoef','fillOver','fillCoef'].forEach(function(k){
        var el=container.querySelector('input[data-row="'+ri+'"][data-key="'+k+'"]');
        if(el) el.value=(norm[k]===null?'':norm[k]);
      });
      // 冲突格被用户手动改动 → 视为已确认，去掉红标
      if(inp.classList.contains('conflict-cell')){
        inp.classList.remove('conflict-cell');
        var td=inp.parentNode; if(td) td.classList.remove('conflict-td');
        inp.removeAttribute('title');
        var r=(container._rows||[])[ri];
        if(r&&r.__diff){
          r.__diff=r.__diff.filter(function(d){return d.key!==key;});
          if(!r.__diff.length){
            r.__merge='confirmed';
            var tr=inp.closest('tr'); if(tr) tr.classList.remove('conflict-row');
            var flag=tr&&tr.querySelector('.row-flag'); if(flag) flag.className='row-flag confirmed',flag.textContent='✓',flag.title='冲突已由你确认';
          }
        }
      }
    };
  }

  function readRow(container,ri){
    var o={};
    var inputs=container.querySelectorAll('input.cell[data-row="'+ri+'"]');
    for(var i=0;i<inputs.length;i++){ o[inputs[i].getAttribute('data-key')]=inputs[i].value; }
    var norm=P.normalizeRow(o);
    // 保留增量比对标记，用户逐格改动时才能更新红标状态
    var src=(container._rows||[])[ri];
    if(src){ norm.__merge=src.__merge; norm.__diff=src.__diff; norm.__matchPeriod=src.__matchPeriod; }
    return norm;
  }

  function getRows(container){
    var tbody=container.querySelector('tbody');
    if(!tbody) return [];
    var trs=tbody.querySelectorAll('tr.fill-row');
    var out=[];
    for(var i=0;i<trs.length;i++) out.push(readRow(container,i));
    return out;
  }

  // 用一个全新的空行追加，返回新的 rows 数据
  function appendRow(container, rows){
    rows.push(emptyRow());
    renderTable(container, rows);
    var tb=container.querySelector('tbody');
    if(tb) tb.scrollTop=tb.scrollHeight;
    var last=container.querySelector('tbody tr.fill-row:last-child input.cell:not([readonly])');
    if(last) last.focus();
    return rows;
  }

  function removeRow(container, rows, idx){
    if(idx<0||idx>=rows.length) return rows;
    rows.splice(idx,1);
    renderTable(container, rows);
    return rows;
  }

  // 从 Excel ArrayBuffer 解析并填入（返回 {rows, error}）
  function importExcel(arrayBuffer){
    try{
      var rows=P.parseWorkbook(arrayBuffer);
      return {rows:rows};
    }catch(err){ return {error:err.message||'解析失败'}; }
  }

  global.Fill = {
    FIELDS:FIELDS, emptyRow:emptyRow,
    renderTable:renderTable, getRows:getRows,
    appendRow:appendRow, removeRow:removeRow, importExcel:importExcel
  };
})(window);

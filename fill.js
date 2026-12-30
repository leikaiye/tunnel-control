/* ============================================================
 * fill.js — 在线填报表格（与 010 报送表 49 列格式一致）
 * 支持：逐行编辑 / 增删行 / 派生列自动计算 / Excel 解析填入
 *       围岩等级下拉选择 / 从 Excel 复制多格粘贴自动按行列铺开
 * ============================================================ */
(function (global) {
  'use strict';

  var P = global.Processor;
  var FIELDS = P.FIELDS;
  var ROCK_OPTIONS = P.ROCK_OPTIONS || ['Ⅰ','Ⅱ','Ⅲ','Ⅳ','Ⅴ'];
  var DERIVED_KEYS = ['EW','explosiveUnit','shotOver','shotCoef','wallOver','wallCoef','invertOver','invertCoef','fillOver','fillCoef'];

  var NUMERIC_KEYS = {};
  FIELDS.forEach(function(f){ if(f.type==='num') NUMERIC_KEYS[f.k]=true; });
  var FIELD_INDEX = {};
  FIELDS.forEach(function(f,i){ FIELD_INDEX[f.k]=i; });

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

  function countRows(container){
    var tb=container.querySelector('tbody');
    return tb ? tb.querySelectorAll('tr.fill-row').length : 0;
  }

  function notify(msg){
    if(typeof global.Fill.onNotify === 'function'){
      try{ global.Fill.onNotify(msg); }catch(err){}
    }
  }

  // 围岩等级下拉选项：已有非标准/未知值也临时补成选项，避免显示或保存时丢失
  function rockOptionsHtml(val){
    var rv = P.normRock ? P.normRock(val) : String(val==null?'':val);
    var html = '<option value="">请选择</option>';
    var hit = false;
    ROCK_OPTIONS.forEach(function(o){
      var sel = (o === rv);
      if(sel) hit = true;
      html += '<option value="'+o+'"'+(sel?' selected':'')+'>'+o+'</option>';
    });
    if(rv && !hit) html += '<option value="'+esc(rv)+'" selected>'+esc(rv)+'</option>';
    return html;
  }

  // 把值写进单元格：围岩下拉特殊处理（标准化后选中；未知值补选项）
  function setCellValue(el, key, raw){
    var v = (raw===null||raw===undefined) ? '' : String(raw);
    if(key==='rock' && el.tagName==='SELECT'){
      var nv = P.normRock ? P.normRock(v) : v;
      var exists = false;
      for(var i=0;i<el.options.length;i++){ if(el.options[i].value===nv){ exists=true; break; } }
      if(!exists && nv){
        var op=document.createElement('option'); op.value=nv; op.textContent=nv; el.appendChild(op);
      }
      el.value = nv;
    } else {
      el.value = v;
    }
  }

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
        // 围岩等级：下拉选择，只能选标准 Ⅰ/Ⅱ/Ⅲ/Ⅳ/Ⅴ
        if(f.k==='rock' && !ro){
          return '<td'+(d?' class="conflict-td"':'')+'><select class="cell rock-select'+cls+'" data-row="'+ri+'" data-key="rock" title="'+esc(tip||'请选择围岩等级')+'">'+
            rockOptionsHtml(val)+'</select></td>';
        }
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
    bindPaste(container);
  }

  function isEditableCell(el){
    return !!(el && el.classList && el.classList.contains('cell') && !el.classList.contains('derived-input') && !el.readOnly);
  }

  function refreshDerived(container, ri, norm){
    DERIVED_KEYS.forEach(function(k){
      var el=container.querySelector('input.cell[data-row="'+ri+'"][data-key="'+k+'"]');
      if(el) el.value=(norm[k]===null||norm[k]===undefined?'':norm[k]);
    });
  }

  // 用户改动冲突格 → 视为已确认，去掉红标；该行所有冲突格都确认后行标记变 ✓
  function clearConflict(container, el, ri, key){
    if(!el.classList || !el.classList.contains('conflict-cell')) return;
    el.classList.remove('conflict-cell');
    var td=el.parentNode; if(td && td.classList) td.classList.remove('conflict-td');
    el.removeAttribute('title');
    var r=(container._rows||[])[ri];
    if(r&&r.__diff){
      r.__diff=r.__diff.filter(function(d){return d.key!==key;});
      if(!r.__diff.length){
        r.__merge='confirmed';
        var tr=el.closest?el.closest('tr'):null;
        if(tr) tr.classList.remove('conflict-row');
        var flag=tr&&tr.querySelector('.row-flag');
        if(flag){ flag.className='row-flag confirmed'; flag.textContent='✓'; flag.title='冲突已由你确认'; }
      }
    }
  }

  // 单元格内容变化后：重算本行派生列 + 更新冲突标记
  function onCellEdited(container, el){
    if(!isEditableCell(el)) return;
    var ri=+el.getAttribute('data-row');
    var key=el.getAttribute('data-key');
    // 围岩下拉兜底：若值不是标准等级就先标准化
    if(key==='rock' && el.tagName==='SELECT' && P.normRock){
      var nv=P.normRock(el.value);
      if(!nv) el.value='';
      else if(ROCK_OPTIONS.indexOf(nv)>=0 && el.value!==nv) el.value=nv;
    }
    var norm=P.normalizeRow(readRow(container, ri));
    refreshDerived(container, ri, norm);
    clearConflict(container, el, ri, key);
  }

  // 输入/选择变化后，重算当前行的派生列并回填；改动冲突格立即取消红标
  function bindLiveCalc(container){
    var handler=function(e){ onCellEdited(container, e.target); };
    container.oninput=handler;
    container.onchange=handler;
  }

  // 解析 Excel 剪贴板文本（Tab 分列、换行分行，支持带引号的单元格）
  function parseClipboard(text){
    text=String(text==null?'':text);
    var rows=[], row=[], cell='', inQ=false, i=0, n=text.length;
    while(i<n){
      var ch=text.charAt(i);
      if(inQ){
        if(ch==='"'){
          if(text.charAt(i+1)==='"'){ cell+='"'; i+=2; continue; }
          inQ=false; i++; continue;
        }
        cell+=ch; i++; continue;
      }
      if(ch==='"' && cell===''){ inQ=true; i++; continue; }
      if(ch==='\t'){ row.push(cell); cell=''; i++; continue; }
      if(ch==='\r'){
        if(text.charAt(i+1)==='\n') i++;
        row.push(cell); cell=''; rows.push(row); row=[]; i++; continue;
      }
      if(ch==='\n'){ row.push(cell); cell=''; rows.push(row); row=[]; i++; continue; }
      cell+=ch; i++;
    }
    row.push(cell); rows.push(row);
    // Excel 复制常在末尾多带一个空行，去掉
    while(rows.length>1 && rows[rows.length-1].length===1 && rows[rows.length-1][0]==='') rows.pop();
    return rows;
  }

  // 从 Excel 复制多格 / 整行 → 粘贴：从当前格开始按行列铺开
  function bindPaste(container){
    container.onpaste=function(e){
      var el=e.target;
      if(!el || !el.classList || !el.classList.contains('cell') || el.classList.contains('derived-input')) return;
      var cd=e.clipboardData || global.clipboardData;
      var text=cd && cd.getData ? cd.getData('text/plain') : '';
      if(!text) return;
      var block=parseClipboard(text);
      if(!block.length) return;
      var startRow=+el.getAttribute('data-row');
      var startKey=el.getAttribute('data-key');
      var startCol=FIELD_INDEX[startKey];
      if(isNaN(startRow) || startCol===undefined) return;

      // 单格：普通输入框交给浏览器默认粘贴（会触发 input 事件）；围岩下拉自行标准化后选中
      if(block.length===1 && block[0].length===1){
        if(el.tagName==='SELECT'){
          e.preventDefault();
          setCellValue(el, 'rock', block[0][0]);
          onCellEdited(container, el);
        }
        return;
      }

      e.preventDefault();
      var avail=FIELDS.length - startCol;
      var maxCols=0;
      block.forEach(function(c){ if(c.length>maxCols) maxCols=c.length; });
      var needRows=startRow + block.length;
      var rerendered=false;

      // 粘贴行数超过现有行数：先回读当前内容，追加空行后重绘（保持与原 rows 数组同一引用）
      if(needRows > countRows(container)){
        var live=getRows(container);
        var rows=container._rows || live;
        rows.length=0;
        Array.prototype.push.apply(rows, live);
        while(rows.length < needRows) rows.push(emptyRow());
        renderTable(container, rows);
        rerendered=true;
      }

      var touched={};
      block.forEach(function(cells, bi){
        var ri=startRow + bi;
        for(var ci=0; ci<cells.length; ci++){
          var col=startCol + ci;
          if(col >= FIELDS.length) break; // 多出的列裁掉
          var f=FIELDS[col];
          if(f.type==='derived') continue; // 派生列不手写，稍后自动计算
          var cellEl=container.querySelector('.cell[data-row="'+ri+'"][data-key="'+f.k+'"]');
          if(!cellEl) continue;
          setCellValue(cellEl, f.k, cells[ci]);
          if(cellEl.classList.contains('conflict-cell')) clearConflict(container, cellEl, ri, f.k);
          touched[ri]=true;
        }
      });

      // 重新计算受影响行的派生列
      Object.keys(touched).forEach(function(k){
        var ri=+k;
        refreshDerived(container, ri, P.normalizeRow(readRow(container, ri)));
      });

      if(rerendered){
        var back=container.querySelector('.cell[data-row="'+startRow+'"][data-key="'+startKey+'"]');
        if(back && back.focus){ try{ back.focus(); }catch(err){} }
        try{ container.dispatchEvent(new Event('fillchange', {bubbles:true})); }catch(err){}
      }

      // 格子数量对不上时提示（数据仍按上述规则粘入）
      if(maxCols !== avail){
        var startLabel=(FIELDS[startCol]&&FIELDS[startCol].label)||startKey;
        var msg;
        if(maxCols > avail){
          msg='已粘贴 '+block.length+' 行 × '+maxCols+' 列：从「'+startLabel+'」列起一行只剩 '+avail+' 格，每行末尾多出的 '+(maxCols-avail)+' 格已裁掉，请检查修改。';
        }else{
          msg='已粘贴 '+block.length+' 行 × '+maxCols+' 列：少于从「'+startLabel+'」列起剩余的 '+avail+' 格，已按位置填入前 '+maxCols+' 格，后面的格保持原样。';
        }
        notify(msg);
      }
    };
  }

  function readRow(container,ri){
    var o={};
    var inputs=container.querySelectorAll('.cell[data-row="'+ri+'"]');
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
    var last=container.querySelector('tbody tr.fill-row:last-child .cell:not([readonly])');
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

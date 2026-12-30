/* app.js — 免登录版：项目、录入、归纳、下载、可视化、本地存储 */
(function () {
  'use strict';
  var S = window.Store;
  var P = window.Processor;

  var state = {
    projects: [], reports: [], recent: [], dayViews: [],
    currentProject: null, currentReport: null,
    fillRows: [], fillEditId: null, fillProjectId: null, fillDrafts: [], fillFinals: [],
    pendingUpload: null,
    histFrom: '', histTo: '', // 历史数据日期范围筛选（空=全部）
    baseMode: 'history', baseDay: '', baseFrom: '', baseTo: '' // 围岩等级对比基准
  };

  function $(id){ return document.getElementById(id); }
  function q(sel){ return document.querySelector(sel); }
  function qa(sel){ return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function toast(msg){ var t=$('toast'); t.textContent=msg; t.classList.add('show'); clearTimeout(t._t); t._t=setTimeout(function(){t.classList.remove('show');},2600); }
  function setMsg(id, text, ok){ var e=$(id); e.textContent=text||''; e.className='msg'+(ok?' ok':''); }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }

  function periodToDate(period){
    var s=String(period||'');
    var m=s.match(/(\d{4})\.(\d{1,2})\.(\d{1,2})\s*-\s*(?:\d{4}\.)?(\d{1,2})\.(\d{1,2})/);
    if(m) return m[1]+'-'+String(m[4]).padStart(2,'0')+'-'+String(m[5]).padStart(2,'0');
    var one=s.match(/(\d{4})\.(\d{1,2})\.(\d{1,2})/);
    if(one) return one[1]+'-'+String(one[2]).padStart(2,'0')+'-'+String(one[3]).padStart(2,'0');
    return new Date().toISOString().slice(0,10);
  }

  // 一期只有一天时，取明细里出现的施工日期（兼容老的多日期期次则取最早那天）
  function reportDataDate(rep){
    var rows=(rep&&rep.raw_rows)||[];
    var days=[];
    rows.forEach(function(r){ if(r&&r.date) days.push(String(r.date).trim()); });
    if(days.length){
      var sorted=P.sortByDate(days,function(d){return d;});
      return sorted[0];
    }
    return (rep&&rep.report_date)||'';
  }
  // 把 2026.12.4 / 2026-12-04 统一成 yyyy-mm-dd，供日期筛选比较
  function toISODate(s){
    if(!s) return '';
    var m=String(s).match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
    if(m) return m[1]+'-'+String(m[2]).padStart(2,'0')+'-'+String(m[3]).padStart(2,'0');
    return String(s);
  }
  function fmtDay(iso){ return iso?window.Charts.shortDate(iso):''; }

  // 把项目所有期次的明细打平，按施工日期分组，得到「一天一个视图」。
  // 一期可能含多天，也可能多期含同一天——这里统一按施工日期聚合，与文件数无关。
  // 同一循环（同日期+隧道+起止里程）可能出现在多期/多个 Sheet 中且个别字段有增补，
  // 按「循环唯一键」去重并保留信息更全的一条，避免同一天同一隧道被重复统计。
  function buildDayViews(){ return buildDayViewsFrom(state.reports); }

  // 统一围岩等级写法（老数据里可能存着 1/一/I 等），不改动原记录对象，返回规整后的行
  function withNormRock(r){
    if(!r || !P.normRock) return r;
    var nr=P.normRock(r.rock);
    if(nr===r.rock) return r;
    var c=Object.assign({}, r);
    c.rock=nr;
    return c;
  }

  // 把一组期次的明细打平，按施工日期分组并去重（主页分级下载也复用此逻辑）
  function buildDayViewsFrom(reports){
    var byDay={};
    var seen={}; // cycleKey -> {iso, idx}
    function keyOf(r){ return P.cycleKey ? P.cycleKey(r) : (window.Merge ? window.Merge.identity(r) : JSON.stringify(r)); }
    function rich(r){ return P.rowRichness ? P.rowRichness(r) : 0; }
    (reports||[]).forEach(function(rep){
      (rep.raw_rows||[]).forEach(function(r){
        if(!r || !r.date) return;
        var iso=toISODate(r.date);
        if(!iso) return;
        var k=keyOf(r);
        if(Object.prototype.hasOwnProperty.call(seen,k)){
          var loc=seen[k];
          var g0=byDay[loc.iso];
          if(g0 && rich(r)>rich(g0.rows[loc.idx])) g0.rows[loc.idx]=withNormRock(r);
          if(g0){
            if(rep.reporter) g0.reporters[rep.reporter]=1;
            if(rep.period) g0.sources[rep.period]=1;
          }
          return;
        }
        if(!byDay[iso]) byDay[iso]={ date:iso, rows:[], reporters:{}, sources:{} };
        var g=byDay[iso];
        seen[k]={ iso:iso, idx:g.rows.length };
        g.rows.push(withNormRock(r));
        if(rep.reporter) g.reporters[rep.reporter]=1;
        if(rep.period) g.sources[rep.period]=1;
      });
    });
    var days=Object.keys(byDay).sort().map(function(iso){
      var g=byDay[iso];
      var stats=P.consolidate(g.rows);
      return {
        id:'day:'+iso, key:iso, date:iso, period:fmtDay(iso),
        raw_rows:g.rows, stats:stats, summary_text:P.buildSummaryText(stats, g.rows),
        reporter:Object.keys(g.reporters).join('、')||'—',
        sourcePeriods:Object.keys(g.sources),
        total_rows:stats.total.rows, avg_over:stats.total.avgOver, avg_coef:stats.total.avgCoef
      };
    });
    return days; // 升序，[最后] 即最新日期
  }

  var appBooted=false;

  function init(){
    state.projects=S.projects();
    renderCloudStatus();
    if(!S.isCloud()){
      appBooted=true;
      bootApp();
      return;
    }
    // 云端模式下，登录失效（token 过期且刷新失败）时退回登录页
    S.onAuthLost=function(){
      appBooted=false;
      showLogin('登录已过期，请重新登录。');
    };
    S.init().then(function(st){
      if(st.state==='auth'){
        showLogin(st.error||'');
        return;
      }
      appBooted=true;
      bootApp();
      if(st.state==='error'){
        toast('云端连接失败，当前显示本机缓存：'+(st.error||''));
      }
    }).catch(function(err){
      renderCloudStatus();
      showLogin('');
      if(err && err.message) setMsg('loginMsg','初始化失败：'+err.message);
    });
  }

  function bootApp(){
    state.projects=S.projects();
    loadRecent();
    gotoProjects();
    renderCloudStatus();
    renderUser();
  }

  var loginMode='login';
  function setLoginMode(mode){
    loginMode = mode==='register' ? 'register' : 'login';
    var reg = loginMode==='register';
    var tl=$('tabLogin'), tr=$('tabRegister');
    if(tl) tl.classList.toggle('active', !reg);
    if(tr) tr.classList.toggle('active', reg);
    if($('loginConfirmWrap')) $('loginConfirmWrap').classList.toggle('hidden', !reg);
    if($('loginBtn')) $('loginBtn').textContent = reg ? '注册并登录' : '登录';
    if($('loginPassword2')) $('loginPassword2').value='';
    var lm=$('loginMsg'); if(lm) lm.textContent='';
    var pwd=$('loginPassword');
    if(pwd){ pwd.setAttribute('autocomplete', reg?'new-password':'current-password'); pwd.value=''; }
    var user=$('loginEmail');
    if(user) user.placeholder = reg ? '设置一个用户名（如：张三）' : '请输入用户名（如：张三）';
  }
  function showLogin(msg){
    renderCloudStatus();
    $('appView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
    setLoginMode('login');
    var rm=$('loginRemember');
    if(rm){ try{ rm.checked = (window.Store && S.getRememberPref) ? S.getRememberPref() : true; }catch(e){ rm.checked=true; } }
    if(msg) setMsg('loginMsg',msg); else { var lm=$('loginMsg'); if(lm) lm.textContent=''; }
    setTimeout(function(){ try{ if($('loginEmail')) $('loginEmail').focus(); }catch(e){} },60);
  }
  function hideLogin(){
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
  }
  function renderUser(){
    var ul=$('userChip'), lo=$('logoutBtn');
    if(!ul||!lo) return;
    var st=S.getStatus();
    if(st.mode==='cloud' && st.user){
      ul.textContent='👤 '+st.user+(st.isAdmin?'（管理员）':'');
      ul.title='当前登录账号：'+st.user+(st.userEmail?(' · '+st.userEmail):'');
      ul.classList.remove('hidden');
      lo.classList.remove('hidden');
    }else{
      ul.classList.add('hidden');
      lo.classList.add('hidden');
    }
  }

  async function doLogin(){
    var username=$('loginEmail').value.trim();
    var pwd=$('loginPassword').value;
    var remember=!$('loginRemember')||$('loginRemember').checked;
    if(!username||!pwd){ setMsg('loginMsg','请输入用户名和密码'); return; }
    var btn=$('loginBtn');
    btn.disabled=true;
    setMsg('loginMsg','正在登录…',true);
    try{
      await S.signIn(username,pwd,remember);
      $('loginPassword').value='';
      setMsg('loginMsg','');
      hideLogin();
      appBooted=true;
      bootApp();
      var st=S.getStatus();
      toast('已登录：'+(st.user||username)+(st.isAdmin?'（管理员）':'')+(remember?'':'（未记住登录，关闭浏览器后需重新登录）'));
    }catch(err){
      var em=((err&&err.message)||String(err)).replace(/^注册失败：/,'');
      if(/用户名或密码错误/.test(em)===false && /invalid/i.test(em)) em='用户名或密码错误';
      setMsg('loginMsg','登录失败：'+em);
    }finally{
      btn.disabled=false;
    }
  }
  async function doRegister(){
    var username=$('loginEmail').value.trim();
    var pwd=$('loginPassword').value;
    var pwd2=$('loginPassword2').value;
    if(!username){ setMsg('loginMsg','请输入用户名'); return; }
    if(pwd.length<6){ setMsg('loginMsg','密码至少 6 位（Supabase 的密码长度要求）'); return; }
    if(pwd!==pwd2){ setMsg('loginMsg','两次输入的密码不一致'); return; }
    var remember=!$('loginRemember')||$('loginRemember').checked;
    var btn=$('loginBtn');
    btn.disabled=true;
    setMsg('loginMsg','正在注册…',true);
    try{
      var res=await S.signUp(username,pwd,remember);
      if(res && res.state==='ready'){
        $('loginPassword').value=''; $('loginPassword2').value='';
        setMsg('loginMsg','');
        hideLogin();
        appBooted=true;
        bootApp();
        toast('注册成功，已自动登录：'+username);
        return;
      }
      setLoginMode('login');
      $('loginEmail').value=username;
      setMsg('loginMsg','注册已提交，但 Supabase 后台仍开启了「Confirm email（邮箱确认）」，暂时无法登录。请管理员到 Supabase → Authentication → Sign In / Providers → Email 关闭 Confirm email 后再登录。');
    }catch(err){
      setMsg('loginMsg','注册失败：'+((err&&err.message)||err));
    }finally{
      btn.disabled=false;
    }
  }
  function submitLoginForm(){
    if(loginMode==='register') doRegister(); else doLogin();
  }
  $('loginBtn').onclick=submitLoginForm;
  $('tabLogin').onclick=function(){ setLoginMode('login'); };
  $('tabRegister').onclick=function(){ setLoginMode('register'); };
  ['loginEmail','loginPassword','loginPassword2'].forEach(function(id){
    var el=$(id); if(!el) return;
    el.addEventListener('keydown',function(e){ if(e.key==='Enter'){ e.preventDefault(); submitLoginForm(); } });
  });
  $('logoutBtn').onclick=async function(){
    try{ await S.signOut(); }catch(e){}
    appBooted=false;
    state.currentProject=null;
    state.currentReport=null;
    showLogin('已退出登录。');
  };

  // ===== 顶部云存储状态（本机存储 / 云端同步中 / 云端已连接 / 云端异常） =====
  function renderCloudStatus(){
    var el=$('cloudStatus'); if(!el) return;
    var st=S.getStatus();
    el.classList.remove('cloud','loading','err');
    if(st.mode==='local'){
      el.textContent='本机存储';
      el.title='数据保存在本机浏览器；在 supabase-config.js 填入配置并重新部署后可多人共享';
      return;
    }
    if(st.state==='auth'){
      el.textContent='未登录';
      el.title='请使用用户名和密码登录；没有账号可在登录页点「注册新账号」';
    } else if(st.state==='loading'){
      el.classList.add('loading'); el.textContent='云端同步中…';
      el.title='正在从 Supabase 云端读取数据';
    } else if(st.state==='error'){
      el.classList.add('err'); el.textContent='云端异常 · 点击重试';
      el.title='云端连接失败：'+(st.error||'点击重试');
    } else {
      el.classList.add('cloud'); el.textContent='☁ 云端已连接';
      el.title='数据保存在 Supabase 云端 · 点击从云端刷新最新数据';
    }
  }

  $('cloudStatus').onclick=async function(){
    var st=S.getStatus();
    if(st.mode==='local'){
      toast('当前为本机存储模式：在 supabase-config.js 填入 Supabase 地址和密钥并重新部署后启用云端');
      return;
    }
    if(st.state==='loading'){ toast('正在同步云端数据，请稍候…'); return; }
    try{
      await S.refresh();
      state.projects=S.projects();
      loadRecent();
      renderCloudStatus();
      if(!$('fillPage').classList.contains('hidden')){
        var pid=state.fillProjectId || (state.currentProject&&state.currentProject.id);
        if(pid) loadFillSources(pid);
      } else if(!$('detailPage').classList.contains('hidden') && state.currentProject){
        openProject(state.currentProject.id);
      } else {
        gotoProjects();
      }
      toast('已同步云端最新数据');
    }catch(err){
      renderCloudStatus();
      toast('刷新失败：'+((err&&err.message)||err));
    }
  };

  function loadRecent(){
    var all=S.allReports('final');
    all.sort(function(a,b){ var da=a.report_date||'',db=b.report_date||''; return db.localeCompare(da); });
    state.recent=all.slice(0,12);
  }

  function gotoProjects(){
    qa('.page').forEach(function(p){p.classList.add('hidden');});
    $('projectPage').classList.remove('hidden');
    renderProjects(); renderRecent();
  }

  function renderProjects(){
    var grid=$('projectGrid');
    grid.innerHTML=state.projects.map(function(p){
      var cnt=S.reports(p.id,'final').length;
      return '<div class="project-card" data-id="'+p.id+'">'+
        '<div class="pc-top"><div class="pc-icon">'+(p.icon||'⛰')+'</div><div class="pc-code">'+esc(p.code)+'</div></div>'+
        '<h3>'+esc(p.name)+'</h3><div class="pc-desc">'+esc(p.description||'')+'</div>'+
        '<div class="pc-meta"><span>已报送 <b>'+cnt+'</b> 期</span><span>查看数据 →</span></div></div>';
    }).join('');
    qa('.project-card').forEach(function(c){ c.onclick=function(){ openProject(+c.dataset.id); }; });
  }

  function renderRecent(){
    var el=$('recentReports');
    if(!state.recent.length){el.innerHTML='<div class="recent-item muted">暂无报送记录，点击项目卡片录入第一期数据。</div>';return;}
    el.innerHTML=state.recent.map(function(r){
      var p=state.projects.find(function(x){return x.id===r.project_id;});
      return '<div class="recent-item"><div class="ri-left"><span class="ri-dot"></span><div>'+
        '<div class="ri-title">'+esc(p?p.name:'项目')+' · '+esc(r.period)+'</div>'+
        '<div class="ri-sub">填报人：'+esc(r.reporter||'—')+' · 报送日期 '+(r.report_date?window.Charts.shortDate(r.report_date):'—')+'</div></div></div>'+
        '<div class="ri-right">'+ (r.avg_over!=null?('平均超挖 '+r.avg_over+'cm'):'') +'</div></div>';
    }).join('');
  }

  function openProject(pid){
    state.currentProject=state.projects.find(function(p){return p.id===pid;});
    if(!state.currentProject) return;
    qa('.page').forEach(function(p){p.classList.add('hidden');});
    $('detailPage').classList.remove('hidden');
    $('crumbName').textContent=state.currentProject.name;
    $('detailTitle').textContent=state.currentProject.name;
    $('detailDesc').textContent=state.currentProject.description||'';
    loadProjectReports(pid);
  }

  // 三个视图：current=本期(最新施工日期) / d:日期=自选某天 / summary=全部日期汇总
  function loadProjectReports(pid){
    state.reports=S.reports(pid,'final');
    state.dayViews=buildDayViews(); // 按施工日期聚合，与文件数无关
    var days=state.dayViews;
    state.reports.forEach(function(x,i){ x.__isCurrent=(i===0); });
    if(days.length) days[days.length-1].__isCurrent=true;
    var sel=$('periodSelect');
    if(!days.length){
      sel.innerHTML='<option value="">暂无施工日期</option>';
      state.currentReport=null;
      $('kpiRow').innerHTML='<div class="kpi muted">该项目暂无数据，请点击「在线填报」或「上传报送数据」。</div>';
      $('aiSummaryBox').textContent='暂无数据';
      $('periodBanner').innerHTML='';
      if(window.Charts){ window.Charts.clearDashboard(); window.Charts.clearHistory(); }
      $('histFrom').value=''; $('histTo').value=''; state.histFrom=''; state.histTo='';
      $('baseInfo').textContent=''; initBaselineUI();
      renderHistory();
      return;
    }
    var latest=days[days.length-1];
    var html='<optgroup label="① 本期（最新施工日期）"><option value="current">本期 · '+fmtDay(latest.date)+'　'+latest.total_rows+' 条</option></optgroup>';
    html+='<optgroup label="② 已有日期（自选）">'+days.map(function(d){
      return '<option value="d:'+d.date+'">'+fmtDay(d.date)+'　'+d.total_rows+' 条</option>';
    }).join('')+'</optgroup>';
    var totalRows=days.reduce(function(a,d){return a+d.total_rows;},0);
    html+='<optgroup label="③ 汇总（全部）"><option value="summary">全部汇总（共 '+days.length+' 天 / '+totalRows+' 条）</option></optgroup>';
    sel.innerHTML=html;
    sel.value='current';
    initHistoryFilter();
    initBaselineUI();
    showView('current');
    renderHistory();
  }

  // 把全部施工日期的明细合并成一份数据，用于「汇总」视图
  function buildSummaryReport(){
    var rows=[];
    state.dayViews.forEach(function(d){ rows=rows.concat(d.raw_rows); });
    var stats=P.consolidate(rows);
    var t=stats.total;
    return {
      id:'summary', period:'全部日期汇总', report_date:'', reporter:'—',
      stats:stats, summary_text:P.buildSummaryText(stats, rows), raw_rows:rows,
      total_rows:t.rows, avg_over:t.avgOver, avg_coef:t.avgCoef,
      dayCount:state.dayViews.length
    };
  }

  // 按视图 key 取出要展示的数据，统一交给 showReport 渲染
  function showView(key){
    var rep, label, viewKey;
    if(key==='summary'){
      rep=buildSummaryReport(); label='全部汇总'; viewKey='summary';
    } else if(String(key).indexOf('d:')===0){
      var date=String(key).slice(2);
      rep=state.dayViews.find(function(d){return d.date===date;});
      label='该日明细'; viewKey='day';
    } else {
      rep=state.dayViews[state.dayViews.length-1]; label='本期'; viewKey='current';
    }
    if(!rep) return;
    rep.__viewLabel=label; rep.__viewKey=viewKey;
    showReport(rep);
    $('downloadBtn').textContent = viewKey==='summary'?'下载汇总':viewKey==='day'?'下载该日':'下载本期';
  }

  // ===== 围岩等级对比基准：历史平均 / 指定某一天 / 日期范围平均 =====
  function currentDates(){
    var set={};
    ((state.currentReport&&state.currentReport.raw_rows)||[]).forEach(function(r){
      if(r&&r.date) set[toISODate(r.date)]=1;
    });
    return Object.keys(set);
  }
  function selectedBaselineDays(){
    var days=state.dayViews, m=state.baseMode;
    if(m==='day' && state.baseDay) return days.filter(function(d){return d.date===state.baseDay;});
    if(m==='range') return days.filter(function(d){
      if(state.baseFrom&&d.date<state.baseFrom) return false;
      if(state.baseTo&&d.date>state.baseTo) return false;
      return true;
    });
    // 历史平均 = 除当前视图所覆盖日期以外的所有日期
    var cur=currentDates(), out=days.filter(function(d){return cur.indexOf(d.date)<0;});
    return out.length?out:days;
  }
  function buildBaseline(){
    var days=selectedBaselineDays();
    if(!days.length) return null;
    var rows=[];
    days.forEach(function(d){ rows=rows.concat(d.raw_rows||[]); });
    if(!rows.length) return null;
    var first=fmtDay(days[0].date), last=fmtDay(days[days.length-1].date);
    var label;
    if(state.baseMode==='day') label=first+' 单日';
    else if(state.baseMode==='range') label=first+'—'+last+' 平均（'+days.length+' 天）';
    else label='历史平均（'+first+'—'+last+'，'+days.length+' 天）';
    return { label:label, stats:P.consolidate(rows), days:days };
  }
  function updateBaseInfo(){
    var el=$('baseInfo'); if(!el) return;
    var b=buildBaseline();
    el.textContent=b?('当前基准：'+b.label+' · '+b.days.length+' 天'):'当前基准：无可对比数据';
  }
  function syncBaseControls(){
    var m=state.baseMode;
    $('baseDay').classList.toggle('hidden',m!=='day');
    $('baseFrom').classList.toggle('hidden',m!=='range');
    $('baseSep').classList.toggle('hidden',m!=='range');
    $('baseTo').classList.toggle('hidden',m!=='range');
  }
  function initBaselineUI(){
    var days=state.dayViews;
    $('baseDay').innerHTML=days.map(function(d){
      return '<option value="'+d.date+'">'+fmtDay(d.date)+'</option>';
    }).join('');
    var iso=days.map(function(d){return d.date;}).sort();
    state.baseDay=days.length?days[days.length-1].date:'';
    $('baseDay').value=state.baseDay;
    state.baseFrom=iso[0]||''; state.baseTo=iso[iso.length-1]||'';
    $('baseFrom').value=state.baseFrom; $('baseTo').value=state.baseTo;
    $('baseMode').value=state.baseMode;
    syncBaseControls();
    updateBaseInfo();
  }
  function applyBaseline(){
    state.baseMode=$('baseMode').value;
    state.baseDay=$('baseDay').value;
    state.baseFrom=$('baseFrom').value;
    state.baseTo=$('baseTo').value;
    if(state.baseMode==='range' && state.baseFrom && state.baseTo && state.baseFrom>state.baseTo){
      var tmp=state.baseFrom; state.baseFrom=state.baseTo; state.baseTo=tmp;
      $('baseFrom').value=state.baseFrom; $('baseTo').value=state.baseTo;
    }
    syncBaseControls();
    var b=buildBaseline();
    if(state.currentReport && window.Charts) window.Charts.renderDashboard(state.currentReport, b);
    updateBaseInfo();
    toast('对比基准已更新：'+(b?b.label:'无可对比数据'));
  }

  // 构造历史趋势图数据点：按施工日期升序，高亮本期（最新日期）
  function buildTrendPoints(field){
    var latest=state.dayViews.length?state.dayViews[state.dayViews.length-1].date:'';
    return state.dayViews.map(function(d){
      var t=(d.stats&&d.stats.total)||{};
      return { label:fmtDay(d.date), value:t[field], current:(d.date===latest) };
    });
  }

  function showReport(rep){
    state.currentReport=rep;
    var t=(rep.stats&&rep.stats.total)||{};
    var viewKey=rep.__viewKey||'current';
    var viewLabel=rep.__viewLabel||(viewKey==='current'?'本期':viewKey==='summary'?'全部汇总':'该日明细');
    var tagClass=viewKey==='current'?'cur':viewKey==='summary'?'sum':'hist';
    var dataDay=rep.date?fmtDay(rep.date):(viewKey==='summary'?'':'');
    var dateText=viewKey==='summary'?('全部 '+state.dayViews.length+' 天合并'):(dataDay||'未标注日期');
    var src=viewKey==='summary'?'':(rep.sourcePeriods&&rep.sourcePeriods.length?('　·　来源期次 '+esc(rep.sourcePeriods.join('、'))):'');
    $('periodBanner').innerHTML=
      '<div class="pb-left"><span class="pb-tag '+tagClass+'">'+viewLabel+'</span>'+
      '<span class="pb-title">'+esc(viewKey==='summary'?'全部汇总':(dataDay||rep.period||'未命名日期'))+'</span></div>'+
      '<div class="pb-meta">'+(viewKey==='summary'?'数据范围':'数据日期')+'：'+dateText+'　·　'+t.rows+' 个循环'+src+'　·　填报：'+esc(rep.reporter||'—')+'</div>';
    $('kpiRow').innerHTML=
      kpi(viewKey==='summary'?'汇总循环数':(viewKey==='current'?'本期循环数':'当日循环数'),t.rows,'个')+
      kpi('平均线性超挖',t.avgOver,'cm', viewKey==='current'?trendOf('avgOver'):0)+
      kpi('最大超挖',t.maxOver,'cm')+
      kpi('平均消耗系数',t.avgCoef,'', viewKey==='current'?trendOf('avgCoef'):0)+
      kpi('最大消耗系数',t.maxCoef,'')+
      kpi('超挖达标率',t.overStandardRate,'%')+
      kpi('综合评分',P.scores(rep.stats||{}).综合,'分');
    $('aiSummaryBox').innerHTML='<h4>'+viewLabel+'归纳摘要（自动汇总口径）</h4>'+summaryHtml(rep.summary_text);
    if(window.Charts) window.Charts.renderDashboard(rep, buildBaseline());
    updateBaseInfo();
    renderRows(rep);
  }

  // 摘要里的「还需特别说明的事项」（来自 010 表最后一列）单独做成醒目区块
  function summaryHtml(text){
    var s=String(text||'暂无');
    var mark='【还需特别说明的事项】';
    var i=s.indexOf(mark);
    if(i<0) return esc(s);
    return esc(s.slice(0,i))+
      '<div class="summary-notes"><div class="sn-head">还需特别说明的事项（010 表备注列）</div>'+
      esc(s.slice(i+mark.length))+'</div>';
  }

  function kpi(label,val,unit,trend){
    var tr='';
    if(trend && trend!==0){
      var up=trend>0;
      tr='<div class="kpi-trend '+(up?'up':'down')+'">'+(up?'▲':'▼')+' 较上期 '+Math.abs(trend).toFixed(1)+'</div>';
    }
    return '<div class="kpi"><div class="kpi-label">'+label+'</div><div class="kpi-value">'+(val==null?'—':val)+' <small>'+(unit||'')+'</small></div>'+tr+'</div>';
  }
  function trendOf(field){
    var ds=state.dayViews;
    if(ds.length<2) return 0;
    var cur=ds[ds.length-1].stats&&ds[ds.length-1].stats.total;
    var prev=ds[ds.length-2].stats&&ds[ds.length-2].stats.total;
    if(!cur||!prev||cur[field]==null||prev[field]==null) return 0;
    return +(cur[field]-prev[field]).toFixed(1);
  }

  function renderRows(rep){
    var rows=rep.raw_rows||[];
    var keys=['date','tunnel','rock','advance','maxOver','avgLinearOver','maxUnder','avgUnder','shotShould','shotActual','shotOver','shotCoef'];
    var labels=P.HEADERS;
    var thead='<tr>'+keys.map(function(k){return '<th>'+(labels[k]||k)+'</th>';}).join('')+'</tr>';
    $('rowsTable').querySelector('thead').innerHTML=thead;
    $('rowCount').textContent='共 '+rows.length+' 条';
    function draw(list,matched){
      $('rowsTable').querySelector('tbody').innerHTML=list.map(function(r){
        return '<tr>'+keys.map(function(k){var v=r[k];return '<td>'+(v==null||v===''?'—':esc(v))+'</td>';}).join('')+'</tr>';
      }).join('');
      $('rowCount').textContent = (matched!=null?('匹配 '+matched+' 条 · '):'共 ')+rows.length+' 条'+(list.length<matched?'（显示前 '+list.length+' 条）':'');
    }
    draw(rows.slice(0,120),rows.length);
    $('rowSearch').oninput=function(){
      var kw=this.value.trim().toLowerCase();
      var hit=kw?rows.filter(function(r){return JSON.stringify(r).toLowerCase().indexOf(kw)>=0;}):rows;
      draw(hit.slice(0,120),hit.length);
    };
  }

  function renderHistory(){
    var el=$('historyList');
    var cnt=$('histCount');
    var days=state.dayViews;
    if(!days.length){
      el.innerHTML='<div class="muted">暂无历史数据</div>';
      if(cnt) cnt.textContent='';
      return;
    }
    // 按数据日期范围过滤
    var from=state.histFrom, to=state.histTo;
    var list=days.filter(function(d){
      if(from&&d.date<from) return false;
      if(to&&d.date>to) return false;
      return true;
    });
    if(cnt) cnt.textContent='显示 '+list.length+' / '+days.length+' 天'+
      ((from||to)?('（'+((from?fmtDay(from):'最早')+' — '+(to?fmtDay(to):'最新'))+'）'):'（全部）');
    if(!list.length){
      el.innerHTML='<div class="muted">该日期范围内没有数据，请调整范围或点「全部」。</div>';
      return;
    }
    // 列表按日期倒序（最新在上）
    var desc=list.slice().reverse();
    el.innerHTML=desc.map(function(d){
      var t=(d.stats&&d.stats.total)||{};
      var fullIdx=days.findIndex(function(x){return x.date===d.date;});
      var prev=days[fullIdx-1]; // 上一天（更早）
      var pt=prev&&prev.stats&&prev.stats.total;
      function chg(field){
        if(!pt||pt[field]==null||t[field]==null) return '';
        var v=+(t[field]-pt[field]).toFixed(2);
        if(Math.abs(v)<0.005) return '<span class="hi-chg flat">持平</span>';
        return '<span class="hi-chg '+(v>0?'up':'down')+'">'+(v>0?'▲':'▼')+Math.abs(v)+'</span>';
      }
      var day=fmtDay(d.date)||'—';
      return '<div class="hist-item '+(d.__isCurrent?'current':'')+'" data-date="'+d.date+'">'+
        '<div class="hist-main"><div class="hist-head"><h4>'+esc(day)+'</h4>'+
        (d.__isCurrent?'<span class="hist-cur-tag">本期</span>':'')+'</div>'+
        '<div class="hi-meta">数据日期 '+day+' · '+t.rows+' 个循环 · 填报 '+esc(d.reporter||'—')+'</div></div>'+
        '<div class="hi-stats"><div class="hi-stat"><b>'+(t.avgOver==null?'—':t.avgOver)+'</b><span>平均超挖cm</span>'+chg('avgOver')+'</div>'+
        '<div class="hi-stat"><b>'+(t.avgCoef==null?'—':t.avgCoef)+'</b><span>消耗系数</span>'+chg('avgCoef')+'</div>'+
        '<div class="hi-stat"><b>'+(t.overStandardRate==null?'—':t.overStandardRate)+'%</b><span>达标率</span></div></div></div>';
    }).join('');
    qa('.hist-item').forEach(function(it){
      it.onclick=function(){
        var key='d:'+it.dataset.date;
        $('periodSelect').value=key; showView(key);
        qa('.tab').forEach(function(x){x.classList.remove('active');});
        q('.tab[data-tab="charts"]').classList.add('active');
        qa('.tab-panel').forEach(function(x){x.classList.add('hidden');});
        $('tab-charts').classList.remove('hidden');
        window.scrollTo({top:0,behavior:'smooth'});
      };
    });
    // 历史 tab 可见时，趋势图跟随当前日期筛选范围刷新
    if(!$('tab-history').classList.contains('hidden') && window.Charts){
      window.Charts.renderHistory({ over:buildTrendPoints('avgOver'), coef:buildTrendPoints('avgCoef') });
    }
  }

  // 历史日期范围筛选：进入项目时把日期输入默认设为数据的最早/最晚施工日期
  function initHistoryFilter(){
    var days=state.dayViews.map(function(d){return d.date;}).filter(Boolean).sort();
    $('histFrom').value=state.histFrom=days[0]||'';
    $('histTo').value=state.histTo=days[days.length-1]||'';
  }

  qa('.tab').forEach(function(t){
    t.onclick=function(){
      qa('.tab').forEach(function(x){x.classList.remove('active');});
      t.classList.add('active');
      qa('.tab-panel').forEach(function(x){x.classList.add('hidden');});
      $('tab-'+t.dataset.tab).classList.remove('hidden');
      // 趋势图在历史 tab 可见时才渲染，避免隐藏容器导致宽度为 0
      if(t.dataset.tab==='history' && window.Charts){
        window.Charts.renderHistory({ over:buildTrendPoints('avgOver'), coef:buildTrendPoints('avgCoef') });
      }
    };
  });
  $('histFilterBtn').onclick=function(){ state.histFrom=$('histFrom').value; state.histTo=$('histTo').value; renderHistory(); };
  $('histAllBtn').onclick=function(){
    var days=state.dayViews.map(function(d){return d.date;}).filter(Boolean).sort();
    state.histFrom=days[0]||''; state.histTo=days[days.length-1]||'';
    $('histFrom').value=state.histFrom; $('histTo').value=state.histTo;
    renderHistory();
  };
  $('backToProjects').onclick=function(e){e.preventDefault();gotoProjects();};

  $('exportAllBtn').onclick=function(){
    var n=S.exportAll();
    toast('已导出 '+n+' 期数据，可发给别人导入');
  };
  $('importAllBtn').onclick=function(){ $('importAllFile').click(); };
  $('importAllFile').onchange=function(){
    var f=this.files[0]; if(!f) return;
    var input=this;
    var reader=new FileReader();
    reader.onload=async function(){
      try{
        var n=await S.importAll(reader.result);
        toast('已导入 '+n+' 期数据'+(S.getStatus().mode==='cloud'?'（已同步到云端）':''));
        loadRecent(); gotoProjects();
      }catch(err){ toast('导入失败：'+((err&&err.message)||err)); }
      input.value='';
    };
    reader.readAsText(f);
  };

  $('downloadBtn').onclick=function(){
    var rep=state.currentReport;
    if(!rep){ toast('请先选择一期数据'); return; }
    var rows=rep.raw_rows||[];
    if(!rows.length){ toast('该期没有可导出的明细'); return; }
    var stats=rep.stats||P.consolidate(rows);
    var name=window.Exporter.downloadExcel(rows, stats, {
      project:state.currentProject?state.currentProject.name:'项目',
      reporter:rep.reporter||'', period:rep.period||'', summary:rep.summary_text||''
    });
    toast('已下载：'+name);
  };

  $('downloadAllBtn').onclick=function(){
    var list=state.reports.filter(function(r){return (r.raw_rows||[]).length;});
    if(!list.length){ toast('该项目暂无可导出的数据'); return; }
    var name=window.Exporter.downloadAll(list, state.currentProject?state.currentProject.name:'项目');
    toast('已下载：'+name+'（共 '+list.length+' 期）');
  };

  // ===== 下载 xx日期-xx日期 的数据 =====
  function initRangeUI(){
    var days=state.dayViews;
    var opts=days.map(function(d){
      return '<option value="'+d.date+'">'+fmtDay(d.date)+'（'+d.total_rows+' 条）</option>';
    }).join('');
    $('rangeFrom').innerHTML=opts;
    $('rangeTo').innerHTML=opts;
    $('rangeFrom').value=days.length?days[0].date:'';
    $('rangeTo').value=days.length?days[days.length-1].date:'';
    updateRangeInfo();
  }
  function rangeDays(){
    var from=$('rangeFrom').value, to=$('rangeTo').value;
    if(from&&to&&from>to){ var t=from; from=to; to=t; }
    return state.dayViews.filter(function(d){
      if(from&&d.date<from) return false;
      if(to&&d.date>to) return false;
      return true;
    });
  }
  function updateRangeInfo(){
    var ds=rangeDays();
    var n=ds.reduce(function(a,d){return a+d.total_rows;},0);
    var el=$('rangeInfo');
    el.textContent=ds.length?('将导出 '+ds.length+' 天 / '+n+' 条循环'):'该范围没有数据';
    el.className='msg'+(ds.length?' ok':'');
    $('confirmRange').disabled=!ds.length;
  }
  $('downloadRangeBtn').onclick=function(){
    if(!state.dayViews.length){ toast('该项目暂无可导出的数据'); return; }
    initRangeUI();
    $('rangeModal').classList.remove('hidden');
  };
  function closeRange(){ $('rangeModal').classList.add('hidden'); }
  $('closeRange').onclick=closeRange;
  $('cancelRange').onclick=closeRange;
  $('rangeModal').querySelector('.modal-mask').onclick=closeRange;
  $('rangeFrom').onchange=updateRangeInfo;
  $('rangeTo').onchange=updateRangeInfo;
  $('confirmRange').onclick=function(){
    var ds=rangeDays();
    if(!ds.length){ toast('该范围没有数据'); return; }
    var project=state.currentProject?state.currentProject.name:'项目';
    var name;
    if($('rangeSplit').checked){
      name=window.Exporter.downloadDaySheets(ds, project);
    }else{
      var rows=[];
      ds.forEach(function(d){ rows=rows.concat(d.raw_rows||[]); });
      var stats=P.consolidate(rows);
      name=window.Exporter.downloadExcel(rows, stats, {
        project:project, reporter:'', period:ds[0].date+'至'+ds[ds.length-1].date,
        summary:P.buildSummaryText(stats,rows)
      });
    }
    toast('已下载：'+name+'（'+ds.length+' 天）');
    closeRange();
  };

  // ===== 对比基准控件 =====
  $('baseMode').onchange=function(){ state.baseMode=this.value; syncBaseControls(); };
  $('baseApplyBtn').onclick=applyBaseline;

  $('uploadBtn').onclick=function(){
    $('uploadPeriod').value='';
    $('uploadReporter').value='';
    $('uploadMsg').textContent='';
    $('uploadPreview').classList.add('hidden');
    state.pendingUpload=null;
    $('confirmUpload').disabled=true;
    $('uploadModal').classList.remove('hidden');
  };
  function closeUpload(){ $('uploadModal').classList.add('hidden'); }
  $('closeUpload').onclick=closeUpload;
  $('cancelUpload').onclick=closeUpload;
  q('.modal-mask').onclick=closeUpload;
  $('dropZone').onclick=function(){$('fileInput').click();};
  $('fileInput').onchange=function(){ if(this.files[0]) handleFile(this.files[0]); };
  ['dragenter','dragover'].forEach(function(e){$('dropZone').addEventListener(e,function(ev){ev.preventDefault();$('dropZone').classList.add('dragover');});});
  ['dragleave','drop'].forEach(function(e){$('dropZone').addEventListener(e,function(ev){ev.preventDefault();$('dropZone').classList.remove('dragover');});});
  $('dropZone').addEventListener('drop',function(ev){ if(ev.dataTransfer.files[0]) handleFile(ev.dataTransfer.files[0]); });

  // ===== 删除已上传/保存的数据（按上传记录逐条删除） =====
  function fmtSavedTime(iso){
    if(!iso) return '—';
    var d=new Date(iso); if(isNaN(d.getTime())) return String(iso);
    function p(n){ return (n<10?'0':'')+n; }
    return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes());
  }
  function reportDates(rep){
    var set={};
    (rep.raw_rows||[]).forEach(function(r){ if(r&&r.date){ var iso=toISODate(r.date); if(iso) set[iso]=1; } });
    return Object.keys(set).sort();
  }
  function renderDeleteList(){
    var list=S.reports(state.currentProject.id).filter(function(r){ return (r.raw_rows||[]).length; });
    var el=$('deleteList');
    if(!list.length){ el.innerHTML='<div class="delete-empty">当前项目暂无已上传或保存的数据。</div>'; return; }
    el.innerHTML=list.map(function(rep){
      var rows=rep.raw_rows||[];
      var uniq=P.dedupeRows?P.dedupeRows(rows).length:rows.length;
      var ds=reportDates(rep);
      var dateTxt=ds.length?(ds.length>1?(fmtDay(ds[0])+' — '+fmtDay(ds[ds.length-1])+'（'+ds.length+' 天）'):fmtDay(ds[0])):'未标注日期';
      var tags=rep.__seed?'<span class="del-tag seed">示例数据</span>':(rep.status==='draft'?'<span class="del-tag draft">草稿</span>':'<span class="del-tag">已保存</span>');
      var uploader=rep.__uploaded_by_name || rep.updated_by_name || rep.__uploaded_by || rep.updated_by || '—';
      var uploadTime=fmtSavedTime(rep.__created_at || rep.created_at);
      var can=S.canDelete(rep);
      var btn=can
        ? '<button type="button" class="del-btn" data-del-id="'+rep.id+'">删除</button>'
        : '<button type="button" class="del-btn locked" disabled title="只有上传者本人在上传后 24 小时内可以删除；管理员可删除全部">不可删除</button>';
      var lockNote=can?'':' <span class="del-lock">（非本人 24 小时内上传，仅管理员可删）</span>';
      return '<div class="del-item"><div class="del-main">'+
        '<div class="del-title">'+esc(rep.period||'未命名期次')+tags+'</div>'+
        '<div class="del-meta">数据日期：'+esc(dateTxt)+' · '+uniq+' 条循环'+(uniq!==rows.length?('（原始 '+rows.length+' 条）'):'')+' · 填报：'+esc(rep.reporter||'—')+'</div>'+
        '<div class="del-src">来源：'+esc(rep.source_file||'—')+' · 上传人：'+esc(uploader)+' · 上传时间：'+esc(uploadTime)+lockNote+'</div>'+
        '</div>'+btn+'</div>';
    }).join('');
  }
  function deleteReportById(id){
    id=+id;
    var rep=null;
    S.reports(state.currentProject.id).forEach(function(r){ if(r.id===id) rep=r; });
    if(!rep){ setMsg('deleteMsg','未找到该条记录'); return; }
    setMsg('deleteMsg',(S.getStatus().mode==='cloud'?'正在从云端删除…':'正在删除…'),true);
    S.remove(id).then(function(ok){
      if(!ok){ setMsg('deleteMsg','删除失败，请刷新后重试'); return; }
      loadRecent();
      loadProjectReports(state.currentProject.id);
      renderDeleteList();
      setMsg('deleteMsg','已删除期次「'+(rep.period||'未命名期次')+'」（'+(rep.raw_rows||[]).length+' 条），删除后不可恢复。',true);
      toast('已删除期次「'+(rep.period||'未命名期次')+'」');
    }).catch(function(err){
      setMsg('deleteMsg','删除失败：'+((err&&err.message)||err));
    });
  }
  function openDeleteModal(){
    setMsg('deleteMsg','');
    renderDeleteList();
    $('deleteModal').classList.remove('hidden');
  }
  function closeDeleteModal(){ $('deleteModal').classList.add('hidden'); }
  $('deleteDataBtn').onclick=openDeleteModal;
  $('closeDelete').onclick=closeDeleteModal;
  $('cancelDelete').onclick=closeDeleteModal;
  $('deleteModal').querySelector('.modal-mask').onclick=closeDeleteModal;
  $('deleteList').onclick=function(ev){
    var btn=ev.target;
    while(btn && btn!==this && !(btn.classList && btn.classList.contains('del-btn'))) btn=btn.parentNode;
    if(!btn || btn===this) return;
    if(btn.getAttribute('data-armed')!=='1'){
      qa('#deleteList .del-btn.armed').forEach(function(b){
        b.classList.remove('armed'); b.removeAttribute('data-armed'); b.textContent='删除'; clearTimeout(b._t);
      });
      btn.setAttribute('data-armed','1');
      btn.classList.add('armed');
      btn.textContent='确认删除';
      btn._t=setTimeout(function(){
        if(btn.getAttribute('data-armed')==='1'){ btn.removeAttribute('data-armed'); btn.classList.remove('armed'); btn.textContent='删除'; }
      },4000);
      return;
    }
    clearTimeout(btn._t);
    deleteReportById(btn.getAttribute('data-del-id'));
  };

  // 汇总某项目已有的全部明细行，并标注其所属期次，供增量比对使用
  function collectExistingRows(pid){
    var all=S.reports(pid); // 正式 + 草稿都算已有数据
    var out=[];
    all.forEach(function(rep){
      (rep.raw_rows||[]).forEach(function(r){
        var c=Object.assign({},r); c.__ownerPeriod=rep.period||''; out.push(c);
      });
    });
    return out;
  }

  async function saveUploadedRows(rows, period, reporter, sourceFile){
    var stats=P.consolidate(rows);
    var summary=P.buildSummaryText(stats, rows);
    var t=stats.total;
    await S.save({
      project_id:state.currentProject.id,
      period:period, report_date:periodToDate(period),
      reporter:reporter, source_file:sourceFile,
      raw_rows:rows, stats:stats, summary_text:summary,
      total_rows:t.rows, avg_over:t.avgOver, avg_coef:t.avgCoef,
      status:'final', owner_name:reporter, created_at:new Date().toISOString()
    });
    loadRecent();
    loadProjectReports(state.currentProject.id);
  }

  // 上传后展示比对结果：重复 / 新增 / 不一致
  function renderComparePreview(cmp, fileName, sheetInfo){
    var sheetLine='';
    if(sheetInfo && sheetInfo.sheets && sheetInfo.sheets.length){
      sheetLine='<div class="sheet-info">已读取 <b>'+sheetInfo.sheets.length+'</b> 个 Sheet：'+
        sheetInfo.sheets.map(function(s){return esc(s.name)+'（'+s.count+' 条）';}).join('、')+
        (sheetInfo.duplicateCount?'；已去重 <b>'+sheetInfo.duplicateCount+'</b> 条重复循环（实际 '+cmp.inputCount+' 条）':'')+
        (sheetInfo.skipped&&sheetInfo.skipped.length?'；已跳过非报送表：'+sheetInfo.skipped.map(esc).join('、'):'')+
        '</div>';
    }
    var html='<h5>比对完成 · '+esc(fileName)+'</h5>'+sheetLine+
      '<div class="merge-stats">'+
        '<span class="ms same">重复 <b>'+cmp.sameCount+'</b> 条（跳过）</span>'+
        '<span class="ms add">新增 <b>'+cmp.addedCount+'</b> 条（将加入）</span>'+
        '<span class="ms conf">不一致 <b>'+cmp.conflictCount+'</b> 条（需确认）</span>'+
      '</div>';
    if(cmp.conflictCount){
      html+='<div class="conflict-hint">下列记录与已有数据不一致（红框为改动处）。可「仅导入新增」跳过它们，或「载入表格逐条确认」逐格修改后保存。</div>';
      html+='<div class="conflict-list">'+cmp.conflicts.slice(0,12).map(function(c,i){
        var r=c.row;
        return '<div class="conflict-item"><div class="ci-head">'+(i+1)+'. '+esc(r.tunnel||'未填隧道')+' · '+esc(r.date||'未填日期')+(c.row.__matchPeriod?' · 原属 '+esc(c.row.__matchPeriod):'')+'</div>'+
          '<div class="ci-diffs">'+c.diffs.map(function(d){
            return '<span><b>'+esc(d.label)+'</b>：'+esc(d.old||'空')+' → '+esc(d.neu||'空')+'</span>';
          }).join('')+'</div></div>';
      }).join('')+'</div>';
      if(cmp.conflictCount>12) html+='<div class="muted" style="margin-top:6px">仅显示前 12 条，其余 '+cmp.conflictCount+' 条可在填报表格里查看。</div>';
    }
    if(!cmp.rows.length) html+='<div class="merge-empty">表中数据与已有记录完全相同，没有需要新增或修改的内容。</div>';
    return html;
  }

  async function handleFile(file){
    setMsg('uploadMsg','正在解析 '+file.name+' …',true);
    try{
      var buf=await file.arrayBuffer();
      var rows=P.parseWorkbook(buf);
      var sheetInfo=rows.__sheets||null;
      var existing=collectExistingRows(state.currentProject.id);
      var cmp=window.Merge.compare(rows, existing);
      state.pendingUpload={ cmp:cmp, fileName:file.name, sheetInfo:sheetInfo };
      $('uploadPreview').classList.remove('hidden');
      $('uploadPreview').innerHTML=renderComparePreview(cmp,file.name,sheetInfo);
      setMsg('uploadMsg','比对完成，请选择处理方式。',true);
      $('confirmUpload').disabled=cmp.addedCount===0;
      $('confirmUpload').textContent='仅导入新增（'+cmp.addedCount+' 条）';
      $('loadToFillBtn').disabled=(cmp.addedCount+cmp.conflictCount)===0;
    }catch(err){ setMsg('uploadMsg','解析失败：'+err.message); $('confirmUpload').disabled=true; $('loadToFillBtn').disabled=true; }
  }

  // 方式一：只把真正新增的行作为新一期保存，跳过重复和不一致
  $('confirmUpload').onclick=async function(){
    var p=state.pendingUpload; if(!p) return;
    var period=$('uploadPeriod').value.trim();
    var reporter=$('uploadReporter').value.trim();
    if(!period){setMsg('uploadMsg','请填写期次');return;}
    var added=p.cmp.rows.filter(function(r){return r.__merge==='added';});
    if(!added.length){setMsg('uploadMsg','没有可导入的新增数据');return;}
    var btn=this;
    btn.disabled=true;
    setMsg('uploadMsg',(S.getStatus().mode==='cloud'?'正在保存到云端…':'正在保存…'),true);
    try{
      await saveUploadedRows(added, period, reporter, p.fileName+'（增量新增）');
      toast('已导入 '+added.length+' 条新增数据，跳过 '+p.cmp.sameCount+' 条重复'+(p.cmp.conflictCount?'、'+p.cmp.conflictCount+' 条不一致':''));
      closeUpload();
    }catch(err){
      btn.disabled=false;
      setMsg('uploadMsg','保存失败：'+((err&&err.message)||err));
    }
  };

  // 方式二：把新增 + 不一致的行载入在线填报表，冲突逐格标红，用户改完再保存
  $('loadToFillBtn').onclick=function(){
    var p=state.pendingUpload; if(!p) return;
    var cmp=p.cmp;
    if(!cmp.rows.length){setMsg('uploadMsg','没有需要确认的数据');return;}
    var period=$('uploadPeriod').value.trim();
    var reporter=$('uploadReporter').value.trim();
    var rows=cmp.rows.slice();
    closeUpload();
    gotoFill(state.currentProject);
    state.fillRows=rows;
    window.Fill.renderTable($('fillTableWrap'), state.fillRows);
    $('fillPeriod').value=period;
    $('fillReporter').value=reporter;
    updateFillTip();
    setMsg('fillMsg','已载入 '+rows.length+' 条（新增 '+cmp.addedCount+' + 不一致 '+cmp.conflictCount+'）。红格为与已有数据不一致处，请逐格确认或修改后点「保存并归纳」。',true);
    $('fillTableWrap').scrollIntoView({behavior:'smooth',block:'start'});
  };

  $('fillBtn').onclick=function(){ gotoFill(state.currentProject); };
  $('fillBack').onclick=function(e){ e.preventDefault(); openProject(state.fillProjectId||state.currentProject.id); };

  function gotoFill(project){
    if(!project) return;
    state.fillProjectId=project.id;
    qa('.page').forEach(function(p){p.classList.add('hidden');});
    $('fillPage').classList.remove('hidden');
    $('fillCrumbName').textContent=project.name;
    $('fillProjectName').textContent=project.name;
    $('fillMsg').textContent='';
    state.fillEditId=null;
    state.fillRows=[window.Fill.emptyRow()];
    window.Fill.renderTable($('fillTableWrap'), state.fillRows);
    updateFillTip();
    loadFillSources(project.id);
  }

  function loadFillSources(pid){
    var finals=S.reports(pid,'final');
    var drafts=S.reports(pid,'draft');
    var sel=$('fillLoadSelect');
    sel.innerHTML='<option value="">— 新建空白表 —</option>'+
      finals.map(function(x){return '<option value="'+x.id+'">'+esc(x.period||('第'+x.id+'期'))+'（'+(x.report_date?window.Charts.shortDate(x.report_date):'—')+'）</option>';}).join('')+
      (drafts[0]?'<option value="draft:1">📝 上次的草稿（'+esc(drafts[0].period||'未命名')+'）</option>':'');
    state.fillDrafts=drafts;
    state.fillFinals=finals;
  }

  function updateFillTip(){
    var domRows=$('fillTableWrap').querySelectorAll('tbody tr.fill-row').length;
    var n=domRows || state.fillRows.length;
    $('fillTip').textContent='共 '+n+' 个循环 · 派生列自动计算'+(state.fillEditId?' · 正在编辑已存数据':'')+(domRows?' · 可从 Excel 复制整行直接粘贴':'');
  }

  $('fillAddRow').onclick=function(){
    state.fillRows=window.Fill.appendRow($('fillTableWrap'), state.fillRows);
    updateFillTip();
  };
  $('fillTableWrap').addEventListener('click',function(e){
    var btn=e.target.closest('.row-del');
    if(!btn) return;
    var ri=+btn.getAttribute('data-row');
    state.fillRows=window.Fill.getRows($('fillTableWrap'));
    state.fillRows=window.Fill.removeRow($('fillTableWrap'), state.fillRows, ri);
    updateFillTip();
  });
  // 从 Excel 粘贴多格时可能自动新增行 / 数量不符提示
  $('fillTableWrap').addEventListener('fillchange',function(){ updateFillTip(); });
  if (window.Fill) window.Fill.onNotify=function(msg){ toast(msg); setMsg('fillMsg', msg, false); };

  $('fillLoadBtn').onclick=function(){
    var v=$('fillLoadSelect').value;
    if(!v){ setMsg('fillMsg','请选择要载入的数据'); return; }
    var target = v.indexOf('draft:')===0 ? (state.fillDrafts||[])[0] : (state.fillFinals||[]).find(function(x){return x.id===+v;});
    if(!target){ setMsg('fillMsg','未找到该数据'); return; }
    state.fillRows=(target.raw_rows&&target.raw_rows.length)?target.raw_rows.map(function(r){return Object.assign(window.Fill.emptyRow(), r);}):[window.Fill.emptyRow()];
    state.fillEditId=target.id;
    $('fillPeriod').value=target.period||'';
    $('fillReporter').value=target.reporter||'';
    window.Fill.renderTable($('fillTableWrap'), state.fillRows);
    updateFillTip();
    setMsg('fillMsg','已载入 '+target.period+' 共 '+state.fillRows.length+' 条，可继续修改后保存。',true);
  };

  $('fillImportBtn').onclick=function(){ $('fillFileInput').click(); };
  $('fillFileInput').onchange=async function(){
    var f=this.files[0]; if(!f) return;
    setMsg('fillMsg','正在解析 '+f.name+' …',true);
    var buf=await f.arrayBuffer();
    var res=window.Fill.importExcel(buf);
    if(res.error){ setMsg('fillMsg','导入失败：'+res.error); return; }
    var existing=collectExistingRows(state.fillProjectId);
    var cmp=window.Merge.compare(res.rows, existing);
    state.fillRows=cmp.rows.length?cmp.rows:[window.Fill.emptyRow()];
    state.fillEditId=null;
    if(!$('fillPeriod').value) $('fillPeriod').value=f.name.replace(/\.xlsx?$/i,'');
    window.Fill.renderTable($('fillTableWrap'), state.fillRows);
    updateFillTip();
    var sInfo=res.rows&&res.rows.__sheets;
    var sTxt=(sInfo&&sInfo.sheets&&sInfo.sheets.length>1)?('共读取 '+sInfo.sheets.length+' 个 Sheet（'+sInfo.sheets.map(function(s){return s.name+' '+s.count+' 条';}).join('、')+'）；'):'';
    setMsg('fillMsg',sTxt+'已填入 '+cmp.rows.length+' 条（重复 '+cmp.sameCount+' 条已跳过'+(cmp.conflictCount?('，不一致 '+cmp.conflictCount+' 条已标红'):'')+'）。红格为改动处，请确认后保存。',true);
    $('fillFileInput').value='';
  };

  function collectFill(){
    return window.Fill.getRows($('fillTableWrap')).filter(function(r){ return r.tunnel && String(r.tunnel).trim(); })
      .map(function(r){
        // 保存时去掉增量比对用的内部标记，确认后的数据成为新的比对基准
        var c=Object.assign({},r);
        delete c.__merge; delete c.__diff; delete c.__matchPeriod; delete c.__ownerPeriod;
        return c;
      });
  }
  function countUnconfirmed(){
    return (window.Fill.getRows($('fillTableWrap'))||[]).filter(function(r){return r.__merge==='conflict'&&(r.__diff||[]).length;}).length;
  }
  function buildStats(rows){
    var stats=P.consolidate(rows);
    return { stats:stats, summary:P.buildSummaryText(stats, rows), total:stats.total };
  }

  $('fillSaveDraft').onclick=async function(){
    var rows=collectFill();
    if(!rows.length){ setMsg('fillMsg','请至少填写一行（隧道名称为必填）'); return; }
    var b=buildStats(rows);
    var period=$('fillPeriod').value.trim()||'草稿（未命名期次）';
    var btn=this; btn.disabled=true;
    setMsg('fillMsg',(S.getStatus().mode==='cloud'?'正在保存到云端…':'正在保存…'),true);
    try{
      var saved=await S.save({
        id:state.fillEditId||undefined,
        project_id:state.fillProjectId, period:period,
        report_date:periodToDate(period), reporter:$('fillReporter').value.trim(),
        source_file:'在线填报', raw_rows:rows, stats:b.stats, summary_text:b.summary,
        total_rows:b.total.rows, avg_over:b.total.avgOver, avg_coef:b.total.avgCoef,
        status:'draft', created_at:new Date().toISOString()
      });
      state.fillEditId=saved.id;
      setMsg('fillMsg','草稿已保存，下次可载入继续填写。',true);
      toast('草稿已保存');
      loadFillSources(state.fillProjectId);
    }catch(err){
      setMsg('fillMsg','保存失败：'+((err&&err.message)||err));
    }finally{ btn.disabled=false; }
  };

  $('fillSubmit').onclick=async function(){
    var rows=collectFill();
    if(!rows.length){ setMsg('fillMsg','请至少填写一行（隧道名称为必填）'); return; }
    var period=$('fillPeriod').value.trim();
    if(!period){ setMsg('fillMsg','请填写期次'); return; }
    var b=buildStats(rows);
    var btn=this; btn.disabled=true;
    setMsg('fillMsg',(S.getStatus().mode==='cloud'?'正在保存到云端…':'正在保存…'),true);
    try{
      await S.save({
        id:state.fillEditId||undefined,
        project_id:state.fillProjectId, period:period, report_date:periodToDate(period),
        reporter:$('fillReporter').value.trim(), source_file:'在线填报',
        raw_rows:rows, stats:b.stats, summary_text:b.summary,
        total_rows:b.total.rows, avg_over:b.total.avgOver, avg_coef:b.total.avgCoef,
        status:'final', created_at:new Date().toISOString()
      });
      var left=countUnconfirmed();
      toast(left?('保存成功，但仍有 '+left+' 条冲突未逐格确认，请复核'):'保存成功，已自动归纳为汇总口径');
      state.fillEditId=null;
      loadRecent();
      openProject(state.fillProjectId);
    }catch(err){
      setMsg('fillMsg','保存失败：'+((err&&err.message)||err));
    }finally{ btn.disabled=false; }
  };

  // ===== 主页「下载数据」：项目 → 日期 → 隧道 逐级选择，导出汇总表格式 Excel =====
  var treeDl={ projectId:null, date:'all', tunnel:'all', days:[] };

  function treeProject(){ return state.projects.find(function(p){return p.id===treeDl.projectId;})||null; }
  function selectedTreeDays(){
    if(treeDl.date==='all') return treeDl.days;
    return treeDl.days.filter(function(d){ return d.date===treeDl.date; });
  }
  function treeTunnelOf(r){ return String((r&&r.tunnel)||'').trim(); }
  function treeMatchTunnel(r){ return treeDl.tunnel==='all' || treeTunnelOf(r)===treeDl.tunnel; }
  function treeRows(days){
    var rows=[];
    (days||selectedTreeDays()).forEach(function(d){
      (d.raw_rows||[]).forEach(function(r){ if(treeMatchTunnel(r)) rows.push(r); });
    });
    return rows;
  }

  function renderTreeProjects(){
    $('tdProjects').innerHTML=state.projects.map(function(p){
      var days=buildDayViewsFrom(S.reports(p.id,'final'));
      var n=days.reduce(function(a,d){return a+d.total_rows;},0);
      return '<button type="button" class="tree-opt'+(treeDl.projectId===p.id?' active':'')+'" data-pid="'+p.id+'">'+
        esc(p.name)+'<small>'+(days.length?(days.length+' 天 / '+n+' 条'):'暂无数据')+'</small></button>';
    }).join('');
  }

  function renderTreeDates(){
    var box=$('tdDates'), splitLine=$('tdSplitLine');
    if(!treeDl.projectId){
      box.innerHTML='<span class="tree-empty">请先选择项目</span>';
      splitLine.classList.add('hidden');
      return;
    }
    var days=treeDl.days;
    if(!days.length){
      box.innerHTML='<span class="tree-empty">该项目暂无已保存的数据</span>';
      splitLine.classList.add('hidden');
      return;
    }
    var total=days.reduce(function(a,d){return a+d.total_rows;},0);
    var html='<button type="button" class="tree-opt'+(treeDl.date==='all'?' active':'')+'" data-date="all">全部日期<small>'+days.length+' 天 / '+total+' 条</small></button>';
    days.slice().reverse().forEach(function(d){
      html+='<button type="button" class="tree-opt'+(treeDl.date===d.date?' active':'')+'" data-date="'+d.date+'">'+fmtDay(d.date)+'<small>'+d.total_rows+' 条</small></button>';
    });
    box.innerHTML=html;
    splitLine.classList.toggle('hidden', !(treeDl.date==='all' && days.length>1));
  }

  function renderTreeTunnels(){
    var box=$('tdTunnels');
    if(!treeDl.projectId){ box.innerHTML='<span class="tree-empty">请先选择项目</span>'; return; }
    var days=selectedTreeDays();
    if(!days.length){ box.innerHTML='<span class="tree-empty">请先选择日期</span>'; return; }
    var counts={};
    days.forEach(function(d){
      (d.raw_rows||[]).forEach(function(r){
        var t=treeTunnelOf(r); if(!t) return;
        counts[t]=(counts[t]||0)+1;
      });
    });
    var names=Object.keys(counts).sort(function(a,b){ return a.localeCompare(b,'zh'); });
    if(treeDl.tunnel!=='all' && !counts[treeDl.tunnel]) treeDl.tunnel='all';
    var total=days.reduce(function(a,d){return a+d.total_rows;},0);
    var html='<button type="button" class="tree-opt'+(treeDl.tunnel==='all'?' active':'')+'" data-tunnel="all">全部隧道<small>'+total+' 条</small></button>';
    names.forEach(function(t){
      html+='<button type="button" class="tree-opt'+(treeDl.tunnel===t?' active':'')+'" data-tunnel="'+esc(t)+'">'+esc(t)+'<small>'+counts[t]+' 条</small></button>';
    });
    box.innerHTML=html;
  }

  function updateTreeSummary(){
    var el=$('tdSummary'), btn=$('confirmTreeDl');
    var p=treeProject();
    $('tdDateStep').classList.toggle('is-disabled', !p);
    $('tdTunnelStep').classList.toggle('is-disabled', !p || !treeDl.days.length);
    if(!p){ el.textContent='请选择要下载的项目'; btn.disabled=true; return; }
    var days=selectedTreeDays();
    if(!days.length){ el.textContent='该项目暂无数据，无法下载'; btn.disabled=true; return; }
    var rows=treeRows(days);
    if(!rows.length){ el.textContent='所选范围没有可导出的数据'; btn.disabled=true; return; }
    var dateTxt=treeDl.date==='all'
      ? ('全部日期（'+fmtDay(days[0].date)+' 至 '+fmtDay(days[days.length-1].date)+'，'+days.length+' 天）')
      : fmtDay(treeDl.date);
    var tunnelTxt=treeDl.tunnel==='all'?'全部隧道':('隧道：'+treeDl.tunnel);
    var modeTxt='';
    if(treeDl.date==='all' && days.length>1){
      modeTxt=$('tdSplitDays').checked?('　·　按天分 '+days.length+' 个 Sheet'):'　·　合并为 1 张汇总表';
    }
    el.innerHTML='将导出：<b>'+esc(p.name)+'</b>　·　'+esc(dateTxt)+'　·　'+esc(tunnelTxt)+'　·　<b>'+rows.length+'</b> 条循环'+esc(modeTxt);
    btn.disabled=false;
  }

  function openTreeDl(){
    treeDl={ projectId:null, date:'all', tunnel:'all', days:[] };
    setMsg('tdMsg','');
    $('tdSplitDays').checked=true;
    $('tdDates').innerHTML='<span class="tree-empty">请先选择项目</span>';
    $('tdTunnels').innerHTML='<span class="tree-empty">请先选择项目</span>';
    $('tdSplitLine').classList.add('hidden');
    $('tdDateStep').classList.add('is-disabled');
    $('tdTunnelStep').classList.add('is-disabled');
    $('tdSummary').textContent='请选择要下载的范围';
    $('confirmTreeDl').disabled=true;
    renderTreeProjects();
    $('treeDlModal').classList.remove('hidden');
  }
  function closeTreeDl(){ $('treeDlModal').classList.add('hidden'); }
  function selectTreeProject(pid){
    treeDl.projectId=+pid; treeDl.date='all'; treeDl.tunnel='all';
    treeDl.days=buildDayViewsFrom(S.reports(treeDl.projectId,'final'));
    setMsg('tdMsg','');
    renderTreeProjects(); renderTreeDates(); renderTreeTunnels(); updateTreeSummary();
  }

  $('mainDownloadBtn').onclick=openTreeDl;
  $('closeTreeDl').onclick=closeTreeDl;
  $('cancelTreeDl').onclick=closeTreeDl;
  $('treeDlModal').querySelector('.modal-mask').onclick=closeTreeDl;
  $('tdProjects').onclick=function(ev){
    var btn=ev.target.closest ? ev.target.closest('.tree-opt') : null;
    if(btn && btn.dataset.pid) selectTreeProject(btn.dataset.pid);
  };
  $('tdDates').onclick=function(ev){
    if(!treeDl.projectId) return;
    var btn=ev.target.closest ? ev.target.closest('.tree-opt') : null;
    if(!btn || !btn.dataset.date) return;
    treeDl.date=btn.dataset.date;
    renderTreeDates(); renderTreeTunnels(); updateTreeSummary();
  };
  $('tdTunnels').onclick=function(ev){
    if(!treeDl.projectId) return;
    var btn=ev.target.closest ? ev.target.closest('.tree-opt') : null;
    if(!btn || !btn.dataset.tunnel) return;
    treeDl.tunnel=btn.dataset.tunnel;
    renderTreeTunnels(); updateTreeSummary();
  };
  $('tdSplitDays').onchange=updateTreeSummary;

  $('confirmTreeDl').onclick=function(){
    var p=treeProject(); if(!p) return;
    var days=selectedTreeDays();
    var rows=treeRows(days);
    if(!rows.length){ setMsg('tdMsg','所选范围没有可导出的数据'); return; }
    var tunnel=treeDl.tunnel;
    var tunnelSuffix=(tunnel==='all')?'':('（'+tunnel+'）');
    var reporters=[];
    days.forEach(function(d){ if(d.reporter && d.reporter!=='—' && reporters.indexOf(d.reporter)<0) reporters.push(d.reporter); });
    var name;
    try{
      if(treeDl.date==='all' && days.length>1 && $('tdSplitDays').checked){
        var outDays=[];
        days.forEach(function(d){
          var rr=(d.raw_rows||[]).filter(treeMatchTunnel);
          if(!rr.length) return;
          var st=P.consolidate(rr);
          outDays.push({
            date:d.date, period:fmtDay(d.date), scope:(tunnel==='all'?'':tunnel), reporter:d.reporter||'',
            raw_rows:rr, stats:st, summary_text:P.buildSummaryText(st, rr)
          });
        });
        name=window.Exporter.downloadDaySheets(outDays, p.name, { suffix: tunnel==='all'?'':tunnel });
      }else{
        var stats=P.consolidate(rows);
        var dateLabel=(treeDl.date==='all')
          ? (days.length===1?fmtDay(days[0].date):'全部日期')
          : fmtDay(treeDl.date);
        name=window.Exporter.downloadExcel(rows, stats, {
          project:p.name, reporter:reporters.join('、'), period:dateLabel+tunnelSuffix,
          summary:P.buildSummaryText(stats, rows)
        });
      }
      toast('已下载：'+name);
      closeTreeDl();
    }catch(err){
      setMsg('tdMsg','导出失败：'+((err&&err.message)||err));
    }
  };

  $('periodSelect').onchange=function(){ showView(this.value); };
  window.addEventListener('error',function(e){
    if(e && e.message) toast('运行错误：'+e.message);
  });

  init();
})();

/* ============================================================
 * store.js — 数据存储层
 * 两种模式，由 supabase-config.js 自动决定：
 * 1) 未配置 Supabase：纯本机 localStorage（和原来完全一样，免登录）
 * 2) 已配置 Supabase：数据存云端表 tunnel_reports（多人共用一份），
 *    需先用邮箱+密码登录（Supabase Auth），登录后写入/刷新走云端，
 *    本机 localStorage 仅作缓存，页面读取仍走内存
 * ============================================================ */
(function (global) {
  'use strict';

  var KEY = 'tunnel_control_data_v1';
  var AUTH_KEY = 'tunnel_control_auth_v1';
  var SEED_VERSION = 2; // 示例数据版本：升级时同步示例摘要/内容
  var PROJECTS = [
    {id:1, name:'黄百项目', code:'HUANGBAI', description:'黄百铁路隧道爆破施工及超挖超耗管控', icon:'⛰'},
    {id:2, name:'宜涪项目', code:'YIFU', description:'宜涪铁路隧道爆破施工及超挖超耗管控', icon:'🌊'},
    {id:3, name:'滇中引水项目', code:'DIANZHONG', description:'滇中引水工程隧道爆破施工及超挖超耗管控', icon:'💧'},
    {id:4, name:'沿江高速项目', code:'YANJIANG', description:'沿江高速隧道爆破施工及超挖超耗管控', icon:'🚧'}
  ];

  // ===== 账号规则 =====
  // 网页上「用户名」会映射成一个内部邮箱交给 Supabase Auth（它只认邮箱格式）：
  //   ASCII 用户名：张三/zhangsan → zhangsan@tunnel-control.com
  //   中文等非 ASCII 用户名 → u-<UTF-8 base64url>@tunnel-control.com（Supabase 会把邮箱统一转小写）
  var USER_EMAIL_DOMAIN = 'tunnel-control.com';
  var ADMIN_USERNAME = '雷楷烨';
  var ADMIN_EMAIL = 'u-6zu35qw354oo@tunnel-control.com'; // 雷楷烨 对应的登录邮箱（固定）
  var DELETE_WINDOW_MS = 24 * 60 * 60 * 1000; // 普通用户只能删除自己上传后 24 小时内的数据

  // ===== Supabase 配置 =====
  var CFG = global.SUPABASE_CONFIG || {};
  var cloudUrl = String(CFG.url || '').trim().replace(/\/+$/, '');
  var cloudKey = String(CFG.anonKey || '').trim();
  var table = String(CFG.table || 'tunnel_reports').trim();
  var cloudOn = !!(cloudUrl && cloudKey);
  if (cloudOn) cloudUrl = cloudUrl.replace(/\/rest\/v1\/?$/, ''); // 容错：地址末尾误贴了 /rest/v1

  var db = null;
  var session = null; // { access_token, refresh_token, expires_at, user }
  var onAuthLost = null; // 登录失效时的回调（由 app.js 设置，用于弹出登录页）
  var status = {
    mode: cloudOn ? 'cloud' : 'local',
    state: cloudOn ? 'loading' : 'ready', // loading/ready/error/auth
    error: '',
    lastSync: ''
  };
  var initPromise = null;

  function utf8Bytes(str){
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xC0 | (c >> 6), 0x80 | (c & 63)); }
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        var c2 = str.charCodeAt(i + 1);
        var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
        i++;
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else {
        out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
    }
    return out;
  }
  function b64url(str){
    var bytes = utf8Bytes(str);
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
      out += chars[b0 >> 2];
      if (b1 === undefined) { out += chars[(b0 & 3) << 4]; break; }
      out += chars[((b0 & 3) << 4) | (b1 >> 4)];
      if (b2 === undefined) { out += chars[(b1 & 15) << 2]; break; }
      out += chars[((b1 & 15) << 2) | (b2 >> 6)];
      out += chars[b2 & 63];
    }
    return out;
  }
  function isEmailLike(s){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '')); }
  // 用户名（或直接填写的邮箱）→ Supabase 登录邮箱
  function usernameToEmail(name){
    name = String(name || '').trim();
    if (!name) return '';
    if (isEmailLike(name)) return name.toLowerCase();
    if (/^[A-Za-z0-9_.-]+$/.test(name)) return name.toLowerCase() + '@' + USER_EMAIL_DOMAIN;
    return 'u-' + b64url(name).toLowerCase() + '@' + USER_EMAIL_DOMAIN;
  }

  function blank(){
    return { reports: [], seeded: false, nextId: 1 };
  }

  function load(){
    if (db) return db;
    try {
      var raw = global.localStorage ? global.localStorage.getItem(KEY) : null;
      db = raw ? JSON.parse(raw) : blank();
      if (!db.reports) db.reports = [];
      if (!db.nextId) db.nextId = 1;
    } catch(e){ db = blank(); }
    return db;
  }

  function persist(){
    try {
      if (global.localStorage) global.localStorage.setItem(KEY, JSON.stringify(db));
      return true;
    } catch(e){ return false; }
  }

  // ===== 登录会话（勾选「记住我」存 localStorage 长期保留；未勾选只存 sessionStorage，关闭浏览器即失效） =====
  var REMEMBER_KEY = 'tunnel_control_remember_v1';
  function storageGet(area, key){
    try { return (global[area] ? global[area].getItem(key) : null); } catch(e){ return null; }
  }
  function storageSet(area, key, val){
    try {
      if (!global[area]) return;
      if (val === null) global[area].removeItem(key);
      else global[area].setItem(key, val);
    } catch(e){}
  }
  function loadSession(){
    try {
      var raw = storageGet('sessionStorage', AUTH_KEY) || storageGet('localStorage', AUTH_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || !s.access_token || !s.refresh_token) return null;
      s.remember = s.remember !== false;
      return s;
    } catch(e){ return null; }
  }
  function saveSession(s){
    if (s && s.remember === undefined) s.remember = (session ? session.remember !== false : true);
    session = s || null;
    storageSet('sessionStorage', AUTH_KEY, null);
    storageSet('localStorage', AUTH_KEY, null);
    if (s) {
      if (s.remember) storageSet('localStorage', AUTH_KEY, JSON.stringify(s));
      else storageSet('sessionStorage', AUTH_KEY, JSON.stringify(s));
      storageSet('localStorage', REMEMBER_KEY, s.remember ? '1' : '0');
    }
  }
  function getRememberPref(){
    return storageGet('localStorage', REMEMBER_KEY) !== '0';
  }
  function withRemember(s, remember){
    s.remember = remember !== false;
    return s;
  }
  function toSession(data){
    if (!data || !data.access_token) throw new Error('登录返回数据异常');
    var exp = data.expires_at || (Math.floor(Date.now()/1000) + (+data.expires_in || 3600));
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: exp,
      user: data.user || null
    };
  }
  function authLost(){
    saveSession(null);
    db = blank();
    persist();
    if (cloudOn) { status.state = 'auth'; status.error = ''; }
    if (typeof onAuthLost === 'function') { try { onAuthLost(); } catch(_){} }
  }

  // ===== Supabase Auth 调用 =====
  async function authRequest(path, body){
    var res;
    try {
      res = await fetch(cloudUrl + '/auth/v1' + path, {
        method: 'POST',
        headers: { 'apikey': cloudKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
    } catch(e){ throw new Error('无法连接云端（请检查网络，以及 Supabase 地址/密钥是否正确）'); }
    var data = null;
    try { data = await res.json(); } catch(_){}
    if (!res.ok) {
      var msg = (data && (data.error_description || data.msg || data.message || data.error)) || ('HTTP ' + res.status);
      var code = (data && (data.error_code || data.error)) || '';
      if (code === 'invalid_credentials' || /invalid login credentials/i.test(String(msg))) msg = '用户名或密码错误';
      else if (/email not confirmed/i.test(String(msg))) msg = '该账号尚未完成确认，请联系管理员在 Supabase 后台确认，或关闭「Confirm email」后重试';
      else if (code === 'user_already_exists' || /already registered|already exists/i.test(String(msg))) msg = '该用户名已被注册，请直接登录或换一个用户名';
      else if (code === 'weak_password' || /at least 6 characters/i.test(String(msg))) msg = '密码至少 6 位';
      else if (code === 'over_email_send_rate_limit' || /rate limit/i.test(String(msg))) msg = '操作过于频繁，请稍后再试';
      else if (code === 'email_address_invalid' || /invalid.*email/i.test(String(msg))) msg = '用户名格式不被支持，请换一个用户名';
      throw new Error(msg);
    }
    return data;
  }
  async function refreshToken(){
    if (!session || !session.refresh_token) throw new Error('登录已失效，请重新登录');
    var data = await authRequest('/token?grant_type=refresh_token', { refresh_token: session.refresh_token });
    saveSession(toSession(data));
    return session;
  }
  async function tryRefresh(){
    try { await refreshToken(); return true; }
    catch(e){
      if (e && /无法连接云端/.test(e.message || '')) throw e;
      return false;
    }
  }
  async function ensureFresh(){
    if (!session) return;
    var now = Math.floor(Date.now()/1000);
    if (session.expires_at && session.expires_at - 60 <= now) {
      var ok = await tryRefresh();
      if (!ok) { authLost(); throw new Error('登录已过期，请重新登录'); }
    }
  }

  // ===== Supabase REST 调用（不依赖第三方 SDK） =====
  function apiHeaders(extra){
    var token = (session && session.access_token) || cloudKey;
    var h = { 'apikey': cloudKey, 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };
    if (extra) Object.keys(extra).forEach(function(k){ h[k] = extra[k]; });
    return h;
  }
  function apiUrl(qs){
    return cloudUrl + '/rest/v1/' + encodeURIComponent(table) + qs;
  }
  async function request(url, opts, retried){
    opts = opts || {};
    await ensureFresh();
    var res;
    try {
      res = await fetch(url, {
        method: opts.method || 'GET',
        headers: apiHeaders(opts.headers),
        body: opts.body,
        cache: opts.cache
      });
    } catch(e){ throw new Error('无法连接云端（请检查网络，以及 Supabase 地址/密钥是否正确）'); }
    if (res.status === 401 && session && !retried) {
      var ok = await tryRefresh();
      if (ok) return await request(url, opts, true);
      authLost();
      throw new Error('登录已过期，请重新登录');
    }
    if (res.status === 401) {
      if (cloudOn && !session) throw new Error('请先登录');
      if (cloudOn) authLost();
      throw new Error('登录已失效，请重新登录');
    }
    if (!res.ok) {
      var t = '';
      try { t = await res.text(); } catch(_){}
      var hint = '';
      if (res.status === 403) hint = '（没有权限：请确认已在 Supabase 执行最新建表脚本，并且当前账号已登录）';
      else if (res.status === 404) hint = '（数据表不存在，请先在 Supabase 执行建表 SQL）';
      throw new Error('云端返回错误 ' + res.status + hint + (t ? ('：' + String(t).slice(0, 160)) : ''));
    }
    return res;
  }

  async function apiFetchAll(){
    var out = [], page = 1000, offset = 0;
    for (var guard = 0; guard < 50; guard++) {
      var res = await request(apiUrl('?select=id,data,updated_by,updated_by_name,updated_at,created_at&order=id.asc&limit=' + page + '&offset=' + offset),
        { headers: {}, cache: 'no-store' });
      var arr = await res.json();
      if (!Array.isArray(arr) || !arr.length) break;
      arr.forEach(function(row){
        var d = row && row.data;
        if (!d || typeof d !== 'object') return;
        if (d.id == null) d.id = row.id;
        // 把数据库列上的归属信息挂到内存对象上（不依赖用户本地时钟）
        d.__uploaded_by = String(row.updated_by || d.updated_by || '').toLowerCase();
        d.__uploaded_by_name = row.updated_by_name || d.updated_by_name || '';
        d.__created_at = row.created_at || d.created_at || '';
        d.__updated_at = row.updated_at || d.updated_at || '';
        out.push(d);
      });
      if (arr.length < page) break;
      offset += arr.length;
    }
    return out;
  }

  async function apiUpsert(reports){
    if (!reports || !reports.length) return;
    var rows = reports.map(function(r){
      return {
        id: r.id,
        project_id: +r.project_id || 0,
        status: r.status || 'final',
        period: r.period || null,
        report_date: r.report_date || null,
        updated_by: r.updated_by || (session && session.user && session.user.email) || null,
        updated_by_name: r.updated_by_name || (session && session.user && session.user.user_metadata && session.user.user_metadata.username) || null,
        data: r,
        updated_at: new Date().toISOString()
        // 注意：不写 created_at 列，新增时由数据库默认 now()，更新时保留原上传时间
      };
    });
    for (var i = 0; i < rows.length; i += 200) {
      await request(apiUrl('?on_conflict=id'), {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows.slice(i, i + 200))
      });
    }
  }

  async function apiDelete(id){
    var res = await request(apiUrl('?id=eq.' + encodeURIComponent(id)), {
      method: 'DELETE',
      headers: { 'Prefer': 'return=representation' }
    });
    var arr = null;
    try { arr = await res.json(); } catch(_){}
    // 被 RLS 拦截时 PostgREST 返回空数组（不会报错），这里明确提示
    if (Array.isArray(arr) && arr.length === 0) {
      throw new Error('没有权限删除该数据（仅上传者可在上传后 24 小时内删除自己的数据，管理员可删除全部）');
    }
  }

  function maxIdOf(reports){
    var m = 0;
    (reports || []).forEach(function(r){ if (+r.id > m) m = +r.id; });
    return m;
  }

  // 生成全局唯一的数字 id（时间戳微秒级 + 随机，小于 2^53，兼容按数字比较的旧代码）
  function newUniqueId(existing){
    var max = maxIdOf(existing);
    var id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    if (id <= max) id = max + 1;
    return id;
  }

  // 云端为空时：把本机已有数据（含示例数据）迁移上去，并换发不冲突的新 id
  async function ensureCloudInitialized(cloudRows){
    if (cloudRows.length) {
      db = { reports: cloudRows, seeded: true, seedVersion: SEED_VERSION, nextId: maxIdOf(cloudRows) + 1 };
      persist();
      return;
    }
    // 云端尚无数据：确保本机示例数据存在，再把本机全部数据上传
    seedIfNeeded();
    var d = load();
    var local = (d.reports || []).slice();
    if (local.length) {
      var max = 0, base = Date.now() * 1000;
      var remapped = local.map(function(r){
        var id = base + Math.floor(Math.random() * 900000);
        if (id <= max) id = max + 1;
        max = id;
        return Object.assign({}, r, { id: id });
      });
      await apiUpsert(remapped);
      db = { reports: remapped, seeded: true, seedVersion: SEED_VERSION, nextId: max + 1 };
    } else {
      db = { reports: [], seeded: true, seedVersion: SEED_VERSION, nextId: 1 };
    }
    persist();
  }

  // ===== 首次使用：把示例数据写入本机（仅本机模式或云端为空迁移时用） =====
  function seedIfNeeded(){
    var d = load();
    if (!d.seeded) {
      var seeds = (global.SEED_REPORTS||[]).map(function(r){
        return Object.assign({}, r, {
          id: d.nextId++, project_id: 1, status: 'final',
          owner_name: '示例数据', created_at: new Date().toISOString(), __seed:true
        });
      });
      d.reports = d.reports.concat(seeds);
      d.seeded = true;
      d.seedVersion = SEED_VERSION;
      persist();
      return true;
    }
    // 版本升级：仅同步内置的示例期次（不动用户自己录入的数据）
    if ((d.seedVersion||1) < SEED_VERSION) {
      (global.SEED_REPORTS||[]).forEach(function(src){
        var old = d.reports.find(function(r){ return r.__seed && r.period===src.period; });
        if (old) { old.summary_text = src.summary_text; old.stats = src.stats; }
      });
      d.seedVersion = SEED_VERSION;
      persist();
    }
    return false;
  }

  // 初始化：本地模式立即就绪；云端模式先看是否已有登录会话
  function init(){
    if (initPromise) return initPromise;
    initPromise = (async function(){
      if (!cloudOn) {
        seedIfNeeded();
        status.state = 'ready';
        status.error = '';
        return getStatus();
      }
      session = loadSession();
      if (!session) {
        status.state = 'auth';
        status.error = '';
        return getStatus();
      }
      status.state = 'loading';
      status.error = '';
      try {
        await ensureFresh();
        var cloudRows = await apiFetchAll();
        await ensureCloudInitialized(cloudRows);
        status.state = 'ready';
        status.error = '';
        status.lastSync = new Date().toISOString();
      } catch(err) {
        if (status.state !== 'auth') {
          status.state = 'error';
          status.error = (err && err.message) || String(err);
          // 退回本机缓存，保证页面仍能打开查看
          seedIfNeeded();
        }
      }
      return getStatus();
    })();
    return initPromise;
  }

  // 登录：用户名（或邮箱）+ 密码
  async function signIn(nameOrEmail, password, remember){
    if (!cloudOn) throw new Error('当前为本机存储模式，无需登录');
    nameOrEmail = String(nameOrEmail || '').trim();
    password = String(password || '');
    if (!nameOrEmail || !password) throw new Error('请输入用户名和密码');
    var email = usernameToEmail(nameOrEmail);
    status.state = 'loading';
    status.error = '';
    try {
      var data = await authRequest('/token?grant_type=password', { email: email, password: password });
      saveSession(withRemember(toSession(data), remember));
    } catch(err) {
      status.state = 'auth';
      status.error = (err && err.message) || String(err);
      throw err;
    }
    try {
      var cloudRows = await apiFetchAll();
      await ensureCloudInitialized(cloudRows);
      status.state = 'ready';
      status.error = '';
      status.lastSync = new Date().toISOString();
      return getStatus();
    } catch(err) {
      status.state = 'error';
      status.error = (err && err.message) || String(err);
      throw err;
    }
  }

  // 注册：用户名 + 密码（Supabase 要求密码至少 6 位）
  // 成功且后台关闭了邮箱确认时自动登录；返回 { state:'ready' } 或 { state:'confirm' }
  async function signUp(username, password, remember){
    if (!cloudOn) throw new Error('当前为本机存储模式，无需注册');
    username = String(username || '').trim();
    password = String(password || '');
    if (!username) throw new Error('请输入用户名');
    if (isEmailLike(username)) throw new Error('请填写用户名（如：张三），不要填写邮箱');
    if (username.length > 20) throw new Error('用户名最多 20 个字');
    if (password.length < 6) throw new Error('密码至少 6 位');
    var email = usernameToEmail(username);
    status.state = 'loading';
    status.error = '';
    var data;
    try {
      data = await authRequest('/signup', { email: email, password: password, data: { username: username } });
    } catch(err) {
      status.state = 'auth';
      status.error = (err && err.message) || String(err);
      throw err;
    }
    if (data && data.access_token) {
      saveSession(withRemember(toSession(data), remember));
      try {
        var cloudRows = await apiFetchAll();
        await ensureCloudInitialized(cloudRows);
        status.state = 'ready';
        status.error = '';
        status.lastSync = new Date().toISOString();
        return { state: 'ready' };
      } catch(err) {
        status.state = 'error';
        status.error = (err && err.message) || String(err);
        throw err;
      }
    }
    // 后台若仍开启「Confirm email」，注册后不会自动登录
    status.state = 'auth';
    status.error = '';
    return { state: 'confirm' };
  }

  async function signOut(){
    if (cloudOn && session) {
      try {
        await fetch(cloudUrl + '/auth/v1/logout', {
          method: 'POST',
          headers: { 'apikey': cloudKey, 'Authorization': 'Bearer ' + session.access_token }
        });
      } catch(_){}
    }
    saveSession(null);
    db = blank();
    persist();
    initPromise = null;
    status.state = cloudOn ? 'auth' : 'ready';
    status.error = '';
    status.lastSync = '';
    return getStatus();
  }

  function currentUser(){
    if (!session || !session.user) return null;
    var u = session.user;
    var email = String(u.email || '').toLowerCase();
    var meta = u.user_metadata || {};
    var name = meta.username || meta.name || '';
    if (!name) {
      if (/@tunnel-control\.com$/i.test(email)) {
        var local = email.split('@')[0];
        name = local.replace(/^u-/, '');
      } else {
        name = email.split('@')[0];
      }
    }
    return {
      email: email,
      username: name,
      name: name,
      id: u.id || '',
      isAdmin: email === ADMIN_EMAIL
    };
  }

  // 当前登录人能否删除这条上传记录：
  // 管理员（雷楷烨）可删全部；普通用户只能删自己上传的、且在上传后 24 小时内。
  function canDelete(rep){
    if (!rep) return false;
    if (!cloudOn) return true; // 本机模式不限制
    var u = currentUser();
    if (!u) return false;
    if (u.isAdmin) return true;
    var owner = String(rep.__uploaded_by || rep.updated_by || '').toLowerCase();
    if (!owner || owner !== u.email) return false;
    var created = rep.__created_at || rep.created_at || '';
    var t = created ? Date.parse(created) : 0;
    if (!t || isNaN(t)) return false;
    return (Date.now() - t) <= DELETE_WINDOW_MS;
  }

  // 仅供界面提示：距离不可删除还剩多久（毫秒）
  function deleteRemaining(rep){
    if (!rep) return 0;
    var created = rep && (rep.__created_at || rep.created_at || '');
    var t = created ? Date.parse(created) : 0;
    if (!t || isNaN(t)) return 0;
    return Math.max(0, DELETE_WINDOW_MS - (Date.now() - t));
  }

  // 从云端重新拉取最新数据（点击顶部“云端已连接”或重试时调用）
  async function refresh(){
    if (!cloudOn) return load();
    if (!session) { status.state = 'auth'; throw new Error('请先登录'); }
    status.state = 'loading';
    try {
      await ensureFresh();
      var cloudRows = await apiFetchAll();
      await ensureCloudInitialized(cloudRows);
      status.state = 'ready';
      status.error = '';
      status.lastSync = new Date().toISOString();
      return load();
    } catch(err) {
      if (status.state !== 'auth') {
        status.state = 'error';
        status.error = (err && err.message) || String(err);
      }
      throw err;
    }
  }

  function getStatus(){
    var u = currentUser();
    return {
      mode: status.mode,
      state: status.state,
      error: status.error,
      lastSync: status.lastSync,
      configured: cloudOn,
      authenticated: !cloudOn || !!session,
      user: u ? u.username : '',
      userEmail: u ? u.email : '',
      isAdmin: !!(u && u.isAdmin)
    };
  }

  function projects(){ return PROJECTS; }

  function reports(projectId, statusFilter){
    var d = load();
    return d.reports.filter(function(r){
      return r.project_id === +projectId && (!statusFilter || r.status === statusFilter);
    }).sort(function(a,b){
      var da=a.report_date||'', db2=b.report_date||'';
      if (da!==db2) return db2.localeCompare(da);
      return (b.id||0)-(a.id||0);
    });
  }

  function allReports(statusFilter){
    var d = load();
    return d.reports.filter(function(r){ return !statusFilter || r.status===statusFilter; });
  }

  function get(id){
    return load().reports.find(function(r){ return r.id===+id; }) || null;
  }

  // 新增或更新一条（返回 Promise）；有 id 则更新，否则新增
  async function save(rep){
    var d = load();
    var idx = -1, rec = null;
    if (rep.id != null && rep.id !== '') {
      idx = d.reports.findIndex(function(r){ return r.id === +rep.id; });
      if (idx >= 0) rec = Object.assign({}, d.reports[idx], rep, { id: +rep.id });
    }
    if (!rec) {
      var id = (rep.id != null && rep.id !== '' && isFinite(+rep.id)) ? +rep.id : newUniqueId(d.reports);
      if (d.reports.some(function(r){ return r.id === id; })) id = newUniqueId(d.reports);
      rec = Object.assign({}, rep, { id: id });
      idx = -1;
    }
    if (cloudOn) {
      var u = currentUser();
      var nowIso = new Date().toISOString();
      rec.updated_by = (u && u.email) || '';
      rec.updated_by_name = (u && u.username) || '';
      rec.updated_at = nowIso;
      if (idx < 0) {
        // 新上传：记下上传时间（数据库 created_at 列同时由默认值 now() 生成）
        rec.created_at = nowIso;
      }
      rec.__uploaded_by = rec.updated_by;
      rec.__uploaded_by_name = rec.updated_by_name;
      rec.__created_at = rec.created_at || (d.reports[idx] && (d.reports[idx].__created_at || d.reports[idx].created_at)) || nowIso;
      rec.__updated_at = nowIso;
    }
    if (cloudOn) await apiUpsert([rec]);
    if (idx >= 0) d.reports[idx] = rec; else d.reports.push(rec);
    if (rec.id >= d.nextId) d.nextId = rec.id + 1;
    persist();
    return rec;
  }

  // 删除一条（返回 Promise<boolean>）
  async function remove(id){
    id = +id;
    var d = load();
    var target = d.reports.find(function(r){ return r.id === id; }) || null;
    if (!target) return false;
    if (cloudOn) {
      if (!canDelete(target)) {
        throw new Error('没有权限删除：只有上传者本人可在上传后 24 小时内删除自己的数据（管理员可删除全部）');
      }
      await apiDelete(id);
    }
    d.reports = d.reports.filter(function(r){ return r.id !== id; });
    persist();
    return true;
  }

  function clearAll(){
    db = blank();
    persist();
  }

  // 整库导出：下载 JSON 文件，用于备份或跨设备迁移
  function exportAll(){
    var d = load();
    var payload = { app:'tunnel-control', version:1, exportedAt:new Date().toISOString(), reports:d.reports };
    var blob = new Blob([JSON.stringify(payload)], {type:'application/json'});
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '隧道爆破管控数据_' + new Date().toISOString().slice(0,10) + '.json';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
    return payload.reports.length;
  }

  // 整库导入：合并进现有数据（按 id 去重，冲突时以导入为准）；云端模式下同时写入云端
  async function importAll(json){
    var payload = JSON.parse(json);
    if (!payload || !Array.isArray(payload.reports)) throw new Error('文件格式不正确');
    var d = load();
    var map = {}, changed = [];
    d.reports.forEach(function(r){ map[r.id] = r; });
    payload.reports.forEach(function(r){
      if (!r || r.id == null || !isFinite(+r.id)) return;
      var id = +r.id;
      var rec = Object.assign({}, map[id] || {}, r, { id: id });
      if (cloudOn) {
        var u = currentUser();
        rec.updated_by = (u && u.email) || '';
        rec.updated_by_name = (u && u.username) || '';
        rec.updated_at = new Date().toISOString();
      }
      map[id] = rec;
      changed.push(rec);
    });
    if (cloudOn && changed.length) await apiUpsert(changed);
    d.reports = Object.keys(map).map(function(k){ return map[k]; });
    d.nextId = Math.max(d.nextId || 1, maxIdOf(d.reports) + 1);
    persist();
    return changed.length;
  }

  global.Store = {
    projects:projects, reports:reports, allReports:allReports, get:get, save:save,
    remove:remove, clearAll:clearAll, seedIfNeeded:seedIfNeeded,
    exportAll:exportAll, importAll:importAll,
    init:init, refresh:refresh, getStatus:getStatus,
    signIn:signIn, signUp:signUp, signOut:signOut, currentUser:currentUser,
    getRememberPref:getRememberPref,
    canDelete:canDelete, deleteRemaining:deleteRemaining,
    usernameToEmail:usernameToEmail,
    ADMIN_USERNAME:ADMIN_USERNAME, ADMIN_EMAIL:ADMIN_EMAIL, DELETE_WINDOW_MS:DELETE_WINDOW_MS,
    isCloud:function(){ return cloudOn; }
  };
  // 登录失效回调（可读写）
  Object.defineProperty(global.Store, 'onAuthLost', {
    get: function(){ return onAuthLost; },
    set: function(fn){ onAuthLost = fn; }
  });
})(window);

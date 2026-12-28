/* ============================================================
 * supabase-config.js — Supabase 云端数据库配置
 *
 * 填好下面两项后，网站数据就会存到 Supabase 云端，所有打开同一网址的人
 * 共用同一份数据（免登录）。
 *
 * 在哪里找：
 *   打开 https://supabase.com 登录 → 进入你的项目
 *   → 左下角 Project Settings（设置）→ API
 *   → 复制 Project URL 填到 url
 *   → 复制 anon public key（新项目界面可能叫 Publishable key）填到 anonKey
 *
 * 注意：
 *   1. 填之前请先在 Supabase 的 SQL Editor 里执行 supabase-setup.sql（建表 + 访问权限）
 *   2. anonKey 是公开的前端密钥，本来就会出现在网页里，不是密码；安全性靠 SQL 里的 RLS 策略
 *   3. 两项留空时，网站自动保持原来的“本机浏览器存储”模式，不影响使用
 * ============================================================ */
window.SUPABASE_CONFIG = {
  url: "https://ctttxegpthdhtnkuxcws.supabase.co",
  anonKey: "sb_publishable_Jnt_IDe0r5zqv17jJraUWA_zuYqwY0u",
  table: "tunnel_reports"
};

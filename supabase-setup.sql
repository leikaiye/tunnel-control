-- ============================================================
-- 隧道爆破管控平台 · Supabase 建表脚本（账号登录 + 删除权限版）
-- 用法：打开 Supabase 控制台 → 左侧 SQL Editor → 新建查询 → 粘贴本文件全部内容 → Run
-- 可重复执行，不会删除已有数据。
--
-- 规则：
--   1) 必须登录（authenticated）才能读写数据；未登录（anon）什么都看不到、改不了。
--   2) 所有人都能查看、上传、在线填报。
--   3) 删除：普通用户只能删除「自己上传的」且「上传后 24 小时内」的数据；
--            管理员账号（雷楷烨）可以删除所有数据。
--     · “谁上传的”看 updated_by 列（存登录邮箱）
--     · “上传时间”看 created_at 列（数据库自动记录，网页不会改写）
-- ============================================================

-- 1) 数据表：一条记录 = 一期（或一次上传/草稿）的完整数据
create table if not exists public.tunnel_reports (
  id              bigint primary key,          -- 记录编号（网页端生成）
  project_id      integer not null default 0,  -- 项目：1黄百 2宜涪 3滇中引水 4沿江高速
  status          text not null default 'final', -- final=正式数据  draft=草稿
  period          text,                        -- 期次名称，如 2026.12.4-12.6
  report_date     text,                        -- 报送日期
  data            jsonb not null,              -- 完整数据（明细、统计、摘要等）
  updated_by      text,                        -- 上传者/最后修改人（登录邮箱）
  updated_by_name text,                        -- 上传者/最后修改人（显示用用户名）
  created_at      timestamptz not null default now(), -- 上传时间（数据库自动写入）
  updated_at      timestamptz not null default now()  -- 最后修改时间
);

-- 老表升级：补上缺的列（幂等）
alter table public.tunnel_reports add column if not exists updated_by text;
alter table public.tunnel_reports add column if not exists updated_by_name text;
alter table public.tunnel_reports add column if not exists created_at timestamptz not null default now();

create index if not exists tunnel_reports_project_idx
  on public.tunnel_reports (project_id, status);

-- 2) 开启行级安全（RLS）
alter table public.tunnel_reports enable row level security;

-- 3) 清理旧策略（含之前版本的匿名/登录策略）
drop policy if exists "tunnel_reports_anon_all" on public.tunnel_reports;
drop policy if exists "tunnel_reports_auth_all" on public.tunnel_reports;
drop policy if exists "tunnel_reports_select_auth" on public.tunnel_reports;
drop policy if exists "tunnel_reports_insert_auth" on public.tunnel_reports;
drop policy if exists "tunnel_reports_update_auth" on public.tunnel_reports;
drop policy if exists "tunnel_reports_delete_auth" on public.tunnel_reports;

-- 3.1 查看：登录用户都可以看
create policy "tunnel_reports_select_auth"
  on public.tunnel_reports
  for select
  to authenticated
  using (true);

-- 3.2 新增：登录用户都可以上传
create policy "tunnel_reports_insert_auth"
  on public.tunnel_reports
  for insert
  to authenticated
  with check (true);

-- 3.3 修改：登录用户都可以修改
create policy "tunnel_reports_update_auth"
  on public.tunnel_reports
  for update
  to authenticated
  using (true)
  with check (true);

-- 3.4 删除：管理员可删全部；普通用户只能删自己上传且 24 小时内的记录
--     管理员邮箱固定为 雷楷烨 对应的账号：
create policy "tunnel_reports_delete_auth"
  on public.tunnel_reports
  for delete
  to authenticated
  using (
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'u-6zu35qw354oo@tunnel-control.com'
    or (
      lower(coalesce(updated_by, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and coalesce(created_at, now()) > now() - interval '24 hours'
    )
  );

-- 4) 权限：收回匿名权限；登录用户可读写（实际删改范围由上面的 RLS 策略限制）
revoke all on table public.tunnel_reports from anon;
grant select, insert, update, delete on public.tunnel_reports to authenticated;

-- 完成。管理员账号「雷楷烨」已创建（密码 123456，Supabase 要求密码至少 6 位）。
-- 普通同事在网页登录页点「注册新账号」，用用户名 + 密码（至少 6 位）自行注册。
-- 如需关闭公开注册：Authentication → Sign In / Providers → 关闭 Allow new users to sign up。
-- 如注册后提示需要邮箱确认：Authentication → Sign In / Providers → Email → 关闭 Confirm email。

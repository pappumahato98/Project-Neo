-- ─── Supabase Row Level Security (RLS) Policies ──────────────
--
-- Defense-in-depth: the primary authorization is in the Next.js API
-- routes (requireAuth + requireRole). RLS provides a secondary layer.
--
-- Prisma connects with the service role key (bypasses RLS), so these
-- policies only affect direct Postgres / Supabase client queries.
--
-- Run this in Supabase Dashboard → SQL Editor after the first deploy
-- (once Prisma has created the tables via db push).

-- Helper function: get the current user's role from the AuthUser table
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
as $$
  select role from public."AuthUser" where id = auth.uid()::text limit 1;
$$;

-- Helper: is the current user an admin or GM?
create or replace function public.is_admin_or_gm()
returns boolean
language sql
stable
as $$
  select public.current_user_role() in ('admin', 'gm');
$$;

-- AuthUser (profiles): users can read their own; admin/GM can read all
alter table public."AuthUser" enable row level security;
create policy "users_read_own_profile" on public."AuthUser" for select to authenticated using (id = auth.uid()::text);
create policy "admin_gm_read_all_profiles" on public."AuthUser" for select to authenticated using (public.is_admin_or_gm());

-- Sensitive tables
alter table public."SystemSetting" enable row level security;
create policy "authenticated_read_settings" on public."SystemSetting" for select to authenticated using (true);
create policy "admin_gm_write_settings" on public."SystemSetting" for all to authenticated using (public.is_admin_or_gm()) with check (public.is_admin_or_gm());

alter table public."SecurityEvent" enable row level security;
create policy "admin_gm_read_security" on public."SecurityEvent" for select to authenticated using (public.is_admin_or_gm());
create policy "all_insert_security" on public."SecurityEvent" for insert to authenticated with check (true);

alter table public."ActivityLog" enable row level security;
create policy "admin_read_activity" on public."ActivityLog" for select to authenticated using (public.is_admin_or_gm() or "userId" = auth.uid()::text);
create policy "all_insert_activity" on public."ActivityLog" for insert to authenticated with check (true);

-- ═══════════════════════════════════════════════════════════════════════
-- SECURITY FIX (infra audit): RLS on ALL realtime-published tables
-- ═══════════════════════════════════════════════════════════════════════
-- The realtime publication (20260729000003_realtime_enable.sql) streams
-- row changes for 21 tables — including Guest (passport/ID numbers, DOB,
-- addresses), Employee (salaries), FolioPayment (amounts/references) and
-- Reservation — to ANY holder of the public anon key, which is embedded in
-- the app's HTML. With RLS enabled and the policies below, anonymous
-- subscribers (auth.uid() IS NULL) receive NOTHING. Authenticated
-- admin/gm users may read operational tables; sensitive tables remain
-- admin/gm only. The Next.js app itself connects via the service role
-- (bypasses RLS) and is unaffected.
-- ═══════════════════════════════════════════════════════════════════════

-- Operational tables: readable by authenticated admin/gm/manager/staff app users
-- (mapped via AuthUser.id = auth.uid()). Anonymous = denied.
do $$
declare
  t text;
begin
  foreach t in array array[
    'Room', 'Reservation', 'Guest', 'Folio', 'FolioTransaction', 'FolioPayment',
    'HkTask', 'WorkOrder', 'PosOrder', 'OrderItem', 'RoomRatePosting',
    'NightAudit', 'CashierShift', 'DailyRate', 'Outlet', 'MenuItem',
    'UserPresence'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "app_users_read_%s" on public.%I', t, t);
    execute format(
      'create policy "app_users_read_%s" on public.%I for select to authenticated using (public.current_user_role() is not null)',
      t, t
    );
  end loop;
end $$;

-- Sensitive tables: admin/gm read-only, everyone else denied
do $$
declare
  t text;
begin
  foreach t in array array[
    'InventoryItem', 'Employee', 'SecurityEvent', 'ActivityLog'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "admin_gm_read_%s" on public.%I', t, t);
    execute format(
      'create policy "admin_gm_read_%s" on public.%I for select to authenticated using (public.is_admin_or_gm())',
      t, t
    );
  end loop;
end $$;

-- Safety net: RLS on every remaining table that has no policy at all.
-- Deny-by-default for anon; nothing changes for the service-role app.
do $$
declare
  r record;
begin
  for r in
    select c.relname as t
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and c.relrowsecurity = false
  loop
    execute format('alter table public.%I enable row level security', r.t);
  end loop;
end $$;

-- Apply before 20261213_fix_signup_triggers.sql on databases with a legacy
-- Clerk-era profiles table. Supabase Auth owns new profile IDs.
do $compat$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'Apply 20261128_auth_hardening.sql before this migration';
  end if;
  alter table public.profiles
    add column if not exists display_name text not null default '';
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
      and column_name = 'clerk_id' and is_nullable = 'NO'
  ) then
    alter table public.profiles alter column clerk_id drop not null;
  end if;
end;
$compat$;

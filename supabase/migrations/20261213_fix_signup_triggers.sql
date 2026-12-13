-- Fix auth.users signup triggers so sign-up never fails with 500
-- ("Database error saving new user" / "unexpected error check server logs").
-- Fixes citext cast in prevent_duplicate_showmelove_username() and ensures
-- sync_profile_from_auth() safely handles profiles columns & fallback handles.

create extension if not exists citext;

create or replace function public.prevent_duplicate_showmelove_username()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $guard$
declare
  clean_username text;
  legacy_taken boolean := false;
begin
  clean_username := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));

  -- Allow signups/updates that omit username (e.g. magic link/admin create)
  if clean_username = '' then
    return new;
  end if;

  if clean_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception using errcode = '22023',
      message = 'Username must contain 3-20 letters, numbers, or underscores.';
  end if;

  perform pg_advisory_xact_lock(hashtext(clean_username));

  if to_regclass('public.profiles') is not null then
    execute 'select exists (
      select 1 from public.profiles p
      where p.id is distinct from $2
        and lower(trim(coalesce(p.username::text, ''''))) = $1
    )'
      into legacy_taken using clean_username, new.id;
  end if;

  if legacy_taken or exists (
    select 1 from auth.users u
    where u.id is distinct from new.id
      and lower(trim(coalesce(u.raw_user_meta_data ->> 'username', ''))) = clean_username
  ) then
    raise exception using errcode = '23505',
      message = 'That username is already taken.';
  end if;

  return new;
end;
$guard$;

drop trigger if exists showmelove_username_auth_guard on auth.users;
create trigger showmelove_username_auth_guard
before insert or update of raw_user_meta_data on auth.users
for each row execute function public.prevent_duplicate_showmelove_username();

create or replace function public.sync_profile_from_auth()
returns trigger
language plpgsql
security definer
set search_path = public
as $profile_sync$
declare
  v_username text;
  v_display_name text;
begin
  v_username := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  if v_username = '' or v_username !~ '^[a-z0-9_]{3,20}$' then
    v_username := 'member_' || left(replace(new.id::text, '-', ''), 10);
  end if;

  v_display_name := trim(coalesce(
    new.raw_user_meta_data ->> 'display_name',
    new.raw_user_meta_data ->> 'full_name',
    ''
  ));

  insert into public.profiles(id, username, display_name, updated_at)
  values (new.id, v_username, v_display_name, now())
  on conflict (id) do update
    set username = excluded.username,
        display_name = excluded.display_name,
        updated_at = now();

  return new;
exception when unique_violation then
  -- Never block auth.users creation on a stale profile username collision
  v_username := 'member_' || left(replace(new.id::text, '-', ''), 10);
  insert into public.profiles(id, username, display_name, updated_at)
  values (new.id, v_username, v_display_name, now())
  on conflict (id) do update
    set display_name = excluded.display_name,
        updated_at = now();
  return new;
end;
$profile_sync$;

drop trigger if exists on_auth_user_profile_sync on auth.users;
create trigger on_auth_user_profile_sync
after insert or update of raw_user_meta_data on auth.users
for each row execute function public.sync_profile_from_auth();

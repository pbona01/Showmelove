-- Works whether the old public.profiles table exists or not.

drop trigger if exists showmelove_profile_guard on auth.users;
drop trigger if exists showmelove_profile_sync on auth.users;
drop trigger if exists showmelove_username_auth_guard on auth.users;

create or replace function public.prevent_duplicate_showmelove_username()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $guard$
declare clean_username text;
declare legacy_taken boolean := false;
begin
  clean_username := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  if clean_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception using errcode = '22023',
      message = 'Username must contain 3-20 letters, numbers, or underscores.';
  end if;

  perform pg_advisory_xact_lock(hashtext(clean_username));

  if to_regclass('public.profiles') is not null then
    execute 'select exists (select 1 from public.profiles p where lower(trim(coalesce(p.username, ''''))) = $1)'
      into legacy_taken using clean_username;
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

create trigger showmelove_username_auth_guard
before insert or update of raw_user_meta_data on auth.users
for each row execute function public.prevent_duplicate_showmelove_username();

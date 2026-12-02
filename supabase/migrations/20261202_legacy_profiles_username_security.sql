-- The existing public.profiles table is Clerk-shaped (clerk_id is required).
-- Do not insert Supabase auth IDs into it. Secure its username column in place.

with ranked as (
  select id, username,
    row_number() over (
      partition by lower(username)
      order by created_at nulls last, id
    ) as position
  from public.profiles
  where nullif(trim(username), '') is not null
)
update public.profiles p
set username = left(lower(trim(r.username)), 9)
  || '_' || left(regexp_replace(lower(p.id), '[^a-z0-9]', '', 'g'), 10),
  updated_at = now()
from ranked r
where p.id = r.id and r.position > 1;

create unique index if not exists profiles_username_unique_ci
  on public.profiles (lower(username))
  where nullif(trim(username), '') is not null;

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
begin
  clean_username := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  if clean_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception using errcode = '22023',
      message = 'Username must contain 3-20 letters, numbers, or underscores.';
  end if;

  perform pg_advisory_xact_lock(hashtext(clean_username));

  if exists (
    select 1 from auth.users u
    where u.id is distinct from new.id
      and lower(trim(coalesce(u.raw_user_meta_data ->> 'username', ''))) = clean_username
  ) or exists (
    select 1 from public.profiles p
    where lower(trim(coalesce(p.username, ''))) = clean_username
      and (p.email is null or lower(p.email) is distinct from lower(coalesce(new.email, '')))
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

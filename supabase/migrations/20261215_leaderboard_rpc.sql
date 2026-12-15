-- Public community leaderboard RPC: ranks all Showmelove senders by total Love Coins
-- sent via Gifts + Sprays without exposing private email addresses.

create or replace function public.get_community_leaderboard(p_limit integer default 25)
returns table (
  username text,
  display_name text,
  gifts_coins bigint,
  sprays_coins bigint,
  total_coins bigint
)
language sql
security definer
set search_path = public
as $$
  with gift_totals as (
    select
      lower(trim(coalesce(g.sender_email, ''))) as sender_email,
      max(g.sender_name) as fallback_name,
      sum(coalesce(g.coins_spent, g.amount_naira, 0))::bigint as coins
    from public.gifts g
    where coalesce(g.sender_email, '') <> ''
    group by lower(trim(coalesce(g.sender_email, '')))
  ),
  spray_totals as (
    select
      s.sender_id,
      sum(s.gross_coins)::bigint as coins
    from public.spray_earnings s
    group by s.sender_id
  ),
  combined as (
    select
      u.id as user_id,
      coalesce(nullif(p.username::text, ''), nullif(lower(trim(u.raw_user_meta_data ->> 'username')), ''), split_part(u.email, '@', 1)) as handle,
      coalesce(nullif(p.display_name, ''), nullif(u.raw_user_meta_data ->> 'display_name', ''), gt.fallback_name, split_part(u.email, '@', 1)) as dname,
      coalesce(gt.coins, 0)::bigint as gifts_coins,
      coalesce(st.coins, 0)::bigint as sprays_coins
    from auth.users u
    left join public.profiles p on p.id = u.id
    left join gift_totals gt on gt.sender_email = lower(u.email)
    left join spray_totals st on st.sender_id = u.id
    where coalesce(gt.coins, 0) + coalesce(st.coins, 0) > 0
  )
  select
    handle as username,
    dname as display_name,
    gifts_coins,
    sprays_coins,
    (gifts_coins + sprays_coins)::bigint as total_coins
  from combined
  order by total_coins desc
  limit greatest(1, least(coalesce(p_limit, 25), 100));
$$;

revoke all on function public.get_community_leaderboard(integer) from public;
grant execute on function public.get_community_leaderboard(integer) to anon, authenticated;

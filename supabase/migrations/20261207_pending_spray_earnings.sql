-- Spray proceeds are recipient earnings, never spendable gifting coins.
-- Apply after 20261128_live_spray_settlement.sql.

create table if not exists public.spray_earnings (
  reference text primary key,
  sender_id uuid not null references auth.users(id) on delete restrict,
  recipient_id uuid not null references auth.users(id) on delete restrict,
  layout_id text not null,
  gross_coins bigint not null check (gross_coins > 0),
  fee_coins bigint not null check (fee_coins >= 0),
  net_coins bigint not null check (net_coins >= 0),
  created_at timestamptz not null default now(),
  available_at timestamptz not null,
  released_at timestamptz
);

alter table public.spray_earnings enable row level security;
drop policy if exists "recipient reads own spray earnings" on public.spray_earnings;
create policy "recipient reads own spray earnings" on public.spray_earnings
  for select to authenticated using (recipient_id = auth.uid());
grant select on public.spray_earnings to authenticated;

create or replace function public.settle_love_coin_spray(
  p_reference text, p_sender_id uuid, p_recipient_id uuid,
  p_gross_coins bigint, p_layout_id text default 'classic'
)
returns jsonb language plpgsql security definer set search_path = public
as $spray$
declare
  v_fee bigint;
  v_net bigint;
  v_existing public.spray_earnings%rowtype;
  v_local_date date;
  v_days integer;
  v_available_at timestamptz;
begin
  if p_sender_id is null or p_recipient_id is null or p_sender_id = p_recipient_id then
    raise exception 'Choose another registered recipient';
  end if;
  if p_reference is null or length(p_reference) > 120 or p_reference !~ '^spray_[a-zA-Z0-9_]+$' then
    raise exception 'Invalid spray reference';
  end if;
  if p_gross_coins < 1 or p_gross_coins > 100000 then
    raise exception 'Spray amount is outside the allowed range';
  end if;
  if p_layout_id not in ('classic', 'waso', 'figo', 'usd', 'btc') then
    raise exception 'Unknown spray layout';
  end if;

  select * into v_existing from public.spray_earnings
  where reference = p_reference for update;
  if found then
    if v_existing.sender_id <> p_sender_id or v_existing.recipient_id <> p_recipient_id
       or v_existing.gross_coins <> p_gross_coins or v_existing.layout_id <> p_layout_id then
      raise exception 'Spray reference already belongs to another transaction';
    end if;
    return jsonb_build_object('status', 'succeeded', 'idempotent', true,
      'gross_coins', v_existing.gross_coins, 'fee_coins', v_existing.fee_coins,
      'recipient_coins', v_existing.net_coins, 'available_at', v_existing.available_at);
  end if;

  perform 1 from public.wallets where user_id = p_sender_id for update;
  if not found then raise exception 'Sender wallet does not exist'; end if;
  if (select love_coins_balance from public.wallets where user_id = p_sender_id) < p_gross_coins then
    raise exception 'Insufficient Love Coin balance';
  end if;

  v_fee := floor((p_gross_coins * 3 + 50) / 100);
  v_net := p_gross_coins - v_fee;
  v_local_date := (now() at time zone 'Africa/Lagos')::date;
  v_days := case extract(isodow from v_local_date)
    when 5 then 3 when 6 then 2 else 1 end;
  v_available_at := ((v_local_date + v_days) + time '09:00') at time zone 'Africa/Lagos';

  update public.wallets set love_coins_balance = love_coins_balance - p_gross_coins,
    updated_at = now() where user_id = p_sender_id;

  insert into public.spray_earnings(reference, sender_id, recipient_id, layout_id,
    gross_coins, fee_coins, net_coins, available_at)
  values (p_reference, p_sender_id, p_recipient_id, p_layout_id,
    p_gross_coins, v_fee, v_net, v_available_at);

  insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
  values (p_sender_id, 'spray_sent_' || p_layout_id, -p_gross_coins, p_reference || ':sender'),
         (p_recipient_id, 'spray_pending_' || p_layout_id, 0, p_reference || ':pending');

  insert into public.platform_fee_transactions(source, category, reference, coins,
    gross_fee_coins, gateway_fee_naira, net_profit_naira)
  values ('spray', 'spray', p_reference, v_fee, v_fee, 0, v_fee);

  return jsonb_build_object('status', 'succeeded', 'idempotent', false,
    'gross_coins', p_gross_coins, 'fee_coins', v_fee,
    'recipient_coins', v_net, 'available_at', v_available_at);
end;
$spray$;

revoke all on function public.settle_love_coin_spray(text, uuid, uuid, bigint, text)
  from public, anon, authenticated;
grant execute on function public.settle_love_coin_spray(text, uuid, uuid, bigint, text)
  to service_role;

create or replace function public.release_matured_spray_earnings()
returns integer language plpgsql security definer set search_path = public
as $release$
declare
  v_user_id uuid := auth.uid();
  v_row public.spray_earnings%rowtype;
  v_count integer := 0;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  for v_row in
    select * from public.spray_earnings
    where recipient_id = v_user_id and released_at is null and available_at <= now()
    order by available_at, reference for update skip locked
  loop
    insert into public.wallets(user_id, love_coins_balance, updated_at)
    values (v_user_id, 0, now()) on conflict (user_id) do nothing;
    update public.wallets
      set withdrawable_gift_coins_balance = withdrawable_gift_coins_balance + v_row.net_coins,
          updated_at = now()
      where user_id = v_user_id;
    insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
    values (v_user_id, 'spray_available_' || v_row.layout_id,
      v_row.net_coins, v_row.reference || ':available');
    update public.spray_earnings set released_at = now()
      where reference = v_row.reference;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$release$;

revoke all on function public.release_matured_spray_earnings() from public, anon;
grant execute on function public.release_matured_spray_earnings() to authenticated;

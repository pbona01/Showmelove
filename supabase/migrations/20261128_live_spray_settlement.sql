-- Atomic live spray settlement.
-- Apply after 20261128_super_admin_finance.sql.

create or replace function public.settle_love_coin_spray(
  p_reference text,
  p_sender_id uuid,
  p_recipient_id uuid,
  p_gross_coins bigint,
  p_layout_id text default 'classic'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $spray$
declare
  v_fee bigint;
  v_recipient_coins bigint;
  v_sender_balance bigint;
  v_existing public.wallet_transactions%rowtype;
begin
  if p_sender_id = p_recipient_id then
    raise exception 'You cannot spray your own account';
  end if;
  if p_gross_coins < 1 or p_gross_coins > 100000 then
    raise exception 'Spray amount is outside the allowed range';
  end if;
  if p_layout_id not in ('classic', 'waso', 'figo', 'usd', 'btc') then
    raise exception 'Unknown spray layout';
  end if;

  select * into v_existing
  from public.wallet_transactions
  where reference = p_reference || ':sender'
  for update;

  if found then
    return jsonb_build_object(
      'status', 'succeeded',
      'idempotent', true,
      'gross_coins', p_gross_coins,
      'fee_coins', floor(p_gross_coins * 0.03),
      'recipient_coins', p_gross_coins - floor(p_gross_coins * 0.03)
    );
  end if;

  -- Lock both rows in deterministic order to avoid concurrent balance races.
  perform 1
  from public.wallets
  where user_id in (p_sender_id, p_recipient_id)
  order by user_id
  for update;

  select love_coins_balance into v_sender_balance
  from public.wallets
  where user_id = p_sender_id;

  if v_sender_balance is null then
    raise exception 'Sender wallet does not exist';
  end if;
  if v_sender_balance < p_gross_coins then
    raise exception 'Insufficient Love Coin balance';
  end if;

  insert into public.wallets(user_id, love_coins_balance, updated_at)
  values (p_recipient_id, 0, now())
  on conflict (user_id) do nothing;

  -- Lock recipient after ensuring its wallet exists.
  perform 1
  from public.wallets
  where user_id in (p_sender_id, p_recipient_id)
  order by user_id
  for update;

  v_fee := floor(p_gross_coins * 0.03);
  v_recipient_coins := p_gross_coins - v_fee;

  update public.wallets
  set love_coins_balance = love_coins_balance - p_gross_coins,
      updated_at = now()
  where user_id = p_sender_id;

  update public.wallets
  set love_coins_balance = love_coins_balance + v_recipient_coins,
      updated_at = now()
  where user_id = p_recipient_id;

  insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
  values
    (p_sender_id, 'spray_sent_' || p_layout_id, -p_gross_coins, p_reference || ':sender'),
    (p_recipient_id, 'spray_received_' || p_layout_id, v_recipient_coins, p_reference || ':recipient');

  insert into public.platform_fee_transactions(
    source, category, reference, coins,
    gross_fee_coins, gateway_fee_naira, net_profit_naira
  )
  values (
    'spray', 'spray', p_reference, v_fee,
    v_fee, 0, v_fee
  );

  return jsonb_build_object(
    'status', 'succeeded',
    'idempotent', false,
    'gross_coins', p_gross_coins,
    'fee_coins', v_fee,
    'recipient_coins', v_recipient_coins
  );
end;
$spray$;

revoke all on function public.settle_love_coin_spray(text, uuid, uuid, bigint, text)
from public, anon, authenticated;

grant execute on function public.settle_love_coin_spray(text, uuid, uuid, bigint, text)
to service_role;

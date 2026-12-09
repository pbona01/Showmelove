-- Pending balance & next-working-day settlement for Sprays and Gifts.
-- Working days: Monday through Friday (WAT / Africa/Lagos, UTC+1).

alter table public.wallets
  add column if not exists pending_withdrawable_coins_balance bigint not null default 0
  check (pending_withdrawable_coins_balance >= 0);

alter table public.gifts
  add column if not exists settled_to_wallet_at timestamptz;

alter table public.wallet_transactions
  add column if not exists settled_at timestamptz;

-- Helper: returns the next working day (Mon-Fri) 00:00 Africa/Lagos timestamp for a given created_at.
create or replace function public.next_working_day_at(p_ts timestamptz)
returns timestamptz
language plpgsql
immutable
as $$
declare
  v_local date;
  v_dow integer;
  v_days_to_add integer;
begin
  v_local := (p_ts at time zone 'Africa/Lagos')::date;
  v_dow := extract(isodow from v_local)::integer; -- 1=Mon .. 7=Sun
  if v_dow = 5 then
    v_days_to_add := 3; -- Friday -> Monday
  elsif v_dow = 6 then
    v_days_to_add := 2; -- Saturday -> Monday
  elsif v_dow = 7 then
    v_days_to_add := 1; -- Sunday -> Monday
  else
    v_days_to_add := 1; -- Mon-Thu -> Next day
  end if;
  return ((v_local + v_days_to_add)::timestamp at time zone 'Africa/Lagos');
end;
$$;

-- Update spray settlement: recipient spray earnings accumulate in pending_withdrawable_coins_balance
-- until the next working day instead of entering spendable or withdrawable balance immediately.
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
  if p_gross_coins < 1 or p_gross_coins > 500000 then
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

  insert into public.wallets(user_id, love_coins_balance, pending_withdrawable_coins_balance, updated_at)
  values (p_recipient_id, 0, 0, now())
  on conflict (user_id) do nothing;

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

  -- Accumulate recipient sprays into pending balance until next working day
  update public.wallets
  set pending_withdrawable_coins_balance = pending_withdrawable_coins_balance + v_recipient_coins,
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

-- Settle any pending sprays & gifts that have reached the next working day into withdrawable balance.
create or replace function public.settle_due_pending_earnings(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $settle$
declare
  v_user_email text;
  v_spray_total bigint := 0;
  v_gift_total bigint := 0;
  v_total_settled bigint := 0;
begin
  select lower(email) into v_user_email from auth.users where id = p_user_id;

  perform 1 from public.wallets where user_id = p_user_id for update;

  with due_sprays as (
    update public.wallet_transactions
    set settled_at = now()
    where user_id = p_user_id
      and kind like 'spray_received_%'
      and settled_at is null
      and public.next_working_day_at(created_at) <= now()
    returning coins_delta
  )
  select coalesce(sum(coins_delta), 0) into v_spray_total from due_sprays;

  if v_user_email is not null then
    with due_gifts as (
      update public.gifts
      set settled_to_wallet_at = now(),
          claimed_at = coalesce(claimed_at, now()),
          claimed_by_email = coalesce(claimed_by_email, v_user_email)
      where lower(recipient_email) = v_user_email
        and settled_to_wallet_at is null
        and public.next_working_day_at(created_at) <= now()
      returning recipient_earnings_naira
    )
    select coalesce(sum(recipient_earnings_naira), 0) into v_gift_total from due_gifts;
  end if;

  v_total_settled := v_spray_total + v_gift_total;

  if v_total_settled > 0 then
    insert into public.wallets(user_id, withdrawable_gift_coins_balance, pending_withdrawable_coins_balance, updated_at)
    values (p_user_id, v_total_settled, 0, now())
    on conflict (user_id) do update set
      pending_withdrawable_coins_balance = greatest(0, public.wallets.pending_withdrawable_coins_balance - v_spray_total),
      withdrawable_gift_coins_balance = public.wallets.withdrawable_gift_coins_balance + v_total_settled,
      updated_at = now();
  end if;

  return jsonb_build_object(
    'settled_sprays', v_spray_total,
    'settled_gifts', v_gift_total,
    'total_settled', v_total_settled
  );
end;
$settle$;

revoke all on function public.settle_due_pending_earnings(uuid) from public, anon, authenticated;
grant execute on function public.settle_due_pending_earnings(uuid) to service_role;

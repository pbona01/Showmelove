
-- ===== 20261207_pending_spray_earnings.sql =====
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


-- ===== 20261209_pending_next_working_day_settlement.sql =====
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


-- ===== 20261209_rls_hardening.sql =====
-- Tighten RLS policies on public.gifts and public.promise_cards so
-- anonymous or third-party callers cannot overwrite claimed gifts or
-- modify another user's Promise Card wishlist.

drop policy if exists "allow insert gifts" on public.gifts;
create policy "allow insert gifts"
  on public.gifts for insert
  with check (
    amount_naira >= 10
    and coins_spent >= 0
    and platform_fee_naira >= 0
    and recipient_earnings_naira >= 0
    and claimed_at is null
  );

drop policy if exists "allow update gifts" on public.gifts;
create policy "allow update gifts"
  on public.gifts for update
  to authenticated
  using (
    claimed_at is null
    or lower(coalesce(recipient_email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
  with check (
    lower(coalesce(claimed_by_email, recipient_email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
    or lower(coalesce(recipient_email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

drop policy if exists "allow insert promise cards" on public.promise_cards;
create policy "allow insert promise cards"
  on public.promise_cards for insert
  to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.username::text) = lower(public.promise_cards.username)
    )
  );

drop policy if exists "allow update promise cards" on public.promise_cards;
create policy "allow update promise cards"
  on public.promise_cards for update
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.username::text) = lower(public.promise_cards.username)
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.username::text) = lower(public.promise_cards.username)
    )
  );


-- ===== 20261209_secure_user_withdrawals.sql =====
-- Secure server-side user withdrawal ledger & atomic reserve/finalize RPCs.
-- Prevents browser-controlled balance spoofing and ensures failed Paystack
-- transfers automatically refund the user's withdrawable balance.

create table if not exists public.user_payout_requests (
  reference text primary key,
  user_id uuid not null references auth.users(id) on delete restrict,
  gross_amount_naira bigint not null check (gross_amount_naira >= 100),
  fee_naira bigint not null default 0 check (fee_naira >= 0),
  net_amount_naira bigint not null check (net_amount_naira > 0),
  bank_code text not null,
  bank_name text not null,
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  account_name text not null,
  status text not null default 'processing'
    check (status in ('pending_review', 'processing', 'paid', 'failed')),
  paystack_transfer_code text,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_user_payout_requests_user_created
  on public.user_payout_requests (user_id, created_at desc);

alter table public.user_payout_requests enable row level security;

drop policy if exists "users read own payout requests" on public.user_payout_requests;
create policy "users read own payout requests"
  on public.user_payout_requests for select
  to authenticated
  using (auth.uid() = user_id);

create or replace function public.reserve_user_withdrawal(
  p_reference text,
  p_user_id uuid,
  p_gross_amount_naira bigint,
  p_bank_code text,
  p_bank_name text,
  p_account_number text,
  p_account_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $reserve$
declare
  v_available bigint;
  v_fee bigint := 0;
  v_net bigint;
  v_status text;
  v_existing public.user_payout_requests%rowtype;
begin
  if p_user_id is null then
    raise exception 'Authentication required';
  end if;
  if p_gross_amount_naira < 100 then
    raise exception 'Minimum withdrawal is ₦100';
  end if;
  if p_account_number !~ '^[0-9]{10}$' then
    raise exception 'Invalid 10-digit NUBAN account number';
  end if;

  select * into v_existing
  from public.user_payout_requests
  where reference = p_reference
  for update;

  if found then
    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'status', v_existing.status,
      'net_amount_naira', v_existing.net_amount_naira
    );
  end if;

  perform 1 from public.wallets where user_id = p_user_id for update;
  select withdrawable_gift_coins_balance into v_available
  from public.wallets
  where user_id = p_user_id;

  if v_available is null or v_available < p_gross_amount_naira then
    raise exception 'Insufficient Available to withdraw balance';
  end if;

  v_net := p_gross_amount_naira - v_fee;
  v_status := case when p_gross_amount_naira > 2000000 then 'pending_review' else 'processing' end;

  update public.wallets
  set withdrawable_gift_coins_balance = withdrawable_gift_coins_balance - p_gross_amount_naira,
      reserved_withdrawable_gift_coins_balance = reserved_withdrawable_gift_coins_balance + p_gross_amount_naira,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.user_payout_requests(
    reference, user_id, gross_amount_naira, fee_naira, net_amount_naira,
    bank_code, bank_name, account_number, account_name, status
  )
  values (
    p_reference, p_user_id, p_gross_amount_naira, v_fee, v_net,
    p_bank_code, p_bank_name, p_account_number, p_account_name, v_status
  );

  insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
  values (p_user_id, 'withdrawal_reserved', -p_gross_amount_naira, p_reference || ':reserve')
  on conflict (reference) do nothing;

  return jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'status', v_status,
    'net_amount_naira', v_net
  );
end;
$reserve$;

create or replace function public.finalize_user_withdrawal(
  p_reference text,
  p_status text,
  p_transfer_code text default null,
  p_failure_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $finalize$
declare
  v_req public.user_payout_requests%rowtype;
begin
  if p_status not in ('paid', 'failed') then
    raise exception 'Invalid finalization status';
  end if;

  select * into v_req
  from public.user_payout_requests
  where reference = p_reference
  for update;

  if not found then
    raise exception 'Payout request not found';
  end if;

  if v_req.status in ('paid', 'failed') then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_req.status);
  end if;

  perform 1 from public.wallets where user_id = v_req.user_id for update;

  if p_status = 'paid' then
    update public.wallets
    set reserved_withdrawable_gift_coins_balance = greatest(0, reserved_withdrawable_gift_coins_balance - v_req.gross_amount_naira),
        updated_at = now()
    where user_id = v_req.user_id;
  else
    update public.wallets
    set reserved_withdrawable_gift_coins_balance = greatest(0, reserved_withdrawable_gift_coins_balance - v_req.gross_amount_naira),
        withdrawable_gift_coins_balance = withdrawable_gift_coins_balance + v_req.gross_amount_naira,
        updated_at = now()
    where user_id = v_req.user_id;

    insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
    values (v_req.user_id, 'withdrawal_refunded', v_req.gross_amount_naira, p_reference || ':refund')
    on conflict (reference) do nothing;
  end if;

  update public.user_payout_requests
  set status = p_status,
      paystack_transfer_code = coalesce(p_transfer_code, paystack_transfer_code),
      failure_reason = p_failure_reason,
      updated_at = now()
  where reference = p_reference;

  return jsonb_build_object('ok', true, 'idempotent', false, 'status', p_status);
end;
$finalize$;

revoke all on function public.reserve_user_withdrawal(text, uuid, bigint, text, text, text, text) from public, anon, authenticated;
grant execute on function public.reserve_user_withdrawal(text, uuid, bigint, text, text, text, text) to service_role;

revoke all on function public.finalize_user_withdrawal(text, text, text, text) from public, anon, authenticated;
grant execute on function public.finalize_user_withdrawal(text, text, text, text) to service_role;


-- ===== 20261210_atomic_gift_coin_settlement.sql =====
-- Atomic Love Coin gift settlement: permanently deducts sender's
-- love_coins_balance in Postgres, inserts the gift, records platform fee,
-- and credits recipient's pending_withdrawable_coins_balance until next working day.

create or replace function public.send_love_coin_gift(
  p_gift_id text,
  p_checkout_attempt_id text,
  p_recipient_email text,
  p_recipient_name text,
  p_sender_name text,
  p_amount_naira bigint,
  p_promise_text text,
  p_promise_card_style text default 'silk-crimson',
  p_message_text text default null,
  p_emote text default 'heart',
  p_has_voice_note boolean default false,
  p_voice_note_source text default 'none',
  p_voice_note_duration_sec integer default null,
  p_snapshot jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $gift$
declare
  v_sender_id uuid := auth.uid();
  v_sender_email text;
  v_sender_balance bigint;
  v_recipient_id uuid;
  v_clean_recipient_email text;
  v_fee bigint;
  v_recipient_earnings bigint;
  v_existing_id text;
begin
  if v_sender_id is null then
    raise exception 'Authentication required to send a Love Coin gift';
  end if;

  select lower(email) into v_sender_email from auth.users where id = v_sender_id;
  v_clean_recipient_email := lower(trim(coalesce(p_recipient_email, '')));

  if v_clean_recipient_email = '' then
    raise exception 'Recipient email is required';
  end if;
  if v_sender_email is not null and v_clean_recipient_email = v_sender_email then
    raise exception 'You cannot send a gift to yourself';
  end if;
  if p_amount_naira < 10 or p_amount_naira > 500000 then
    raise exception 'Gift amount must be between 10 and 500,000 Love Coins';
  end if;

  -- Idempotency check
  select id into v_existing_id
  from public.gifts
  where id = p_gift_id
     or (p_checkout_attempt_id is not null and checkout_attempt_id = p_checkout_attempt_id)
  limit 1;

  if v_existing_id is not null then
    select love_coins_balance into v_sender_balance from public.wallets where user_id = v_sender_id;
    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'gift_id', v_existing_id,
      'new_love_coins_balance', coalesce(v_sender_balance, 0)
    );
  end if;

  -- Lock sender wallet and check balance
  perform 1 from public.wallets where user_id = v_sender_id for update;
  select love_coins_balance into v_sender_balance from public.wallets where user_id = v_sender_id;

  if v_sender_balance is null or v_sender_balance < p_amount_naira then
    raise exception 'Insufficient Love Coin balance';
  end if;

  v_fee := round(p_amount_naira * 0.07);
  v_recipient_earnings := p_amount_naira - v_fee;

  -- Deduct sender Love Coins permanently
  update public.wallets
  set love_coins_balance = love_coins_balance - p_amount_naira,
      updated_at = now()
  where user_id = v_sender_id;

  -- Insert gift row
  insert into public.gifts(
    id, checkout_attempt_id, created_at, sender_name, sender_email,
    recipient_name, recipient_email, promise_text, promise_card_style,
    message_text, emote, amount_naira, coins_spent,
    platform_fee_naira, recipient_earnings_naira,
    has_voice_note, voice_note_source, voice_note_duration_sec, snapshot
  )
  values (
    p_gift_id, p_checkout_attempt_id, now(), p_sender_name, v_sender_email,
    p_recipient_name, v_clean_recipient_email, p_promise_text, p_promise_card_style,
    p_message_text, p_emote, p_amount_naira, p_amount_naira,
    v_fee, v_recipient_earnings,
    p_has_voice_note, p_voice_note_source, p_voice_note_duration_sec, p_snapshot
  );

  -- Record sender transaction
  insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
  values (v_sender_id, 'gift_sent', -p_amount_naira, p_gift_id || ':sender')
  on conflict (reference) do nothing;

  -- Record platform fee
  insert into public.platform_fee_transactions(
    source, category, reference, coins,
    gross_fee_coins, gateway_fee_naira, net_profit_naira
  )
  values (
    'account_gift', 'account_gift', p_gift_id, v_fee,
    v_fee, 0, v_fee
  )
  on conflict (reference) do nothing;

  -- Credit recipient's pending balance if they already have an account
  select id into v_recipient_id from auth.users where lower(email) = v_clean_recipient_email limit 1;
  if v_recipient_id is not null and v_recipient_id <> v_sender_id then
    insert into public.wallets(user_id, love_coins_balance, pending_withdrawable_coins_balance, updated_at)
    values (v_recipient_id, 0, v_recipient_earnings, now())
    on conflict (user_id) do update set
      pending_withdrawable_coins_balance = public.wallets.pending_withdrawable_coins_balance + v_recipient_earnings,
      updated_at = now();

    insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
    values (v_recipient_id, 'gift_pending', v_recipient_earnings, p_gift_id || ':pending')
    on conflict (reference) do nothing;
  end if;

  return jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'gift_id', p_gift_id,
    'new_love_coins_balance', v_sender_balance - p_amount_naira
  );
end;
$gift$;

revoke all on function public.send_love_coin_gift(
  text, text, text, text, text, bigint, text, text, text, text, boolean, text, integer, jsonb
) from public, anon;
grant execute on function public.send_love_coin_gift(
  text, text, text, text, text, bigint, text, text, text, text, boolean, text, integer, jsonb
) to authenticated;

-- Update next-working-day settlement so both sprays and gifts decrement pending balance cleanly.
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
      pending_withdrawable_coins_balance = greatest(0, public.wallets.pending_withdrawable_coins_balance - v_total_settled),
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


-- ===== 20261213_legacy_profiles_compat.sql =====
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


-- ===== 20261213_fix_signup_triggers.sql =====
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
  raise exception 'Username already taken' using errcode = '23505';
end;
$profile_sync$;

drop trigger if exists on_auth_user_profile_sync on auth.users;
create trigger on_auth_user_profile_sync
after insert or update of raw_user_meta_data on auth.users
for each row execute function public.sync_profile_from_auth();


-- ===== 20261213_fixes_fee_11am_voicenote.sql =====
-- 1. Update next_working_day_at() to 11:00 AM Africa/Lagos (WAT, UTC+1)
-- 2. Set in-app Love Coin gifting fee = 0% (7% is only on deposit / guest checkout)
-- 3. Add voice_note_url column + voice-notes storage bucket for cross-device voice notes

alter table public.gifts
  add column if not exists voice_note_url text;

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
  return (((v_local + v_days_to_add) + time '11:00') at time zone 'Africa/Lagos');
end;
$$;

-- Update send_love_coin_gift: 0% fee for signed-in Love Coin gifting + voice_note_url support
create or replace function public.send_love_coin_gift(
  p_gift_id text,
  p_checkout_attempt_id text,
  p_recipient_email text,
  p_recipient_name text,
  p_sender_name text,
  p_amount_naira bigint,
  p_promise_text text,
  p_promise_card_style text default 'silk-crimson',
  p_message_text text default null,
  p_emote text default 'heart',
  p_has_voice_note boolean default false,
  p_voice_note_source text default 'none',
  p_voice_note_duration_sec integer default null,
  p_snapshot jsonb default '{}'::jsonb,
  p_voice_note_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $gift$
declare
  v_sender_id uuid := auth.uid();
  v_sender_email text;
  v_sender_balance bigint;
  v_recipient_id uuid;
  v_clean_recipient_email text;
  v_fee bigint := 0;
  v_recipient_earnings bigint;
  v_existing_id text;
begin
  if v_sender_id is null then
    raise exception 'Authentication required to send a Love Coin gift';
  end if;

  select lower(email) into v_sender_email from auth.users where id = v_sender_id;
  v_clean_recipient_email := lower(trim(coalesce(p_recipient_email, '')));

  if v_clean_recipient_email = '' then
    raise exception 'Recipient email is required';
  end if;
  if v_sender_email is not null and v_clean_recipient_email = v_sender_email then
    raise exception 'You cannot send a gift to yourself';
  end if;
  if p_amount_naira < 10 or p_amount_naira > 500000 then
    raise exception 'Gift amount must be between 10 and 500,000 Love Coins';
  end if;

  select id into v_existing_id
  from public.gifts
  where id = p_gift_id
     or (p_checkout_attempt_id is not null and checkout_attempt_id = p_checkout_attempt_id)
  limit 1;

  if v_existing_id is not null then
    select love_coins_balance into v_sender_balance from public.wallets where user_id = v_sender_id;
    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'gift_id', v_existing_id,
      'new_love_coins_balance', coalesce(v_sender_balance, 0)
    );
  end if;

  perform 1 from public.wallets where user_id = v_sender_id for update;
  select love_coins_balance into v_sender_balance from public.wallets where user_id = v_sender_id;

  if v_sender_balance is null or v_sender_balance < p_amount_naira then
    raise exception 'Insufficient Love Coin balance';
  end if;

  -- In-app gifting with Love Coins is 0% fee (7% was already collected on deposit)
  v_fee := 0;
  v_recipient_earnings := p_amount_naira;

  update public.wallets
  set love_coins_balance = love_coins_balance - p_amount_naira,
      updated_at = now()
  where user_id = v_sender_id;

  insert into public.gifts(
    id, checkout_attempt_id, created_at, sender_name, sender_email,
    recipient_name, recipient_email, promise_text, promise_card_style,
    message_text, emote, amount_naira, coins_spent,
    platform_fee_naira, recipient_earnings_naira,
    has_voice_note, voice_note_source, voice_note_duration_sec, voice_note_url, snapshot
  )
  values (
    p_gift_id, p_checkout_attempt_id, now(), p_sender_name, v_sender_email,
    p_recipient_name, v_clean_recipient_email, p_promise_text, p_promise_card_style,
    p_message_text, p_emote, p_amount_naira, p_amount_naira,
    v_fee, v_recipient_earnings,
    p_has_voice_note, p_voice_note_source, p_voice_note_duration_sec, p_voice_note_url, p_snapshot
  );

  insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
  values (v_sender_id, 'gift_sent', -p_amount_naira, p_gift_id || ':sender')
  on conflict (reference) do nothing;

  select id into v_recipient_id from auth.users where lower(email) = v_clean_recipient_email limit 1;
  if v_recipient_id is not null and v_recipient_id <> v_sender_id then
    insert into public.wallets(user_id, love_coins_balance, pending_withdrawable_coins_balance, updated_at)
    values (v_recipient_id, 0, v_recipient_earnings, now())
    on conflict (user_id) do update set
      pending_withdrawable_coins_balance = public.wallets.pending_withdrawable_coins_balance + v_recipient_earnings,
      updated_at = now();

    insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
    values (v_recipient_id, 'gift_pending', v_recipient_earnings, p_gift_id || ':pending')
    on conflict (reference) do nothing;
  end if;

  return jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'gift_id', p_gift_id,
    'new_love_coins_balance', v_sender_balance - p_amount_naira
  );
end;
$gift$;

revoke all on function public.send_love_coin_gift(
  text, text, text, text, text, bigint, text, text, text, text, boolean, text, integer, jsonb, text
) from public, anon;
grant execute on function public.send_love_coin_gift(
  text, text, text, text, text, bigint, text, text, text, text, boolean, text, integer, jsonb, text
) to authenticated;

-- Public storage bucket for cross-device gift voice notes
insert into storage.buckets (id, name, public)
values ('voice-notes', 'voice-notes', true)
on conflict (id) do update set public = true;

drop policy if exists "public read voice notes" on storage.objects;
create policy "public read voice notes"
  on storage.objects for select
  using (bucket_id = 'voice-notes');

drop policy if exists "allow upload voice notes" on storage.objects;
create policy "allow upload voice notes"
  on storage.objects for insert
  with check (bucket_id = 'voice-notes');


-- ===== 20261215_leaderboard_rpc.sql =====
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


-- ===== 20261215_settle_my_due_pending_earnings.sql =====
-- Allow authenticated users to trigger next-working-day settlement for their
-- own account only (auth.uid()), so settled gifts & sprays persist in
-- wallets.withdrawable_gift_coins_balance and never flip back to pending.

create or replace function public.settle_my_due_pending_earnings()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  return public.settle_due_pending_earnings(v_user_id);
end;
$$;

revoke all on function public.settle_my_due_pending_earnings() from public, anon;
grant execute on function public.settle_my_due_pending_earnings() to authenticated;


-- ===== 20261215_atomic_direct_gifts.sql =====
-- Apply after 20261128_super_admin_finance.sql. Verified Paystack payments
-- are settled once, inside one database transaction. Gift earnings are never
-- added to a recipient's spendable Love Coin balance.
create table if not exists public.direct_gift_settlements (
  reference text primary key,
  gift_id text not null unique,
  amount_naira bigint not null check (amount_naira > 0),
  credited_coins bigint not null check (credited_coins >= 0),
  fee_coins bigint not null check (fee_coins >= 0),
  gateway_fee_naira bigint not null check (gateway_fee_naira >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.gift_earnings (
  reference text primary key,
  gift_id text not null unique references public.gifts(id),
  recipient_email text not null,
  recipient_id uuid references auth.users(id) on delete restrict,
  net_coins bigint not null check (net_coins >= 0),
  created_at timestamptz not null default now(),
  available_at timestamptz not null,
  released_at timestamptz
);
-- Safe on databases where an earlier version of this migration was run.
alter table public.gift_earnings drop constraint if exists gift_earnings_reference_fkey;
create table if not exists public.account_gift_settlements (
  reference text primary key,
  gift_id text not null unique,
  sender_id uuid not null references auth.users(id) on delete restrict,
  recipient_id uuid not null references auth.users(id) on delete restrict,
  amount_coins bigint not null check (amount_coins > 0),
  created_at timestamptz not null default now()
);
alter table public.account_gift_settlements enable row level security;

create or replace function public.resolve_showmelove_recipient(p_identifier text)
returns uuid language sql stable security definer set search_path = public
as $recipient$
  select id from auth.users
  where email_confirmed_at is not null and
    (lower(email) = lower(trim(p_identifier)) or
     lower(raw_user_meta_data->>'username') = lower(trim(p_identifier)))
  order by created_at limit 1;
$recipient$;
revoke all on function public.resolve_showmelove_recipient(text)
  from public,anon,authenticated;
grant execute on function public.resolve_showmelove_recipient(text) to service_role;
create index if not exists gift_earnings_recipient_pending_idx
  on public.gift_earnings (recipient_id, available_at) where released_at is null;
create index if not exists gift_earnings_email_pending_idx
  on public.gift_earnings (lower(recipient_email), available_at) where released_at is null;

alter table public.direct_gift_settlements enable row level security;
alter table public.gift_earnings enable row level security;
drop policy if exists "recipient reads own gift earnings" on public.gift_earnings;
create policy "recipient reads own gift earnings" on public.gift_earnings
  for select to authenticated using (recipient_id = auth.uid());
grant select on public.gift_earnings to authenticated;

create or replace function public.settle_paystack_direct_gift(
  p_reference text, p_amount_naira bigint, p_gateway_fee_naira bigint,
  p_gift jsonb
) returns jsonb language plpgsql security definer set search_path = public
as $gift$
declare
  v_gift_id text := p_gift->>'id';
  v_email text := lower(trim(p_gift->>'recipient_email'));
  v_fee bigint;
  v_net bigint;
  v_existing public.direct_gift_settlements%rowtype;
  v_recipient_id uuid;
  v_local_date date;
  v_days integer;
  v_available_at timestamptz;
begin
  if p_reference is null or length(p_reference) > 150 or length(p_reference) < 4
     or v_gift_id is null or length(v_gift_id) > 150 or length(v_gift_id) < 4
     or v_email is null or v_email !~ '^[^@ ]+@[^@ ]+\.[^@ ]+$'
     or p_amount_naira is null or p_amount_naira < 1
     or p_gateway_fee_naira is null or p_gateway_fee_naira < 0
     or p_gateway_fee_naira > p_amount_naira then
    raise exception 'Invalid direct gift settlement';
  end if;
  select * into v_existing from public.direct_gift_settlements
    where reference = p_reference for update;
  if found then
    if v_existing.gift_id <> v_gift_id or v_existing.amount_naira <> p_amount_naira then
      raise exception 'Payment reference belongs to another gift';
    end if;
    return jsonb_build_object('status','succeeded','gift_id',v_gift_id,
      'credited_coins',v_existing.credited_coins,'idempotent',true);
  end if;

  v_fee := floor(p_amount_naira * 8 / 100);
  v_net := p_amount_naira - v_fee;
  select id into v_recipient_id from auth.users
    where lower(email) = v_email and email_confirmed_at is not null limit 1;
  v_local_date := (now() at time zone 'Africa/Lagos')::date;
  v_days := case extract(isodow from v_local_date)
    when 5 then 3 when 6 then 2 else 1 end;
  v_available_at := ((v_local_date + v_days) + time '09:00')
    at time zone 'Africa/Lagos';

  insert into public.direct_gift_settlements
    (reference,gift_id,amount_naira,credited_coins,fee_coins,gateway_fee_naira)
  values (p_reference,v_gift_id,p_amount_naira,v_net,v_fee,p_gateway_fee_naira);
  insert into public.gifts
    (id,checkout_attempt_id,sender_name,sender_email,recipient_name,recipient_email,
     promise_text,message_text,emote,amount_naira,coins_spent,platform_fee_naira,
     recipient_earnings_naira,has_voice_note,voice_note_source,
     voice_note_duration_sec,voice_note_url,snapshot)
  values
    (v_gift_id,p_reference,coalesce(p_gift->>'sender_name','A Friend'),
     p_gift->>'sender_email',coalesce(p_gift->>'recipient_name','You'),v_email,
     coalesce(p_gift->>'promise_text','Showing you love'),p_gift->>'message_text',
     p_gift->>'emote',p_amount_naira,p_amount_naira,v_fee,v_net,
     coalesce((p_gift->>'has_voice_note')::boolean,false),
     coalesce(p_gift->>'voice_note_source','none'),
     nullif(p_gift->>'voice_note_duration_sec','')::integer,
     p_gift->>'voice_note_url',p_gift->'snapshot');
  insert into public.gift_earnings
    (reference,gift_id,recipient_email,recipient_id,net_coins,available_at)
  values (p_reference,v_gift_id,v_email,v_recipient_id,v_net,v_available_at);
  if v_recipient_id is not null then
    insert into public.wallets(user_id,love_coins_balance,pending_withdrawable_coins_balance)
      values(v_recipient_id,0,v_net)
      on conflict (user_id) do update set
        pending_withdrawable_coins_balance = public.wallets.pending_withdrawable_coins_balance + v_net,
        updated_at = now();
    insert into public.wallet_transactions(user_id,kind,coins_delta,reference)
      values(v_recipient_id,'gift_pending',v_net,p_reference || ':pending');
  end if;
  insert into public.platform_fee_transactions
    (source,category,reference,coins,gross_fee_coins,gateway_fee_naira,net_profit_naira)
  values ('guest_gift','guest_gift',p_reference,v_fee,v_fee,p_gateway_fee_naira,
    v_fee-p_gateway_fee_naira);
  return jsonb_build_object('status','succeeded','gift_id',v_gift_id,
    'credited_coins',v_net,'idempotent',false);
end;
$gift$;
revoke all on function public.settle_paystack_direct_gift(text,bigint,bigint,jsonb)
  from public,anon,authenticated;
grant execute on function public.settle_paystack_direct_gift(text,bigint,bigint,jsonb)
  to service_role;

create or replace function public.settle_account_gift(
  p_reference text, p_sender_id uuid, p_recipient_id uuid,
  p_amount_coins bigint, p_gift jsonb
) returns jsonb language plpgsql security definer set search_path = public
as $account_gift$
declare
  v_gift_id text := p_gift->>'id';
  v_email text;
  v_existing public.account_gift_settlements%rowtype;
  v_local_date date;
  v_days integer;
  v_available_at timestamptz;
begin
  if p_sender_id is null or p_recipient_id is null or p_sender_id = p_recipient_id
     or p_reference is null or length(p_reference) not between 8 and 150
     or v_gift_id is null or length(v_gift_id) not between 8 and 150
     or p_amount_coins is null or p_amount_coins < 1 or p_amount_coins > 10000000 then
    raise exception 'Invalid account gift';
  end if;
  select lower(email) into v_email from auth.users
    where id = p_recipient_id and email_confirmed_at is not null;
  if v_email is null then raise exception 'Verified recipient required'; end if;
  select * into v_existing from public.account_gift_settlements
    where reference = p_reference for update;
  if found then
    if v_existing.sender_id <> p_sender_id or v_existing.recipient_id <> p_recipient_id
       or v_existing.amount_coins <> p_amount_coins or v_existing.gift_id <> v_gift_id then
      raise exception 'Gift reference already used';
    end if;
    return jsonb_build_object('status','succeeded','gift_id',v_gift_id,'idempotent',true);
  end if;
  update public.wallets set love_coins_balance = love_coins_balance - p_amount_coins,
    updated_at = now() where user_id = p_sender_id and love_coins_balance >= p_amount_coins;
  if not found then raise exception 'Insufficient Love Coin balance'; end if;
  v_local_date := (now() at time zone 'Africa/Lagos')::date;
  v_days := case extract(isodow from v_local_date)
    when 5 then 3 when 6 then 2 else 1 end;
  v_available_at := ((v_local_date + v_days) + time '09:00')
    at time zone 'Africa/Lagos';
  insert into public.account_gift_settlements
    (reference,gift_id,sender_id,recipient_id,amount_coins)
    values (p_reference,v_gift_id,p_sender_id,p_recipient_id,p_amount_coins);
  insert into public.gifts
    (id,checkout_attempt_id,sender_name,sender_email,recipient_name,recipient_email,
     promise_text,message_text,emote,amount_naira,coins_spent,platform_fee_naira,
     recipient_earnings_naira,has_voice_note,voice_note_source,
     voice_note_duration_sec,snapshot)
  values
    (v_gift_id,p_reference,coalesce(p_gift->>'sender_name','A Friend'),
     (select lower(email) from auth.users where id = p_sender_id),
     coalesce(p_gift->>'recipient_name','You'),v_email,
     coalesce(p_gift->>'promise_text','Showing you love'),p_gift->>'message_text',
     p_gift->>'emote',p_amount_coins,p_amount_coins,0,p_amount_coins,
     coalesce((p_gift->>'has_voice_note')::boolean,false),
     coalesce(p_gift->>'voice_note_source','none'),
     nullif(p_gift->>'voice_note_duration_sec','')::integer,p_gift->'snapshot');
  insert into public.gift_earnings
    (reference,gift_id,recipient_email,recipient_id,net_coins,available_at)
    values (p_reference,v_gift_id,v_email,p_recipient_id,p_amount_coins,v_available_at);
  insert into public.wallet_transactions(user_id,kind,coins_delta,reference)
    values (p_sender_id,'account_gift_sent',-p_amount_coins,p_reference || ':sender'),
      (p_recipient_id,'account_gift_pending',0,p_reference || ':pending');
  return jsonb_build_object('status','succeeded','gift_id',v_gift_id,'idempotent',false);
end;
$account_gift$;
revoke all on function public.settle_account_gift(text,uuid,uuid,bigint,jsonb)
  from public,anon,authenticated;
grant execute on function public.settle_account_gift(text,uuid,uuid,bigint,jsonb)
  to service_role;

create or replace function public.release_matured_gift_earnings()
returns integer language plpgsql security definer set search_path = public
as $release$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_row public.gift_earnings%rowtype;
  v_count integer := 0;
  v_attached_pending bigint := 0;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  select lower(email) into v_email from auth.users
    where id = v_user_id and email_confirmed_at is not null;
  if v_email is null then raise exception 'Verified email required'; end if;
  -- Attach gifts sent before the recipient created an account. This also
  -- exposes pending earnings to that recipient before the release date.
  with attached as (
    update public.gift_earnings set recipient_id = v_user_id
      where recipient_id is null and lower(recipient_email) = v_email
      returning reference,net_coins,available_at
  )
  select coalesce(sum(net_coins),0)
    into v_attached_pending from attached;
  if v_attached_pending > 0 then
    insert into public.wallets(user_id,love_coins_balance,pending_withdrawable_coins_balance)
      values(v_user_id,0,v_attached_pending)
      on conflict (user_id) do update set
        pending_withdrawable_coins_balance = public.wallets.pending_withdrawable_coins_balance + v_attached_pending,
        updated_at = now();
  end if;
  for v_row in select * from public.gift_earnings
    where released_at is null and available_at <= now()
      and (recipient_id = v_user_id or
        (recipient_id is null and lower(recipient_email) = v_email))
    order by available_at, reference for update skip locked
  loop
    insert into public.wallets(user_id,love_coins_balance,updated_at)
      values (v_user_id,0,now()) on conflict (user_id) do nothing;
    update public.wallets
      set withdrawable_gift_coins_balance = withdrawable_gift_coins_balance + v_row.net_coins,
          pending_withdrawable_coins_balance = greatest(0,pending_withdrawable_coins_balance - v_row.net_coins),
          updated_at = now() where user_id = v_user_id;
    update public.gift_earnings set recipient_id = v_user_id, released_at = now()
      where reference = v_row.reference;
    insert into public.wallet_transactions(user_id,kind,coins_delta,reference)
      values (v_user_id,'gift_available',v_row.net_coins,v_row.reference || ':available');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$release$;
revoke all on function public.release_matured_gift_earnings() from public,anon;
grant execute on function public.release_matured_gift_earnings() to authenticated;

create or replace function public.get_pending_earnings_totals()
returns jsonb language plpgsql stable security definer set search_path = public
as $pending$
declare
  v_user_id uuid := auth.uid();
  v_spray bigint;
  v_gift bigint;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  select coalesce(sum(net_coins),0) into v_spray from public.spray_earnings
    where recipient_id = v_user_id and released_at is null;
  select coalesce(sum(net_coins),0) into v_gift from public.gift_earnings
    where recipient_id = v_user_id and released_at is null;
  return jsonb_build_object('spray_coins',v_spray,'gift_coins',v_gift);
end;
$pending$;
revoke all on function public.get_pending_earnings_totals() from public,anon;
grant execute on function public.get_pending_earnings_totals() to authenticated;

-- Preserve the verified gateway charge even if a small payment has a net loss.
create or replace function public.settle_paystack_funding(
  p_reference text,
  p_user_id uuid,
  p_amount_naira bigint,
  p_gateway_fee_naira bigint default 0
) returns jsonb
language plpgsql
security definer
set search_path = public
as $finance$
declare
  v_credit bigint;
  v_platform_fee bigint;
  v_existing public.payment_events%rowtype;
begin
  if p_reference is null or length(p_reference) < 4 or length(p_reference) > 150
     or p_user_id is null then
    raise exception 'Invalid funding reference or user';
  end if;
  if p_amount_naira < 100 or p_amount_naira > 500000 then
    raise exception 'Funding amount outside allowed range';
  end if;
  if p_gateway_fee_naira < 0 or p_gateway_fee_naira > p_amount_naira then
    raise exception 'Invalid payment gateway fee';
  end if;

  select * into v_existing from public.payment_events where reference = p_reference for update;
  if found and (v_existing.user_id <> p_user_id or v_existing.amount_naira <> p_amount_naira) then
    raise exception 'Payment reference belongs to another funding attempt';
  end if;
  if found and v_existing.status = 'succeeded' then
    return jsonb_build_object('status', 'succeeded', 'credited_coins', v_existing.credited_coins, 'idempotent', true);
  end if;

  v_platform_fee := floor(p_amount_naira * 0.07);
  v_credit := p_amount_naira - v_platform_fee;

  insert into public.payment_events(reference, user_id, amount_naira, credited_coins, fee_coins, gateway_fee_naira, status, settled_at)
  values (p_reference, p_user_id, p_amount_naira, v_credit, v_platform_fee, p_gateway_fee_naira, 'succeeded', now())
  on conflict (reference) do update set
    user_id = excluded.user_id,
    amount_naira = excluded.amount_naira,
    credited_coins = excluded.credited_coins,
    fee_coins = excluded.fee_coins,
    gateway_fee_naira = excluded.gateway_fee_naira,
    status = 'succeeded',
    settled_at = now();

  insert into public.wallets(user_id, love_coins_balance, updated_at)
  values (p_user_id, v_credit, now())
  on conflict (user_id) do update
    set love_coins_balance = public.wallets.love_coins_balance + v_credit,
        updated_at = now();

  insert into public.wallet_transactions(user_id, kind, coins_delta, reference)
  values (p_user_id, 'paystack_funding', v_credit, p_reference)
  on conflict (reference) do nothing;

  insert into public.platform_fee_transactions(
    source, category, reference, coins, gross_fee_coins, gateway_fee_naira, net_profit_naira
  )
  values (
    'wallet_funding', 'coin_funding', p_reference, v_platform_fee, v_platform_fee,
    p_gateway_fee_naira, v_platform_fee - p_gateway_fee_naira
  )
  on conflict (reference) do nothing;

  return jsonb_build_object(
    'status', 'succeeded',
    'credited_coins', v_credit,
    'platform_fee_coins', v_platform_fee,
    'gateway_fee_naira', p_gateway_fee_naira,
    'idempotent', false
  );
end;
$finance$;

revoke all on function public.settle_paystack_funding(text, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.settle_paystack_funding(text, uuid, bigint, bigint) to service_role;


-- ===== 20261215_spray_visibility_11am.sql =====
-- Apply after 20261207_pending_spray_earnings.sql and
-- 20261215_atomic_direct_gifts.sql. Existing released earnings are untouched.
-- Future gifts and sprays mature at 11:00 Africa/Lagos on the next weekday.
drop policy if exists "sender reads own spray earnings" on public.spray_earnings;
create policy "sender reads own spray earnings" on public.spray_earnings
  for select to authenticated using (sender_id = auth.uid());

update public.spray_earnings
set available_at = (((available_at at time zone 'Africa/Lagos')::date + time '11:00')
  at time zone 'Africa/Lagos')
where released_at is null;
update public.gift_earnings
set available_at = (((available_at at time zone 'Africa/Lagos')::date + time '11:00')
  at time zone 'Africa/Lagos')
where released_at is null;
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
  if p_gross_coins < 1 or p_gross_coins > 500000 then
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
  v_available_at := ((v_local_date + v_days) + time '11:00') at time zone 'Africa/Lagos';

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

create or replace function public.settle_paystack_direct_gift(
  p_reference text, p_amount_naira bigint, p_gateway_fee_naira bigint,
  p_gift jsonb
) returns jsonb language plpgsql security definer set search_path = public
as $gift$
declare
  v_gift_id text := p_gift->>'id';
  v_email text := lower(trim(p_gift->>'recipient_email'));
  v_fee bigint;
  v_net bigint;
  v_existing public.direct_gift_settlements%rowtype;
  v_recipient_id uuid;
  v_local_date date;
  v_days integer;
  v_available_at timestamptz;
begin
  if p_reference is null or length(p_reference) > 150 or length(p_reference) < 4
     or v_gift_id is null or length(v_gift_id) > 150 or length(v_gift_id) < 4
     or v_email is null or v_email !~ '^[^@ ]+@[^@ ]+\.[^@ ]+$'
     or p_amount_naira is null or p_amount_naira < 1
     or p_gateway_fee_naira is null or p_gateway_fee_naira < 0
     or p_gateway_fee_naira > p_amount_naira then
    raise exception 'Invalid direct gift settlement';
  end if;
  select * into v_existing from public.direct_gift_settlements
    where reference = p_reference for update;
  if found then
    if v_existing.gift_id <> v_gift_id or v_existing.amount_naira <> p_amount_naira then
      raise exception 'Payment reference belongs to another gift';
    end if;
    return jsonb_build_object('status','succeeded','gift_id',v_gift_id,
      'credited_coins',v_existing.credited_coins,'idempotent',true);
  end if;

  v_fee := floor(p_amount_naira * 8 / 100);
  v_net := p_amount_naira - v_fee;
  select id into v_recipient_id from auth.users
    where lower(email) = v_email and email_confirmed_at is not null limit 1;
  v_local_date := (now() at time zone 'Africa/Lagos')::date;
  v_days := case extract(isodow from v_local_date)
    when 5 then 3 when 6 then 2 else 1 end;
  v_available_at := ((v_local_date + v_days) + time '11:00')
    at time zone 'Africa/Lagos';

  insert into public.direct_gift_settlements
    (reference,gift_id,amount_naira,credited_coins,fee_coins,gateway_fee_naira)
  values (p_reference,v_gift_id,p_amount_naira,v_net,v_fee,p_gateway_fee_naira);
  insert into public.gifts
    (id,checkout_attempt_id,sender_name,sender_email,recipient_name,recipient_email,
     promise_text,message_text,emote,amount_naira,coins_spent,platform_fee_naira,
     recipient_earnings_naira,has_voice_note,voice_note_source,
     voice_note_duration_sec,snapshot)
  values
    (v_gift_id,p_reference,coalesce(p_gift->>'sender_name','A Friend'),
     p_gift->>'sender_email',coalesce(p_gift->>'recipient_name','You'),v_email,
     coalesce(p_gift->>'promise_text','Showing you love'),p_gift->>'message_text',
     p_gift->>'emote',p_amount_naira,p_amount_naira,v_fee,v_net,
     coalesce((p_gift->>'has_voice_note')::boolean,false),
     coalesce(p_gift->>'voice_note_source','none'),
     nullif(p_gift->>'voice_note_duration_sec','')::integer,p_gift->'snapshot');
  insert into public.gift_earnings
    (reference,gift_id,recipient_email,recipient_id,net_coins,available_at)
  values (p_reference,v_gift_id,v_email,v_recipient_id,v_net,v_available_at);
  insert into public.platform_fee_transactions
    (source,category,reference,coins,gross_fee_coins,gateway_fee_naira,net_profit_naira)
  values ('guest_gift','guest_gift',p_reference,v_fee,v_fee,p_gateway_fee_naira,
    v_fee-p_gateway_fee_naira);
  return jsonb_build_object('status','succeeded','gift_id',v_gift_id,
    'credited_coins',v_net,'idempotent',false);
end;
$gift$;

create or replace function public.settle_account_gift(
  p_reference text, p_sender_id uuid, p_recipient_id uuid,
  p_amount_coins bigint, p_gift jsonb
) returns jsonb language plpgsql security definer set search_path = public
as $account_gift$
declare
  v_gift_id text := p_gift->>'id';
  v_email text;
  v_existing public.account_gift_settlements%rowtype;
  v_local_date date;
  v_days integer;
  v_available_at timestamptz;
begin
  if p_sender_id is null or p_recipient_id is null or p_sender_id = p_recipient_id
     or p_reference is null or length(p_reference) not between 8 and 150
     or v_gift_id is null or length(v_gift_id) not between 8 and 150
     or p_amount_coins is null or p_amount_coins < 1 or p_amount_coins > 10000000 then
    raise exception 'Invalid account gift';
  end if;
  select lower(email) into v_email from auth.users
    where id = p_recipient_id and email_confirmed_at is not null;
  if v_email is null then raise exception 'Verified recipient required'; end if;
  select * into v_existing from public.account_gift_settlements
    where reference = p_reference for update;
  if found then
    if v_existing.sender_id <> p_sender_id or v_existing.recipient_id <> p_recipient_id
       or v_existing.amount_coins <> p_amount_coins or v_existing.gift_id <> v_gift_id then
      raise exception 'Gift reference already used';
    end if;
    return jsonb_build_object('status','succeeded','gift_id',v_gift_id,'idempotent',true);
  end if;
  update public.wallets set love_coins_balance = love_coins_balance - p_amount_coins,
    updated_at = now() where user_id = p_sender_id and love_coins_balance >= p_amount_coins;
  if not found then raise exception 'Insufficient Love Coin balance'; end if;
  v_local_date := (now() at time zone 'Africa/Lagos')::date;
  v_days := case extract(isodow from v_local_date)
    when 5 then 3 when 6 then 2 else 1 end;
  v_available_at := ((v_local_date + v_days) + time '11:00')
    at time zone 'Africa/Lagos';
  insert into public.account_gift_settlements
    (reference,gift_id,sender_id,recipient_id,amount_coins)
    values (p_reference,v_gift_id,p_sender_id,p_recipient_id,p_amount_coins);
  insert into public.gifts
    (id,checkout_attempt_id,sender_name,sender_email,recipient_name,recipient_email,
     promise_text,message_text,emote,amount_naira,coins_spent,platform_fee_naira,
     recipient_earnings_naira,has_voice_note,voice_note_source,
     voice_note_duration_sec,snapshot)
  values
    (v_gift_id,p_reference,coalesce(p_gift->>'sender_name','A Friend'),
     (select lower(email) from auth.users where id = p_sender_id),
     coalesce(p_gift->>'recipient_name','You'),v_email,
     coalesce(p_gift->>'promise_text','Showing you love'),p_gift->>'message_text',
     p_gift->>'emote',p_amount_coins,p_amount_coins,0,p_amount_coins,
     coalesce((p_gift->>'has_voice_note')::boolean,false),
     coalesce(p_gift->>'voice_note_source','none'),
     nullif(p_gift->>'voice_note_duration_sec','')::integer,p_gift->'snapshot');
  insert into public.gift_earnings
    (reference,gift_id,recipient_email,recipient_id,net_coins,available_at)
    values (p_reference,v_gift_id,v_email,p_recipient_id,p_amount_coins,v_available_at);
  insert into public.wallet_transactions(user_id,kind,coins_delta,reference)
    values (p_sender_id,'account_gift_sent',-p_amount_coins,p_reference || ':sender'),
      (p_recipient_id,'account_gift_pending',0,p_reference || ':pending');
  return jsonb_build_object('status','succeeded','gift_id',v_gift_id,'idempotent',false);
end;
$account_gift$;


-- ===== 20261215_secure_user_withdrawals.sql =====
-- Apply after 20261128_super_admin_finance.sql. User withdrawal balances
-- are reserved and settled only through service-role database functions.
create table if not exists public.user_withdrawals (
  reference text primary key,
  user_id uuid not null references auth.users(id) on delete restrict,
  amount_coins bigint not null check (amount_coins between 100 and 2000000),
  bank_code text not null,
  bank_name text not null,
  account_number text not null,
  account_name text not null,
  recipient_code text not null,
  transfer_code text,
  status text not null default 'reserved'
    check (status in ('reserved','submitted','approval_required','paid','failed','reversed')),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  settled_at timestamptz
);
create index if not exists user_withdrawals_user_created_idx
  on public.user_withdrawals(user_id, created_at desc);
alter table public.user_withdrawals enable row level security;
drop policy if exists "user reads own withdrawals" on public.user_withdrawals;
create policy "user reads own withdrawals" on public.user_withdrawals
  for select to authenticated using (user_id = auth.uid());
grant select on public.user_withdrawals to authenticated;
revoke insert,update,delete on public.user_withdrawals from anon,authenticated;

create or replace function public.reserve_user_withdrawal(
  p_reference text,p_user_id uuid,p_amount_coins bigint,p_bank_code text,
  p_bank_name text,p_account_number text,p_account_name text,p_recipient_code text
) returns jsonb language plpgsql security definer set search_path = public
as $reserve$
declare v_existing public.user_withdrawals%rowtype;
begin
  if p_user_id is null or p_reference !~ '^wd_[a-z0-9]{32}$'
     or p_amount_coins is null or p_amount_coins not between 100 and 2000000
     or p_bank_code !~ '^[0-9]{2,6}$' or p_account_number !~ '^[0-9]{10}$'
     or length(trim(coalesce(p_account_name,''))) < 3
     or length(coalesce(p_bank_name,'')) > 100
     or p_recipient_code !~ '^RCP_[A-Za-z0-9]+$' then
    raise exception 'Invalid withdrawal request';
  end if;
  select * into v_existing from public.user_withdrawals
    where reference = p_reference for update;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.amount_coins <> p_amount_coins then
      raise exception 'Withdrawal reference already used';
    end if;
    return jsonb_build_object('status',v_existing.status,'idempotent',true);
  end if;
  update public.wallets
    set withdrawable_gift_coins_balance = withdrawable_gift_coins_balance-p_amount_coins,
        reserved_withdrawable_gift_coins_balance = reserved_withdrawable_gift_coins_balance+p_amount_coins,
        updated_at = now()
    where user_id = p_user_id and withdrawable_gift_coins_balance >= p_amount_coins;
  if not found then raise exception 'Insufficient withdrawable balance'; end if;
  insert into public.user_withdrawals(reference,user_id,amount_coins,bank_code,
    bank_name,account_number,account_name,recipient_code)
  values(p_reference,p_user_id,p_amount_coins,p_bank_code,trim(p_bank_name),
    p_account_number,trim(p_account_name),p_recipient_code);
  insert into public.wallet_transactions(user_id,kind,coins_delta,reference)
  values(p_user_id,'withdrawal_reserved',-p_amount_coins,p_reference || ':reserved');
  return jsonb_build_object('status','reserved','idempotent',false);
end;
$reserve$;
revoke all on function public.reserve_user_withdrawal(text,uuid,bigint,text,text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.reserve_user_withdrawal(text,uuid,bigint,text,text,text,text,text)
  to service_role;

create or replace function public.update_user_withdrawal(
  p_reference text,p_status text,p_transfer_code text default null,
  p_failure_reason text default null
) returns jsonb language plpgsql security definer set search_path = public
as $settle$
declare v_row public.user_withdrawals%rowtype;
begin
  if p_status not in ('submitted','approval_required','paid','failed','reversed') then
    raise exception 'Invalid withdrawal status';
  end if;
  select * into v_row from public.user_withdrawals
    where reference = p_reference for update;
  if not found then raise exception 'Unknown withdrawal reference'; end if;
  if v_row.status = p_status then
    return jsonb_build_object('status',v_row.status,'idempotent',true);
  end if;
  if v_row.status in ('failed','reversed') then
    raise exception 'Withdrawal already returned to user';
  end if;
  if v_row.status = 'paid' and p_status = 'failed' then
    raise exception 'A confirmed payout cannot be marked failed';
  end if;
  if p_status in ('submitted','approval_required') then
    if v_row.status = 'paid' then raise exception 'Paid withdrawal cannot return to pending'; end if;
    update public.user_withdrawals set status = p_status,
      transfer_code = coalesce(p_transfer_code,transfer_code),updated_at = now()
      where reference = p_reference;
  elsif p_status = 'paid' then
    update public.wallets
      set reserved_withdrawable_gift_coins_balance = reserved_withdrawable_gift_coins_balance-v_row.amount_coins,
          updated_at = now() where user_id = v_row.user_id
          and reserved_withdrawable_gift_coins_balance >= v_row.amount_coins;
    if not found then raise exception 'Withdrawal reserve missing'; end if;
    update public.user_withdrawals set status = 'paid',
      transfer_code = coalesce(p_transfer_code,transfer_code),settled_at = now(),updated_at = now()
      where reference = p_reference;
    insert into public.wallet_transactions(user_id,kind,coins_delta,reference)
      values(v_row.user_id,'withdrawal_paid',0,p_reference || ':paid');
  else
    update public.wallets
      set reserved_withdrawable_gift_coins_balance =
            reserved_withdrawable_gift_coins_balance-
              case when v_row.status = 'paid' then 0 else v_row.amount_coins end,
          withdrawable_gift_coins_balance = withdrawable_gift_coins_balance+v_row.amount_coins,
          updated_at = now() where user_id = v_row.user_id
          and reserved_withdrawable_gift_coins_balance >=
            case when v_row.status = 'paid' then 0 else v_row.amount_coins end;
    if not found then raise exception 'Withdrawal reserve missing'; end if;
    update public.user_withdrawals set status = p_status,
      failure_reason = left(coalesce(p_failure_reason,'Transfer could not be completed'),300),
      settled_at = now(),updated_at = now() where reference = p_reference;
    insert into public.wallet_transactions(user_id,kind,coins_delta,reference)
      values(v_row.user_id,'withdrawal_returned',v_row.amount_coins,p_reference || ':returned');
  end if;
  return jsonb_build_object('status',p_status,'idempotent',false);
end;
$settle$;
revoke all on function public.update_user_withdrawal(text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.update_user_withdrawal(text,text,text,text)
  to service_role;


-- ===== 20261216_reconcile_pending_ledgers.sql =====
-- Run after 20261209_pending_next_working_day_settlement.sql and
-- 20261215_atomic_direct_gifts.sql. Legacy pending entries and the new
-- gift_earnings ledger must never credit the same gift twice.
create or replace function public.settle_due_pending_earnings(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $settle$
declare
  v_user_email text;
  v_spray_total bigint := 0;
  v_gift_total bigint := 0;
  v_total_settled bigint := 0;
begin
  if p_user_id is null then raise exception 'User required'; end if;
  select lower(email) into v_user_email from auth.users where id = p_user_id;
  perform 1 from public.wallets where user_id = p_user_id for update;

  with due_sprays as (
    update public.wallet_transactions
      set settled_at = now()
      where user_id = p_user_id and kind like 'spray_received_%'
        and settled_at is null
        and public.next_working_day_at(created_at) <= now()
      returning coins_delta
  )
  select coalesce(sum(coins_delta),0) into v_spray_total from due_sprays;

  if v_user_email is not null then
    with due_gifts as (
      update public.gifts g
        set settled_to_wallet_at = now()
        where lower(g.recipient_email) = v_user_email
          and g.settled_to_wallet_at is null
          and public.next_working_day_at(g.created_at) <= now()
          and not exists (select 1 from public.direct_gift_settlements d
            where d.gift_id = g.id)
          and not exists (select 1 from public.account_gift_settlements a
            where a.gift_id = g.id)
          and not exists (select 1 from public.payment_events p
            where p.reference = g.checkout_attempt_id and p.status = 'succeeded')
        returning g.recipient_earnings_naira
    )
    select coalesce(sum(recipient_earnings_naira),0) into v_gift_total from due_gifts;
  end if;

  v_total_settled := v_spray_total + v_gift_total;
  if v_total_settled > 0 then
    insert into public.wallets(user_id,withdrawable_gift_coins_balance,
      pending_withdrawable_coins_balance,updated_at)
      values(p_user_id,v_total_settled,0,now())
      on conflict (user_id) do update set
        pending_withdrawable_coins_balance = greatest(0,
          public.wallets.pending_withdrawable_coins_balance - v_total_settled),
        withdrawable_gift_coins_balance =
          public.wallets.withdrawable_gift_coins_balance + v_total_settled,
        updated_at = now();
  end if;
  return jsonb_build_object('settled_sprays',v_spray_total,
    'settled_gifts',v_gift_total,'total_settled',v_total_settled);
end;
$settle$;
revoke all on function public.settle_due_pending_earnings(uuid)
  from public,anon,authenticated;
grant execute on function public.settle_due_pending_earnings(uuid) to service_role;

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

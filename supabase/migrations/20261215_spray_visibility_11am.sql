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

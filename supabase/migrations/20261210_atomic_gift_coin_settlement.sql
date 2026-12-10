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

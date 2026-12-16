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

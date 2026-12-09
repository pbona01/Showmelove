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

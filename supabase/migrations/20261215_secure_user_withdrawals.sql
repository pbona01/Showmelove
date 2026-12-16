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

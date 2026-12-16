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

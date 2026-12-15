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

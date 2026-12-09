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

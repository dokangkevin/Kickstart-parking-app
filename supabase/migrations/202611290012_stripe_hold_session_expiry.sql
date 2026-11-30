-- Keeps a reservation hold (and its capacity) alive for as long as its Stripe Checkout session can still be paid,
-- so a payment completed just before session expiry cannot arrive after the hold has lapsed.
create or replace function public.extend_hold_to_session_expiry(p_hold uuid,p_session_expires timestamptz) returns void
language sql security definer set search_path=public as $$
 update public.reservation_holds set expires_at=greatest(expires_at,p_session_expires+interval '2 minutes'),updated_at=now()
 where id=p_hold and status in('pending','checkout_created')
$$;
revoke all on function public.extend_hold_to_session_expiry(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.extend_hold_to_session_expiry(uuid,timestamptz) to service_role;

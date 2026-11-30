-- P0 fix: these demo-era functions create or cancel reservations with a caller-supplied payment id and no Stripe
-- verification. Connected mode confirms reservations only through the signature-verified Stripe webhook
-- (service_role) and cancels only through /api/stripe/refund, so direct client access is removed.
revoke execute on function public.create_reservation_atomic(uuid,uuid,timestamptz,timestamptz,text,text,integer,text) from public,anon,authenticated;
revoke execute on function public.cancel_reservation_atomic(uuid) from public,anon,authenticated;

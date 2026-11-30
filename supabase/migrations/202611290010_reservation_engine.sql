-- Atomic reservation capacity, expiring holds, extensions, and private permits.

-- The original equality only described deposit payments. A fully paid booking has
-- no remaining balance, and a paid extension increases the immutable gross price
-- without changing the original commitment deposit. Keep strict bounds while
-- allowing both valid states.
do $$
declare v_constraint record;
begin
 for v_constraint in
  select conname
  from pg_constraint
  where conrelid='public.reservations'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%gross_cents%deposit_cents%remaining_cents%'
 loop
  execute format('alter table public.reservations drop constraint %I',v_constraint.conname);
 end loop;
end$$;
alter table public.reservations
  drop constraint if exists reservations_payment_amount_bounds,
  add constraint reservations_payment_amount_bounds check(
    gross_cents>0 and deposit_cents>=0 and deposit_cents<=gross_cents
    and remaining_cents>=0 and remaining_cents<=gross_cents
  );

alter table public.reservations
  add column if not exists permit_code uuid not null default gen_random_uuid();
create unique index if not exists reservations_permit_code_unique
  on public.reservations(permit_code);

alter table public.reservation_holds
  add column if not exists reservation_id uuid references public.reservations(id),
  add column if not exists hold_kind text not null default 'initial'
    check(hold_kind in('initial','extension'));

drop index if exists public.reservation_holds_idempotency_unique;
create unique index if not exists reservation_holds_driver_idempotency_unique
  on public.reservation_holds(driver_id,idempotency_key);
create unique index if not exists reservation_holds_active_extension_unique
  on public.reservation_holds(reservation_id)
  where hold_kind='extension' and status in('pending','checkout_created');

grant select(permit_code) on public.reservations to authenticated;
grant select(reservation_id,hold_kind) on public.reservation_holds to authenticated;

create or replace function public.overlaps_business_hours(
  p_lot uuid,p_start timestamptz,p_end timestamptz
) returns boolean language sql stable security definer set search_path=public as $$
 select case when p_start is null or p_end is null or p_end<=p_start then true else exists(
  select 1
  from public.parking_lots l
  cross join lateral generate_series(
    -1,
    (p_end at time zone l.timezone)::date-(p_start at time zone l.timezone)::date
  ) as day_offset(value)
  cross join lateral (
    select (p_start at time zone l.timezone)::date+day_offset.value as local_day
  ) d
  left join public.special_operating_hours s
    on s.lot_id=l.id and s.local_date=d.local_day
  left join public.operating_hours h
    on h.lot_id=l.id and h.weekday=extract(dow from d.local_day)::smallint
  cross join lateral (
    select
      case when s.id is not null then s.opens_at else h.opens_at end opens_at,
      case when s.id is not null then s.closes_at else h.closes_at end closes_at,
      case when s.id is not null then s.is_closed else coalesce(h.is_closed,true) end is_closed
  ) schedule
  where l.id=p_lot
    and not schedule.is_closed
    and schedule.opens_at is not null and schedule.closes_at is not null
    and tstzrange(p_start,p_end,'[)') && tstzrange(
      (d.local_day+schedule.opens_at) at time zone l.timezone,
      (d.local_day+schedule.closes_at+
        case when schedule.closes_at<=schedule.opens_at then interval '1 day' else interval '0' end
      ) at time zone l.timezone,
      '[)'
    )
 ) end
$$;
revoke all on function public.overlaps_business_hours(uuid,timestamptz,timestamptz) from public;

create or replace function public.reservation_peak_usage(
  p_lot uuid,p_start timestamptz,p_end timestamptz,
  p_exclude_hold uuid default null,p_exclude_reservation uuid default null
) returns integer language sql stable security definer set search_path=public as $$
 select coalesce(max(used),0)::integer from (
  select sum(delta) over(order by at,delta rows unbounded preceding) used
  from (
    select greatest(r.starts_at,p_start) at,1 delta
    from public.reservations r
    where r.lot_id=p_lot and r.status in('confirmed','active')
      and r.id is distinct from p_exclude_reservation
      and r.starts_at<p_end and r.ends_at>p_start
    union all
    select least(r.ends_at,p_end),-1
    from public.reservations r
    where r.lot_id=p_lot and r.status in('confirmed','active')
      and r.id is distinct from p_exclude_reservation
      and r.starts_at<p_end and r.ends_at>p_start
    union all
    select greatest(h.starts_at,p_start),1
    from public.reservation_holds h
    where h.lot_id=p_lot and h.status in('pending','checkout_created')
      and h.expires_at>now() and h.id is distinct from p_exclude_hold
      and h.starts_at<p_end and h.ends_at>p_start
    union all
    select least(h.ends_at,p_end),-1
    from public.reservation_holds h
    where h.lot_id=p_lot and h.status in('pending','checkout_created')
      and h.expires_at>now() and h.id is distinct from p_exclude_hold
      and h.starts_at<p_end and h.ends_at>p_start
    union all
    select greatest(b.starts_at,p_start),b.spaces_blocked
    from public.availability_blocks b
    where b.lot_id=p_lot and b.starts_at<p_end and b.ends_at>p_start
    union all
    select least(b.ends_at,p_end),-b.spaces_blocked
    from public.availability_blocks b
    where b.lot_id=p_lot and b.starts_at<p_end and b.ends_at>p_start
    union all select p_start,0
  ) events
 ) sweep
$$;
revoke all on function public.reservation_peak_usage(uuid,timestamptz,timestamptz,uuid,uuid) from public;

create or replace function public.sync_reservation_state() returns void
language plpgsql security definer set search_path=public as $$
begin
 perform public.assert_marketplace_access();
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501';end if;
 update public.reservation_holds set status='expired',updated_at=now()
  where status in('pending','checkout_created') and expires_at<=now();
 update public.reservations set status='completed'
  where status in('confirmed','active') and ends_at<=now();
 update public.reservations set status='active'
  where status='confirmed' and starts_at<=now() and ends_at>now();
end$$;
revoke all on function public.sync_reservation_state() from public,anon;
grant execute on function public.sync_reservation_state() to authenticated;

create or replace function public.get_available_lots(p_start timestamptz,p_end timestamptz)
returns table(lot_id uuid,remaining integer,reason text)
language plpgsql stable security definer set search_path=public as $$
begin
 if p_start is null or p_end is null or p_end<=p_start or p_end-p_start>interval '30 days' then
  raise exception 'invalid interval';
 end if;
 return query
 select l.id,
  greatest(0,l.capacity-public.reservation_peak_usage(l.id,p_start,p_end))::integer,
  case
   when public.overlaps_business_hours(l.id,p_start,p_end) then 'This parking lot is unavailable during business hours.'
   when public.reservation_peak_usage(l.id,p_start,p_end)>=l.capacity then 'No spaces remain for the selected time.'
   else ''
  end
 from public.parking_lots l
 join public.businesses b on b.id=l.business_id
 join public.profiles owner on owner.id=b.owner_id
 where l.status='published' and b.status in('verified','published')
   and owner.account_status='active';
end$$;
revoke all on function public.get_available_lots(timestamptz,timestamptz) from public;
grant execute on function public.get_available_lots(timestamptz,timestamptz) to anon,authenticated;

create or replace function public.create_stripe_reservation_hold(
 p_lot uuid,p_vehicle uuid,p_start timestamptz,p_end timestamptz,
 p_payment_mode text,p_idempotency_key text
) returns public.reservation_holds
language plpgsql security definer set search_path=public as $$
declare v_lot public.parking_lots%rowtype;v_business public.businesses%rowtype;v_settings public.platform_settings%rowtype;v_hold public.reservation_holds%rowtype;v_gross integer;v_deposit integer;v_payment integer;v_used integer;
begin
 perform public.assert_marketplace_access();
 if auth.uid() is null or not public.has_vacante_role('driver') then raise exception 'active driver account required' using errcode='42501';end if;
 if p_start is null or p_end is null or p_end<=p_start or p_start<now()-interval '5 minutes' or p_end-p_start>interval '30 days' then raise exception 'invalid interval';end if;
 if p_payment_mode not in('deposit','full') then raise exception 'invalid payment mode';end if;
 if nullif(btrim(p_idempotency_key),'') is null then raise exception 'idempotency key required';end if;
 update public.reservation_holds set status='expired',updated_at=now() where status in('pending','checkout_created') and expires_at<=now();
 select * into v_hold from public.reservation_holds where idempotency_key=p_idempotency_key and driver_id=auth.uid();
 if found then
  if v_hold.lot_id<>p_lot or v_hold.vehicle_id<>p_vehicle or v_hold.starts_at<>p_start or v_hold.ends_at<>p_end or v_hold.payment_mode<>p_payment_mode or v_hold.hold_kind<>'initial' then raise exception 'idempotency key payload mismatch';end if;
  if v_hold.status in('expired','failed','refunded') then raise exception 'reservation hold is no longer active';end if;
  return v_hold;
 end if;
 if not exists(select 1 from public.vehicles where id=p_vehicle and driver_id=auth.uid()) then raise exception 'vehicle unavailable' using errcode='42501';end if;
 select l.* into v_lot from public.parking_lots l join public.businesses b on b.id=l.business_id join public.profiles owner on owner.id=b.owner_id where l.id=p_lot and l.status='published' and b.status in('verified','published') and owner.account_status='active' for update of l;
 if not found then raise exception 'lot unavailable';end if;
 if public.overlaps_business_hours(p_lot,p_start,p_end) then raise exception 'parking is unavailable during business operating hours';end if;
 select * into v_business from public.businesses where id=v_lot.business_id;
 if v_business.stripe_account_id is null or not v_business.stripe_charges_enabled then raise exception 'parking provider has not completed Stripe test onboarding';end if;
 v_used:=public.reservation_peak_usage(p_lot,p_start,p_end);
 if v_used>=v_lot.capacity then raise exception 'capacity unavailable';end if;
 select * into v_settings from public.platform_settings where singleton=true;
 v_gross:=round(v_lot.hourly_rate_cents*(extract(epoch from(p_end-p_start))/3600.0));
 v_deposit:=round(v_gross*v_settings.deposit_bps/10000.0);
 v_payment:=case when p_payment_mode='full' then v_gross else v_deposit end;
 if v_payment<50 then raise exception 'Stripe requires a minimum CA$0.50 charge; choose a longer stay or full payment';end if;
 insert into public.reservation_holds(driver_id,lot_id,business_id,vehicle_id,starts_at,ends_at,hourly_rate_cents,gross_cents,deposit_cents,commission_bps,payment_mode,payment_amount_cents,stripe_connected_account_id,idempotency_key,hold_kind)
 values(auth.uid(),p_lot,v_lot.business_id,p_vehicle,p_start,p_end,v_lot.hourly_rate_cents,v_gross,v_deposit,v_settings.commission_bps,p_payment_mode,v_payment,v_business.stripe_account_id,p_idempotency_key,'initial') returning * into v_hold;
 return v_hold;
end$$;
revoke all on function public.create_stripe_reservation_hold(uuid,uuid,timestamptz,timestamptz,text,text) from public;
grant execute on function public.create_stripe_reservation_hold(uuid,uuid,timestamptz,timestamptz,text,text) to authenticated;

create or replace function public.create_reservation_extension_hold(
 p_reservation uuid,p_new_end timestamptz,p_idempotency_key text
) returns public.reservation_holds
language plpgsql security definer set search_path=public as $$
declare v_res public.reservations%rowtype;v_lot public.parking_lots%rowtype;v_business public.businesses%rowtype;v_settings public.platform_settings%rowtype;v_hold public.reservation_holds%rowtype;v_amount integer;
begin
 perform public.assert_marketplace_access();
 if auth.uid() is null or not public.has_vacante_role('driver') then raise exception 'active driver account required' using errcode='42501';end if;
 if nullif(btrim(p_idempotency_key),'') is null then raise exception 'idempotency key required';end if;
 update public.reservation_holds set status='expired',updated_at=now() where status in('pending','checkout_created') and expires_at<=now();
 select * into v_hold from public.reservation_holds where idempotency_key=p_idempotency_key and driver_id=auth.uid();
 if found then
  if v_hold.reservation_id<>p_reservation or v_hold.ends_at<>p_new_end or v_hold.hold_kind<>'extension' then raise exception 'idempotency key payload mismatch';end if;
  if v_hold.status in('expired','failed','refunded') then raise exception 'extension hold is no longer active';end if;
  return v_hold;
 end if;
 select * into v_res from public.reservations where id=p_reservation and driver_id=auth.uid() for update;
 if not found or v_res.status not in('confirmed','active') then raise exception 'reservation unavailable';end if;
 if p_new_end is null or p_new_end<=v_res.ends_at or p_new_end-v_res.ends_at>interval '24 hours' or p_new_end-v_res.starts_at>interval '30 days' then raise exception 'invalid extension interval';end if;
 if exists(select 1 from public.reservation_holds where reservation_id=v_res.id and hold_kind='extension' and status in('pending','checkout_created')) then raise exception 'an extension checkout is already active';end if;
 select l.* into v_lot from public.parking_lots l join public.businesses b on b.id=l.business_id join public.profiles owner on owner.id=b.owner_id where l.id=v_res.lot_id and l.status='published' and b.status in('verified','published') and owner.account_status='active' for update of l;
 if not found then raise exception 'lot unavailable';end if;
 if public.overlaps_business_hours(v_res.lot_id,v_res.ends_at,p_new_end) then raise exception 'extension overlaps business operating hours';end if;
 if public.reservation_peak_usage(v_res.lot_id,v_res.ends_at,p_new_end)>=v_lot.capacity then raise exception 'capacity unavailable for extension';end if;
 select * into v_business from public.businesses where id=v_lot.business_id;
 if v_business.stripe_account_id is null or not v_business.stripe_charges_enabled then raise exception 'parking provider has not completed Stripe test onboarding';end if;
 select * into v_settings from public.platform_settings where singleton=true;
 v_amount:=round(v_res.hourly_rate_cents*(extract(epoch from(p_new_end-v_res.ends_at))/3600.0));
 if v_amount<50 then raise exception 'extension charge is below Stripe minimum';end if;
 insert into public.reservation_holds(driver_id,lot_id,business_id,vehicle_id,reservation_id,starts_at,ends_at,hourly_rate_cents,gross_cents,deposit_cents,commission_bps,payment_mode,payment_amount_cents,stripe_connected_account_id,idempotency_key,hold_kind)
 values(auth.uid(),v_res.lot_id,v_lot.business_id,v_res.vehicle_id,v_res.id,v_res.ends_at,p_new_end,v_res.hourly_rate_cents,v_amount,v_amount,v_settings.commission_bps,'full',v_amount,v_business.stripe_account_id,p_idempotency_key,'extension') returning * into v_hold;
 return v_hold;
end$$;
revoke all on function public.create_reservation_extension_hold(uuid,timestamptz,text) from public,anon;
grant execute on function public.create_reservation_extension_hold(uuid,timestamptz,text) to authenticated;

create or replace function public.confirm_stripe_reservation(
 p_session text,p_payment_intent text,p_charge text,p_transfer text,p_amount integer,p_currency text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_hold public.reservation_holds%rowtype;v_lot public.parking_lots%rowtype;v_id uuid;v_existing uuid;v_commission integer;v_earnings integer;
begin
 perform set_config('vacante.verified_stripe_webhook','on',true);
 select id into v_existing from public.reservations where stripe_checkout_session_id=p_session;if found then return v_existing;end if;
 select * into v_hold from public.reservation_holds where stripe_checkout_session_id=p_session for update;
 if not found or v_hold.status not in('checkout_created','pending') or v_hold.hold_kind<>'initial' then raise exception 'checkout hold unavailable';end if;
 if v_hold.expires_at<=now() then raise exception 'checkout hold expired';end if;
 if nullif(p_payment_intent,'') is null or p_amount<>v_hold.payment_amount_cents or lower(p_currency)<>v_hold.currency then raise exception 'Stripe payment does not match locked quote';end if;
 select l.* into v_lot from public.parking_lots l join public.businesses b on b.id=l.business_id join public.profiles owner on owner.id=b.owner_id where l.id=v_hold.lot_id and l.status='published' and b.status in('verified','published') and owner.account_status='active' for update of l;
 if not found then raise exception 'lot unavailable';end if;
 if public.overlaps_business_hours(v_hold.lot_id,v_hold.starts_at,v_hold.ends_at) then raise exception 'parking is unavailable during business operating hours';end if;
 if public.reservation_peak_usage(v_hold.lot_id,v_hold.starts_at,v_hold.ends_at,v_hold.id)>=v_lot.capacity then raise exception 'capacity unavailable after payment';end if;
 v_id:=gen_random_uuid();v_commission:=round(v_hold.gross_cents*v_hold.commission_bps/10000.0);v_earnings:=v_hold.gross_cents-v_commission;
 insert into public.reservations(id,reference,driver_id,lot_id,vehicle_id,starts_at,ends_at,status,hourly_rate_cents,gross_cents,deposit_cents,remaining_cents,commission_cents,business_earnings_cents,payment_mode,payment_status,payment_intent_id,idempotency_key,stripe_checkout_session_id,stripe_transfer_id)
 values(v_id,'VAC-'||upper(substr(replace(v_id::text,'-',''),1,8)),v_hold.driver_id,v_hold.lot_id,v_hold.vehicle_id,v_hold.starts_at,v_hold.ends_at,'confirmed',v_hold.hourly_rate_cents,v_hold.gross_cents,v_hold.deposit_cents,case when v_hold.payment_mode='full' then 0 else v_hold.gross_cents-v_hold.deposit_cents end,v_commission,v_earnings,v_hold.payment_mode,case when v_hold.payment_mode='full' then 'paid' else 'deposit_paid' end,p_payment_intent,v_hold.idempotency_key,p_session,p_transfer);
 insert into public.stripe_transactions(reservation_id,hold_id,driver_id,business_id,kind,status,amount_cents,commission_bps,platform_commission_cents,business_earnings_cents,stripe_checkout_session_id,stripe_payment_intent_id,stripe_charge_id,stripe_transfer_id)
 values(v_id,v_hold.id,v_hold.driver_id,v_hold.business_id,'payment','succeeded',p_amount,v_hold.commission_bps,round(p_amount*v_hold.commission_bps/10000.0),p_amount-round(p_amount*v_hold.commission_bps/10000.0),p_session,p_payment_intent,p_charge,p_transfer);
 update public.reservation_holds set status='completed',updated_at=now() where id=v_hold.id;
 return v_id;
end$$;
revoke all on function public.confirm_stripe_reservation(text,text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.confirm_stripe_reservation(text,text,text,text,integer,text) to service_role;

create or replace function public.confirm_stripe_extension(
 p_session text,p_payment_intent text,p_charge text,p_transfer text,p_amount integer,p_currency text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_hold public.reservation_holds%rowtype;v_res public.reservations%rowtype;v_lot public.parking_lots%rowtype;v_existing uuid;v_commission integer;v_earnings integer;
begin
 perform set_config('vacante.verified_stripe_webhook','on',true);
 select reservation_id into v_existing from public.stripe_transactions where stripe_checkout_session_id=p_session and kind='adjustment';if found then return v_existing;end if;
 select * into v_hold from public.reservation_holds where stripe_checkout_session_id=p_session for update;
 if not found or v_hold.status not in('checkout_created','pending') or v_hold.hold_kind<>'extension' then raise exception 'extension hold unavailable';end if;
 if v_hold.expires_at<=now() then raise exception 'extension hold expired';end if;
 if nullif(p_payment_intent,'') is null or p_amount<>v_hold.payment_amount_cents or lower(p_currency)<>v_hold.currency then raise exception 'Stripe extension payment does not match locked quote';end if;
 select * into v_res from public.reservations where id=v_hold.reservation_id for update;
 if not found or v_res.status not in('confirmed','active') or v_res.ends_at<>v_hold.starts_at then raise exception 'reservation changed while extension was pending';end if;
 select l.* into v_lot from public.parking_lots l join public.businesses b on b.id=l.business_id join public.profiles owner on owner.id=b.owner_id where l.id=v_res.lot_id and l.status='published' and b.status in('verified','published') and owner.account_status='active' for update of l;
 if not found then raise exception 'lot unavailable';end if;
 if public.overlaps_business_hours(v_res.lot_id,v_hold.starts_at,v_hold.ends_at) then raise exception 'extension overlaps business operating hours';end if;
 if public.reservation_peak_usage(v_res.lot_id,v_hold.starts_at,v_hold.ends_at,v_hold.id)>=v_lot.capacity then raise exception 'capacity unavailable for extension';end if;
 v_commission:=round(v_hold.gross_cents*v_hold.commission_bps/10000.0);v_earnings:=v_hold.gross_cents-v_commission;
 update public.reservations set ends_at=v_hold.ends_at,gross_cents=gross_cents+v_hold.gross_cents,commission_cents=commission_cents+v_commission,business_earnings_cents=business_earnings_cents+v_earnings,stripe_transfer_id=coalesce(p_transfer,stripe_transfer_id) where id=v_res.id;
 insert into public.stripe_transactions(reservation_id,hold_id,driver_id,business_id,kind,status,amount_cents,commission_bps,platform_commission_cents,business_earnings_cents,stripe_checkout_session_id,stripe_payment_intent_id,stripe_charge_id,stripe_transfer_id,metadata)
 values(v_res.id,v_hold.id,v_hold.driver_id,v_hold.business_id,'adjustment','succeeded',p_amount,v_hold.commission_bps,v_commission,v_earnings,p_session,p_payment_intent,p_charge,p_transfer,jsonb_build_object('purpose','extension','previous_end',v_hold.starts_at,'new_end',v_hold.ends_at));
 update public.reservation_holds set status='completed',updated_at=now() where id=v_hold.id;
 return v_res.id;
end$$;
revoke all on function public.confirm_stripe_extension(text,text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.confirm_stripe_extension(text,text,text,text,integer,text) to service_role;

create or replace function public.create_reservation_atomic(
 p_lot uuid,p_vehicle uuid,p_start timestamptz,p_end timestamptz,p_payment_mode text,p_payment_id text,p_payment_amount integer,p_idempotency_key text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_lot public.parking_lots%rowtype;v_rate integer;v_gross integer;v_deposit integer;v_commission integer;v_remaining integer;v_commission_bps integer;v_deposit_bps integer;v_id uuid:=gen_random_uuid();v_existing uuid;
begin
 perform public.assert_marketplace_access();
 if auth.uid() is null or not public.has_vacante_role('driver') then raise exception 'active driver account required';end if;
 if p_lot is null or p_vehicle is null or p_start is null or p_end is null or p_end<=p_start or p_start<now()-interval '5 minutes' or p_end-p_start>interval '30 days' then raise exception 'invalid interval';end if;
 if p_payment_amount is null or p_payment_amount<=0 or nullif(btrim(p_payment_id),'') is null or nullif(btrim(p_idempotency_key),'') is null then raise exception 'invalid payment details';end if;
 if p_payment_mode not in('deposit','full') then raise exception 'invalid payment mode';end if;
 select id into v_existing from public.reservations where idempotency_key=p_idempotency_key and driver_id=auth.uid();if found then return v_existing;end if;
 if not exists(select 1 from public.vehicles where id=p_vehicle and driver_id=auth.uid()) then raise exception 'vehicle unavailable';end if;
 select l.* into v_lot from public.parking_lots l join public.businesses b on b.id=l.business_id join public.profiles owner on owner.id=b.owner_id where l.id=p_lot and l.status='published' and b.status in('verified','published') and owner.account_status='active' for update of l;
 if not found then raise exception 'lot unavailable';end if;
 select id into v_existing from public.reservations where idempotency_key=p_idempotency_key and driver_id=auth.uid();if found then return v_existing;end if;
 if public.overlaps_business_hours(p_lot,p_start,p_end) then raise exception 'business hours unavailable';end if;
 if public.reservation_peak_usage(p_lot,p_start,p_end)>=v_lot.capacity then raise exception 'capacity unavailable';end if;
 v_rate:=v_lot.hourly_rate_cents;select commission_bps,deposit_bps into v_commission_bps,v_deposit_bps from public.platform_settings where singleton=true;
 v_gross:=round(v_rate*(extract(epoch from(p_end-p_start))/3600.0));v_deposit:=round(v_gross*v_deposit_bps/10000.0);v_commission:=round(v_gross*v_commission_bps/10000.0);v_remaining:=v_gross-v_deposit;
 if p_payment_amount<>(case when p_payment_mode='full' then v_gross else v_deposit end) then raise exception 'payment amount mismatch';end if;
 insert into public.reservations(id,reference,driver_id,lot_id,vehicle_id,starts_at,ends_at,status,hourly_rate_cents,gross_cents,deposit_cents,remaining_cents,commission_cents,business_earnings_cents,payment_mode,payment_status,payment_intent_id,idempotency_key)
 values(v_id,'VAC-'||upper(substr(replace(v_id::text,'-',''),1,8)),auth.uid(),p_lot,p_vehicle,p_start,p_end,'confirmed',v_rate,v_gross,v_deposit,v_remaining,v_commission,v_gross-v_commission,p_payment_mode,case when p_payment_mode='full' then 'paid' else 'deposit_paid' end,p_payment_id,p_idempotency_key);
 insert into public.simulated_payments(reservation_id,kind,status,amount_cents,provider_id,idempotency_key) values(v_id,p_payment_mode,'succeeded',p_payment_amount,p_payment_id,p_idempotency_key);
 return v_id;
end$$;
revoke all on function public.create_reservation_atomic(uuid,uuid,timestamptz,timestamptz,text,text,integer,text) from public;
grant execute on function public.create_reservation_atomic(uuid,uuid,timestamptz,timestamptz,text,text,integer,text) to authenticated;

create or replace function public.cancel_reservation_atomic(p_reservation uuid)
returns integer language plpgsql security definer set search_path=public as $$
declare v_res public.reservations%rowtype;v_paid integer;v_refund integer;
begin
 perform public.assert_marketplace_access();
 if auth.uid() is null then raise exception 'authentication required';end if;
 select * into v_res from public.reservations where id=p_reservation and driver_id=auth.uid() for update;
 if not found then raise exception 'reservation unavailable';end if;
 if v_res.status='cancelled' then return v_res.refunded_cents;end if;
 if v_res.status not in('confirmed','active','pending') then raise exception 'reservation cannot be cancelled';end if;
 v_paid:=case when v_res.payment_mode='full' then v_res.gross_cents else v_res.deposit_cents end;
 v_refund:=case when v_res.starts_at-now()>=interval '2 hours' then v_paid else 0 end;
 update public.reservations set status='cancelled',refunded_cents=v_refund,payment_status=case when v_refund>0 then 'refunded' else 'cancelled_no_refund' end where id=p_reservation;
 if v_refund>0 then insert into public.simulated_payments(reservation_id,kind,status,amount_cents,provider_id,idempotency_key) values(p_reservation,'refund','succeeded',-v_refund,'refund-'||p_reservation,'refund-'||p_reservation) on conflict(idempotency_key) where idempotency_key is not null do nothing;end if;
 return v_refund;
end$$;
revoke all on function public.cancel_reservation_atomic(uuid) from public;
grant execute on function public.cancel_reservation_atomic(uuid) to authenticated;

do $$begin alter publication supabase_realtime add table public.reservation_holds;exception when duplicate_object then null;end$$;

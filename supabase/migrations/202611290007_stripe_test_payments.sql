-- Stripe test-mode marketplace payments. Browser roles can read only their own
-- financial records and cannot insert, update, or delete them.

alter table public.businesses add column if not exists stripe_account_id text;
alter table public.businesses add column if not exists stripe_account_status text not null default 'not_connected';
alter table public.businesses add column if not exists stripe_details_submitted boolean not null default false;
alter table public.businesses add column if not exists stripe_charges_enabled boolean not null default false;
alter table public.businesses add column if not exists stripe_payouts_enabled boolean not null default false;
create unique index if not exists businesses_stripe_account_unique on public.businesses(stripe_account_id) where stripe_account_id is not null;

alter table public.reservations add column if not exists stripe_checkout_session_id text;
alter table public.reservations add column if not exists stripe_transfer_id text;
create unique index if not exists reservations_stripe_checkout_unique on public.reservations(stripe_checkout_session_id) where stripe_checkout_session_id is not null;

create table if not exists public.reservation_holds(
 id uuid primary key default gen_random_uuid(),
 driver_id uuid not null references public.profiles(id),
 lot_id uuid not null references public.parking_lots(id),
 business_id uuid not null references public.businesses(id),
 vehicle_id uuid not null references public.vehicles(id),
 starts_at timestamptz not null,
 ends_at timestamptz not null,
 hourly_rate_cents integer not null check(hourly_rate_cents>0),
 gross_cents integer not null check(gross_cents>0),
 deposit_cents integer not null check(deposit_cents>0),
 commission_bps integer not null check(commission_bps between 0 and 10000),
 payment_mode text not null check(payment_mode in('deposit','full')),
 payment_amount_cents integer not null check(payment_amount_cents>0),
 currency text not null default 'cad' check(currency='cad'),
 stripe_connected_account_id text not null,
 stripe_checkout_session_id text,
 idempotency_key text not null,
 status text not null default 'pending' check(status in('pending','checkout_created','completed','expired','failed','refunded')),
 expires_at timestamptz not null default(now()+interval '30 minutes'),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check(ends_at>starts_at)
);
create unique index if not exists reservation_holds_idempotency_unique on public.reservation_holds(idempotency_key);
create unique index if not exists reservation_holds_checkout_unique on public.reservation_holds(stripe_checkout_session_id) where stripe_checkout_session_id is not null;
create index if not exists reservation_holds_availability_idx on public.reservation_holds(lot_id,starts_at,ends_at,status,expires_at);

create table if not exists public.stripe_transactions(
 id uuid primary key default gen_random_uuid(),
 reservation_id uuid references public.reservations(id),
 hold_id uuid references public.reservation_holds(id),
 driver_id uuid not null references public.profiles(id),
 business_id uuid not null references public.businesses(id),
 kind text not null check(kind in('payment','balance','refund','transfer','payout','adjustment')),
 status text not null,
 amount_cents integer not null,
 currency text not null default 'cad' check(currency='cad'),
 commission_bps integer not null check(commission_bps between 0 and 10000),
 platform_commission_cents integer not null default 0,
 business_earnings_cents integer not null default 0,
 stripe_checkout_session_id text,
 stripe_payment_intent_id text,
 stripe_charge_id text,
 stripe_transfer_id text,
 stripe_refund_id text,
 stripe_payout_id text,
 environment text not null default 'test' check(environment='test'),
 metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create unique index if not exists stripe_transactions_checkout_kind_unique on public.stripe_transactions(stripe_checkout_session_id,kind) where stripe_checkout_session_id is not null;
create unique index if not exists stripe_transactions_payment_kind_unique on public.stripe_transactions(stripe_payment_intent_id,kind) where stripe_payment_intent_id is not null;
create unique index if not exists stripe_transactions_refund_unique on public.stripe_transactions(stripe_refund_id) where stripe_refund_id is not null;
create unique index if not exists stripe_transactions_payout_unique on public.stripe_transactions(stripe_payout_id) where stripe_payout_id is not null;
create index if not exists stripe_transactions_reservation_idx on public.stripe_transactions(reservation_id,created_at desc);
create index if not exists stripe_transactions_business_idx on public.stripe_transactions(business_id,created_at desc);

create table if not exists public.stripe_webhook_events(
 event_id text primary key,
 event_type text not null,
 livemode boolean not null check(livemode=false),
 status text not null check(status in('processing','processed','failed')),
 error_message text,
 created_at timestamptz not null default now(),
 processed_at timestamptz
);

alter table public.reservation_holds enable row level security;
alter table public.stripe_transactions enable row level security;
alter table public.stripe_webhook_events enable row level security;

create policy "drivers see own holds" on public.reservation_holds for select to authenticated using(driver_id=auth.uid() or public.is_admin());
create policy "financial participants read transactions" on public.stripe_transactions for select to authenticated using(
 driver_id=auth.uid() or public.is_admin() or exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid())
);
create policy "admins read webhook audit" on public.stripe_webhook_events for select to authenticated using(public.is_admin());

-- Private launch remains an AND gate on the new marketplace tables.
create policy "private launch gate" on public.reservation_holds as restrictive for all to anon,authenticated using(public.marketplace_access_allowed()) with check(public.marketplace_access_allowed());
create policy "private launch gate" on public.stripe_transactions as restrictive for all to anon,authenticated using(public.marketplace_access_allowed()) with check(public.marketplace_access_allowed());
create policy "private launch gate" on public.stripe_webhook_events as restrictive for all to anon,authenticated using(public.marketplace_access_allowed()) with check(public.marketplace_access_allowed());

revoke all on public.reservation_holds,public.stripe_transactions,public.stripe_webhook_events from anon,authenticated;
grant select on public.reservation_holds,public.stripe_transactions to authenticated;
grant select on public.stripe_webhook_events to authenticated;
grant select(stripe_account_id,stripe_account_status,stripe_details_submitted,stripe_charges_enabled,stripe_payouts_enabled) on public.businesses to authenticated;

-- The signature-verified webhook RPCs are allowed to write while launch mode
-- is private. The marker can only affect writes inside this transaction and
-- the RPCs that set it are executable solely by service_role.
create or replace function public.enforce_private_launch_write()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if current_setting('vacante.verified_stripe_webhook',true) is distinct from 'on' then perform public.assert_marketplace_access();end if;
 return case when tg_op='DELETE' then old else new end;
end$$;
revoke all on function public.enforce_private_launch_write() from public;

drop policy if exists "owners read pricing history" on public.pricing_history;
create policy "owners read pricing history" on public.pricing_history for select to authenticated using(public.is_admin() or exists(select 1 from public.parking_lots l join public.businesses b on b.id=l.business_id where l.id=lot_id and b.owner_id=auth.uid()));
drop policy if exists "owners record pricing history" on public.pricing_history;
create policy "owners record pricing history" on public.pricing_history for insert to authenticated with check(public.is_admin() or exists(select 1 from public.parking_lots l join public.businesses b on b.id=l.business_id where l.id=lot_id and b.owner_id=auth.uid()));
grant select,insert on public.pricing_history to authenticated;

create or replace function public.create_stripe_reservation_hold(
 p_lot uuid,p_vehicle uuid,p_start timestamptz,p_end timestamptz,p_payment_mode text,p_idempotency_key text
) returns public.reservation_holds
language plpgsql security definer set search_path=public as $$
declare v_lot public.parking_lots%rowtype;v_business public.businesses%rowtype;v_settings public.platform_settings%rowtype;v_hold public.reservation_holds%rowtype;v_gross integer;v_deposit integer;v_payment integer;v_used integer;
begin
 perform public.assert_marketplace_access();
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501';end if;
 if p_end is null or p_start is null or p_end<=p_start then raise exception 'invalid interval';end if;
 if p_payment_mode not in('deposit','full') then raise exception 'invalid payment mode';end if;
 if nullif(btrim(p_idempotency_key),'') is null then raise exception 'idempotency key required';end if;
 select * into v_hold from public.reservation_holds where idempotency_key=p_idempotency_key and driver_id=auth.uid();
 if found then return v_hold;end if;
 if not exists(select 1 from public.vehicles where id=p_vehicle and driver_id=auth.uid()) then raise exception 'vehicle unavailable' using errcode='42501';end if;
 select * into v_lot from public.parking_lots where id=p_lot and status='published' for update;
 if not found then raise exception 'lot unavailable';end if;
 if public.overlaps_business_hours(p_lot,p_start,p_end) then raise exception 'parking is unavailable during business operating hours';end if;
 select * into v_business from public.businesses where id=v_lot.business_id;
 if v_business.stripe_account_id is null or not v_business.stripe_charges_enabled then raise exception 'parking provider has not completed Stripe test onboarding';end if;
 select * into v_settings from public.platform_settings where singleton=true;
 select count(*) into v_used from public.reservations where lot_id=p_lot and status in('confirmed','active') and starts_at<p_end and ends_at>p_start;
 v_used:=v_used+(select count(*) from public.reservation_holds where lot_id=p_lot and status in('pending','checkout_created') and expires_at>now() and starts_at<p_end and ends_at>p_start);
 if v_used>=v_lot.capacity then raise exception 'capacity unavailable';end if;
 v_gross:=round(v_lot.hourly_rate_cents*(extract(epoch from(p_end-p_start))/3600.0));
 v_deposit:=round(v_gross*v_settings.deposit_bps/10000.0);
 v_payment:=case when p_payment_mode='full' then v_gross else v_deposit end;
 if v_payment<50 then raise exception 'Stripe requires a minimum CA$0.50 charge; choose a longer stay or full payment';end if;
 insert into public.reservation_holds(driver_id,lot_id,business_id,vehicle_id,starts_at,ends_at,hourly_rate_cents,gross_cents,deposit_cents,commission_bps,payment_mode,payment_amount_cents,stripe_connected_account_id,idempotency_key)
 values(auth.uid(),p_lot,v_lot.business_id,p_vehicle,p_start,p_end,v_lot.hourly_rate_cents,v_gross,v_deposit,v_settings.commission_bps,p_payment_mode,v_payment,v_business.stripe_account_id,p_idempotency_key) returning * into v_hold;
 return v_hold;
end$$;
revoke all on function public.create_stripe_reservation_hold(uuid,uuid,timestamptz,timestamptz,text,text) from public;
grant execute on function public.create_stripe_reservation_hold(uuid,uuid,timestamptz,timestamptz,text,text) to authenticated;

create or replace function public.attach_stripe_checkout(p_hold uuid,p_session text)
returns void language plpgsql security definer set search_path=public as $$
begin
 update public.reservation_holds set stripe_checkout_session_id=p_session,status='checkout_created',updated_at=now()
 where id=p_hold and driver_id=auth.uid() and status='pending';
 if not found then raise exception 'reservation hold unavailable';end if;
end$$;
revoke all on function public.attach_stripe_checkout(uuid,text) from public;
grant execute on function public.attach_stripe_checkout(uuid,text) to authenticated;

create or replace function public.confirm_stripe_reservation(
 p_session text,p_payment_intent text,p_charge text,p_transfer text,p_amount integer,p_currency text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_hold public.reservation_holds%rowtype;v_id uuid;v_existing uuid;v_commission integer;v_earnings integer;
begin
 perform set_config('vacante.verified_stripe_webhook','on',true);
 select id into v_existing from public.reservations where stripe_checkout_session_id=p_session;
 if found then return v_existing;end if;
 select * into v_hold from public.reservation_holds where stripe_checkout_session_id=p_session for update;
 if not found or v_hold.status not in('checkout_created','pending') then raise exception 'checkout hold unavailable';end if;
 if v_hold.expires_at<now() then raise exception 'checkout hold expired';end if;
 if p_amount<>v_hold.payment_amount_cents or lower(p_currency)<>v_hold.currency then raise exception 'Stripe payment does not match locked quote';end if;
 perform 1 from public.parking_lots where id=v_hold.lot_id for update;
 if (select count(*) from public.reservations where lot_id=v_hold.lot_id and status in('confirmed','active') and starts_at<v_hold.ends_at and ends_at>v_hold.starts_at)>=(select capacity from public.parking_lots where id=v_hold.lot_id) then raise exception 'capacity unavailable after payment';end if;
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

create or replace function public.confirm_stripe_balance(
 p_reservation uuid,p_session text,p_payment_intent text,p_charge text,p_transfer text,p_amount integer,p_currency text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_res public.reservations%rowtype;v_business uuid;v_bps integer;v_existing uuid;
begin
 perform set_config('vacante.verified_stripe_webhook','on',true);
 select reservation_id into v_existing from public.stripe_transactions where stripe_checkout_session_id=p_session and kind='balance';
 if found then return v_existing;end if;
 select * into v_res from public.reservations where id=p_reservation for update;
 if not found or v_res.status not in('confirmed','active') then raise exception 'reservation unavailable';end if;
 if lower(p_currency)<>'cad' or p_amount<>v_res.remaining_cents or p_amount<=0 then raise exception 'balance payment does not match reservation';end if;
 select l.business_id into v_business from public.parking_lots l where l.id=v_res.lot_id;
 v_bps:=case when v_res.gross_cents>0 then round(v_res.commission_cents*10000.0/v_res.gross_cents) else 0 end;
 insert into public.stripe_transactions(reservation_id,driver_id,business_id,kind,status,amount_cents,commission_bps,platform_commission_cents,business_earnings_cents,stripe_checkout_session_id,stripe_payment_intent_id,stripe_charge_id,stripe_transfer_id)
 values(v_res.id,v_res.driver_id,v_business,'balance','succeeded',p_amount,v_bps,round(p_amount*v_bps/10000.0),p_amount-round(p_amount*v_bps/10000.0),p_session,p_payment_intent,p_charge,p_transfer);
 update public.reservations set remaining_cents=0,payment_status='paid',stripe_transfer_id=coalesce(p_transfer,stripe_transfer_id) where id=v_res.id;
 return v_res.id;
end$$;
revoke all on function public.confirm_stripe_balance(uuid,text,text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.confirm_stripe_balance(uuid,text,text,text,text,integer,text) to service_role;

create or replace function public.expire_stripe_hold(p_session text,p_status text default 'expired') returns void
language sql security definer set search_path=public as $$update public.reservation_holds set status=case when p_status='failed' then 'failed' else 'expired' end,updated_at=now() where stripe_checkout_session_id=p_session and status in('pending','checkout_created')$$;
revoke all on function public.expire_stripe_hold(text,text) from public,anon,authenticated;
grant execute on function public.expire_stripe_hold(text,text) to service_role;

grant select,insert,update on public.reservation_holds,public.stripe_transactions,public.stripe_webhook_events to service_role;
grant select,update on public.businesses,public.reservations to service_role;

do $$begin alter publication supabase_realtime add table public.stripe_transactions;exception when duplicate_object then null;end$$;

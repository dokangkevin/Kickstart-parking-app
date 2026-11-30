-- Connected-mode hardening: complete RLS, storage, realtime and atomic booking/payment ledger.
alter table public.parking_lots add column if not exists category text not null default 'Commercial parking';
alter table public.parking_lots add column if not exists neighborhood text not null default 'Vancouver';
alter table public.parking_lots add column if not exists lighting boolean not null default true;
alter table public.parking_lots add column if not exists coordinates_verified boolean not null default false;
alter table public.parking_lots add column if not exists previous_rate_cents integer;
create table if not exists public.parking_lot_private_access(lot_id uuid primary key references public.parking_lots on delete cascade,instructions text not null default '',updated_at timestamptz not null default now());
insert into public.parking_lot_private_access(lot_id,instructions) select id,coalesce(private_instructions,'') from public.parking_lots where private_instructions is not null on conflict(lot_id) do nothing;
alter table public.parking_lots drop column if exists private_instructions;
alter table public.parking_lot_private_access enable row level security;
alter table public.parking_photos drop constraint if exists parking_photos_category_check;
alter table public.parking_photos add constraint parking_photos_category_check check(category in ('entrance','overview','lot_overview','spaces','individual_spaces','gate','signage','covered','lighting','accessible','street','surroundings','additional','other'));
alter table public.platform_settings add column if not exists deposit_bps integer not null default 2000 check(deposit_bps between 0 and 10000);
alter table public.operating_hours drop constraint if exists operating_hours_valid_interval;
alter table public.operating_hours add constraint operating_hours_valid_interval check(is_closed or (opens_at is not null and closes_at is not null and closes_at > opens_at));
alter table public.special_operating_hours drop constraint if exists special_operating_hours_valid_interval;
alter table public.special_operating_hours add constraint special_operating_hours_valid_interval check(is_closed or (opens_at is not null and closes_at is not null and closes_at > opens_at));

alter table public.reservations add column if not exists payment_mode text not null default 'deposit' check(payment_mode in ('deposit','full'));
alter table public.reservations add column if not exists payment_status text not null default 'pending';
alter table public.reservations add column if not exists payment_intent_id text;
alter table public.reservations add column if not exists price_locked_at timestamptz not null default now();
alter table public.reservations add column if not exists refunded_cents integer not null default 0 check(refunded_cents >= 0);
alter table public.reservations add column if not exists idempotency_key text;
create unique index if not exists reservations_idempotency_unique on public.reservations(idempotency_key) where idempotency_key is not null;

alter table public.simulated_payments add column if not exists provider_id text;
alter table public.simulated_payments add column if not exists idempotency_key text;
alter table public.simulated_payments alter column reservation_id drop not null;
alter table public.simulated_payments add column if not exists user_id uuid references public.profiles on delete cascade;
alter table public.simulated_payments drop constraint if exists simulated_payments_subject_check;
alter table public.simulated_payments add constraint simulated_payments_subject_check check(reservation_id is not null or user_id is not null);
create unique index if not exists simulated_payments_idempotency_unique on public.simulated_payments(idempotency_key) where idempotency_key is not null;
create unique index if not exists simulated_payments_provider_id_unique on public.simulated_payments(provider_id) where provider_id is not null;

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.profiles where id=auth.uid() and role='admin' and account_status='active')
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon,authenticated;

create or replace function public.owns_business(p_business uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.businesses where id=p_business and owner_id=auth.uid())
$$;
revoke all on function public.owns_business(uuid) from public;
grant execute on function public.owns_business(uuid) to authenticated;

create or replace function public.set_own_role(p_role public.user_role) returns void language plpgsql security definer set search_path=public as $$
begin
 if p_role='admin' then raise exception 'administrator roles cannot be self-assigned'; end if;
 update public.profiles set role=p_role,updated_at=now() where id=auth.uid();
end$$;
revoke all on function public.set_own_role(public.user_role) from public;
grant execute on function public.set_own_role(public.user_role) to authenticated;

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into public.profiles(id,role,full_name,email,email_verified,first_name,last_name,auth_provider,external_subject_id,onboarding_complete)
 values(new.id,'driver',coalesce(new.raw_user_meta_data->>'full_name',new.email),new.email,coalesce((new.email_confirmed_at is not null),false),new.raw_user_meta_data->>'first_name',new.raw_user_meta_data->>'last_name','supabase',new.id::text,false)
 on conflict(id) do nothing;
 return new;
end$$;
revoke all on function public.handle_new_user() from public;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create or replace function public.protect_business_verification() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then
   new.owner_id:=old.owner_id;
   new.status:=old.status;
 end if;
 return new;
end$$;
revoke all on function public.protect_business_verification() from public;
drop trigger if exists businesses_protect_verification on public.businesses;
create trigger businesses_protect_verification before update on public.businesses for each row execute function public.protect_business_verification();

create or replace function public.protect_lot_verification() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then
   new.business_id:=old.business_id;
   new.status:=old.status;
   new.coordinates_verified:=old.coordinates_verified;
 end if;
 return new;
end$$;
revoke all on function public.protect_lot_verification() from public;
drop trigger if exists parking_lots_protect_verification on public.parking_lots;
create trigger parking_lots_protect_verification before update on public.parking_lots for each row execute function public.protect_lot_verification();

create or replace function public.protect_document_verification() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then
   new.business_id:=old.business_id;
   new.verification_status:=old.verification_status;
   new.administrator_feedback:=old.administrator_feedback;
 end if;
 return new;
end$$;
revoke all on function public.protect_document_verification() from public;
drop trigger if exists business_documents_protect_verification on public.business_documents;
create trigger business_documents_protect_verification before update on public.business_documents for each row execute function public.protect_document_verification();

create or replace function public.protect_review_identity() returns trigger language plpgsql security definer set search_path=public as $$
begin
 new.reservation_id:=old.reservation_id;
 new.driver_id:=old.driver_id;
 new.lot_id:=old.lot_id;
 if not public.is_admin() then
   new.moderation_status:=old.moderation_status;
   new.moderation_reason:=old.moderation_reason;
 end if;
 return new;
end$$;
revoke all on function public.protect_review_identity() from public;
drop trigger if exists reviews_protect_identity on public.reviews;
create trigger reviews_protect_identity before update on public.reviews for each row execute function public.protect_review_identity();

create or replace function public.protect_response_identity() returns trigger language plpgsql security definer set search_path=public as $$
begin
 new.review_id:=old.review_id;
 new.business_id:=old.business_id;
 if not public.is_admin() then new.moderation_status:=old.moderation_status;end if;
 return new;
end$$;
revoke all on function public.protect_response_identity() from public;
drop trigger if exists business_responses_protect_identity on public.business_responses;
create trigger business_responses_protect_identity before update on public.business_responses for each row execute function public.protect_response_identity();

-- Complete table policies. Public data remains readable; private data is scoped by authenticated identity.
create policy "owners see own businesses" on public.businesses for select using(owner_id=auth.uid() or public.is_admin());
create policy "users create own businesses" on public.businesses for insert with check(owner_id=auth.uid());
create policy "owners update own businesses" on public.businesses for update using(owner_id=auth.uid() or public.is_admin()) with check(owner_id=auth.uid() or public.is_admin());
create policy "owners see own documents" on public.business_documents for select using(public.owns_business(business_id) or public.is_admin());
create policy "owners add own documents" on public.business_documents for insert with check(public.owns_business(business_id));
create policy "owners manage own documents" on public.business_documents for update using(public.owns_business(business_id) or public.is_admin());
create policy "owners see own lots" on public.parking_lots for select using(exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()) or public.is_admin());
create policy "owners create own lots" on public.parking_lots for insert with check(public.owns_business(business_id));
create policy "owners update own lots" on public.parking_lots for update using(public.owns_business(business_id) or public.is_admin()) with check(public.owns_business(business_id) or public.is_admin());
create policy "drivers create own reports" on public.support_reports for insert with check(reporter_id=auth.uid());
create policy "admins manage reports" on public.support_reports for all using(public.is_admin()) with check(public.is_admin());
create policy "drivers cancel own reservations" on public.reservations for update using(driver_id=auth.uid()) with check(driver_id=auth.uid());
create policy "admins see profiles" on public.profiles for select using(public.is_admin());
create policy "users update own profile" on public.profiles for update using(id=auth.uid()) with check(id=auth.uid());
create policy "admins update profiles" on public.profiles for update using(public.is_admin()) with check(public.is_admin());
create policy "admins moderate reviews" on public.reviews for update using(public.is_admin()) with check(public.is_admin());
create policy "owners update responses" on public.business_responses for update using(public.owns_business(business_id)) with check(public.owns_business(business_id));
create policy "admins see reports" on public.review_reports for select using(public.is_admin());
create policy "admins manage review reports" on public.review_reports for update using(public.is_admin()) with check(public.is_admin());
create policy "owners add parking photo metadata" on public.parking_photos for insert with check(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)));
create policy "owners manage parking photo metadata" on public.parking_photos for update using(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id))) with check(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)));
create policy "owners delete parking photo metadata" on public.parking_photos for delete using(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)));
create policy "authorized users read private access" on public.parking_lot_private_access for select using(public.is_admin() or exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)) or exists(select 1 from public.reservations r where r.lot_id=lot_id and r.driver_id=auth.uid() and r.status in('confirmed','active')));
create policy "owners create private access" on public.parking_lot_private_access for insert with check(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)));
create policy "owners update private access" on public.parking_lot_private_access for update using(public.is_admin() or exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id))) with check(public.is_admin() or exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)));

alter table public.operating_hours enable row level security;
alter table public.special_operating_hours enable row level security;
alter table public.availability_blocks enable row level security;
alter table public.simulated_payments enable row level security;
alter table public.platform_settings enable row level security;
create policy "public reads operating hours" on public.operating_hours for select using(exists(select 1 from public.parking_lots l where l.id=lot_id and l.status='published'));
create policy "owners manage operating hours" on public.operating_hours for all using(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id))) with check(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)));
create policy "owners manage special hours" on public.special_operating_hours for all using(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id))) with check(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)));
create policy "owners manage blocks" on public.availability_blocks for all using(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id))) with check(exists(select 1 from public.parking_lots l where l.id=lot_id and public.owns_business(l.business_id)));
create policy "users see reservation payments" on public.simulated_payments for select using(exists(select 1 from public.reservations r where r.id=reservation_id and (r.driver_id=auth.uid() or exists(select 1 from public.parking_lots l join public.businesses b on b.id=l.business_id where l.id=r.lot_id and b.owner_id=auth.uid()) or public.is_admin())));
create policy "users see own payment attempts" on public.simulated_payments for select using(user_id=auth.uid());
create policy "users record own declined attempts" on public.simulated_payments for insert with check(user_id=auth.uid() and reservation_id is null and status='declined');
create policy "public reads settings" on public.platform_settings for select using(true);
create policy "admins update settings" on public.platform_settings for update using(public.is_admin()) with check(public.is_admin());
grant usage on schema public to anon,authenticated;
grant select on public.parking_lots,public.operating_hours,public.parking_photos,public.reviews,public.review_photos,public.business_responses,public.platform_settings to anon,authenticated;
grant select,update on public.profiles to authenticated;
grant select,insert,update on public.businesses,public.business_documents to authenticated;
grant insert,update on public.parking_lots to authenticated;
grant select,insert,update,delete on public.operating_hours,public.special_operating_hours,public.availability_blocks to authenticated;
grant select,insert,update,delete on public.vehicles to authenticated;
grant select on public.reservations to authenticated;
grant select,insert,delete on public.favorites to authenticated;
grant select,insert,update on public.support_reports to authenticated;
grant insert,update,delete on public.parking_photos to authenticated;
grant insert,update on public.reviews to authenticated;
grant insert on public.review_photos to authenticated;
grant insert,update on public.business_responses to authenticated;
grant select,insert,update on public.review_reports to authenticated;
grant select,insert on public.simulated_payments to authenticated;
grant update on public.platform_settings to authenticated;
grant select,insert,update on public.parking_lot_private_access to authenticated;
revoke update,delete on public.reservations from anon,authenticated;

-- Private documents and public listing photos. Paths always start with the uploader's auth UUID.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('parking-photos','parking-photos',true,8388608,array['image/jpeg','image/png','image/webp']),
 ('business-verification','business-verification',false,8388608,array['application/pdf','image/jpeg','image/png'])
on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy "public reads parking photos" on storage.objects for select using(bucket_id='parking-photos');
create policy "owners upload parking photos" on storage.objects for insert to authenticated with check(bucket_id='parking-photos' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "owners manage parking photos" on storage.objects for update to authenticated using(bucket_id='parking-photos' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "owners delete parking photos" on storage.objects for delete to authenticated using(bucket_id='parking-photos' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "owners upload verification documents" on storage.objects for insert to authenticated with check(bucket_id='business-verification' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "owners read verification documents" on storage.objects for select to authenticated using(bucket_id='business-verification' and ((storage.foldername(name))[1]=auth.uid()::text or public.is_admin()));
create policy "owners replace verification documents" on storage.objects for update to authenticated using(bucket_id='business-verification' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "owners delete verification documents" on storage.objects for delete to authenticated using(bucket_id='business-verification' and (storage.foldername(name))[1]=auth.uid()::text);

create or replace function public.overlaps_business_hours(p_lot uuid,p_start timestamptz,p_end timestamptz)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(
   select 1
   from public.parking_lots l
   cross join lateral generate_series(
     0,
     (p_end at time zone l.timezone)::date-(p_start at time zone l.timezone)::date
   ) as day_offset(value)
   cross join lateral (
     select (p_start at time zone l.timezone)::date+day_offset.value as local_day
   ) d
   left join public.special_operating_hours s on s.lot_id=l.id and s.local_date=d.local_day
   left join public.operating_hours h on h.lot_id=l.id and h.weekday=extract(dow from d.local_day)::smallint
   where l.id=p_lot and (
     (s.id is not null and not s.is_closed and tstzrange(p_start,p_end,'[)') && tstzrange((d.local_day+s.opens_at) at time zone l.timezone,(d.local_day+s.closes_at) at time zone l.timezone,'[)'))
     or
     (s.id is null and h.id is not null and not h.is_closed and tstzrange(p_start,p_end,'[)') && tstzrange((d.local_day+h.opens_at) at time zone l.timezone,(d.local_day+h.closes_at) at time zone l.timezone,'[)'))
   )
 )
$$;
revoke all on function public.overlaps_business_hours(uuid,timestamptz,timestamptz) from public;

-- Safe public aggregate: it exposes counts, never reservation identities.
create or replace function public.get_available_lots(p_start timestamptz,p_end timestamptz)
returns table(lot_id uuid,remaining integer,reason text) language plpgsql stable security definer set search_path=public as $$
begin
 if p_start is null or p_end is null or p_end<=p_start then raise exception 'invalid interval'; end if;
 return query
 with active as (
   select l.id,l.capacity,
     coalesce((select max(occupancy)::integer from (select sum(delta) over(order by t,delta rows unbounded preceding) occupancy from (
       select greatest(r.starts_at,p_start) t,1 delta from public.reservations r where r.lot_id=l.id and r.status in('confirmed','active') and r.starts_at<p_end and r.ends_at>p_start
       union all select least(r.ends_at,p_end),-1 from public.reservations r where r.lot_id=l.id and r.status in('confirmed','active') and r.starts_at<p_end and r.ends_at>p_start
     ) events) sweep),0) occupied,
     coalesce((select sum(spaces_blocked)::integer from public.availability_blocks b where b.lot_id=l.id and b.starts_at<p_end and b.ends_at>p_start),0) blocked
   from public.parking_lots l where l.status='published'
 ), checked as (
   select a.*,public.overlaps_business_hours(a.id,p_start,p_end) business_overlap from active a
 )
 select c.id,greatest(0,c.capacity-c.occupied-c.blocked)::integer,case when c.business_overlap then 'This parking lot is unavailable during business hours.' when c.capacity-c.occupied-c.blocked<=0 then 'No spaces remain for the selected time.' else '' end from checked c;
end$$;
revoke all on function public.get_available_lots(timestamptz,timestamptz) from public;
grant execute on function public.get_available_lots(timestamptz,timestamptz) to anon,authenticated;

drop function if exists public.create_reservation_atomic(uuid,uuid,timestamptz,timestamptz,integer,integer,integer,integer);
create or replace function public.create_reservation_atomic(
 p_lot uuid,p_vehicle uuid,p_start timestamptz,p_end timestamptz,p_payment_mode text,p_payment_id text,p_payment_amount integer,p_idempotency_key text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_capacity integer;v_rate integer;v_gross integer;v_deposit integer;v_commission integer;v_remaining integer;v_peak integer;v_blocked integer;v_commission_bps integer;v_deposit_bps integer;v_id uuid:=gen_random_uuid();v_existing uuid;
begin
 if auth.uid() is null then raise exception 'authentication required';end if;
 if p_lot is null or p_vehicle is null or p_start is null or p_end is null or p_end<=p_start or p_start<now() or p_end-p_start>interval '30 days' then raise exception 'invalid interval';end if;
 if p_payment_amount is null or p_payment_amount<=0 or nullif(btrim(p_payment_id),'') is null or nullif(btrim(p_idempotency_key),'') is null then raise exception 'invalid payment details';end if;
 if p_payment_mode is null or p_payment_mode not in('deposit','full') then raise exception 'invalid payment mode';end if;
 select id into v_existing from reservations where idempotency_key=p_idempotency_key and driver_id=auth.uid();if found then return v_existing;end if;
 if not exists(select 1 from vehicles where id=p_vehicle and driver_id=auth.uid()) then raise exception 'vehicle unavailable';end if;
 select capacity,hourly_rate_cents into v_capacity,v_rate from parking_lots where id=p_lot and status='published' for update;if not found then raise exception 'lot unavailable';end if;
 select id into v_existing from reservations where idempotency_key=p_idempotency_key and driver_id=auth.uid();if found then return v_existing;end if;
 if public.overlaps_business_hours(p_lot,p_start,p_end) then raise exception 'business hours unavailable';end if;
 select coalesce(max(occupancy),0)::integer into v_peak from (select sum(delta) over(order by t,delta rows unbounded preceding) occupancy from (select greatest(starts_at,p_start)t,1 delta from reservations where lot_id=p_lot and status in('confirmed','active') and starts_at<p_end and ends_at>p_start union all select least(ends_at,p_end),-1 from reservations where lot_id=p_lot and status in('confirmed','active') and starts_at<p_end and ends_at>p_start)t)sweep;
 select coalesce(sum(spaces_blocked)::integer,0) into v_blocked from availability_blocks where lot_id=p_lot and starts_at<p_end and ends_at>p_start;
 if v_peak+v_blocked>=v_capacity then raise exception 'capacity unavailable';end if;
 select coalesce(max(commission_bps),2000),coalesce(max(deposit_bps),2000) into v_commission_bps,v_deposit_bps from platform_settings where singleton=true;
 v_gross:=round(v_rate*(extract(epoch from(p_end-p_start))/3600.0));v_deposit:=round(v_gross*v_deposit_bps/10000.0);v_commission:=round(v_gross*v_commission_bps/10000.0);v_remaining:=v_gross-v_deposit;
 if p_payment_amount <> (case when p_payment_mode='full' then v_gross else v_deposit end) then
   raise exception 'payment amount mismatch';
 end if;
 insert into reservations(id,reference,driver_id,lot_id,vehicle_id,starts_at,ends_at,status,hourly_rate_cents,gross_cents,deposit_cents,remaining_cents,commission_cents,business_earnings_cents,payment_mode,payment_status,payment_intent_id,idempotency_key)
 values(v_id,'VAC-'||upper(substr(replace(v_id::text,'-',''),1,8)),auth.uid(),p_lot,p_vehicle,p_start,p_end,'confirmed',v_rate,v_gross,v_deposit,v_remaining,v_commission,v_gross-v_commission,p_payment_mode,case when p_payment_mode='full' then 'paid' else 'deposit_paid' end,p_payment_id,p_idempotency_key);
 insert into simulated_payments(reservation_id,kind,status,amount_cents,provider_id,idempotency_key) values(v_id,p_payment_mode,'succeeded',p_payment_amount,p_payment_id,p_idempotency_key);
 return v_id;
end$$;
revoke all on function public.create_reservation_atomic(uuid,uuid,timestamptz,timestamptz,text,text,integer,text) from public;
grant execute on function public.create_reservation_atomic(uuid,uuid,timestamptz,timestamptz,text,text,integer,text) to authenticated;

create or replace function public.protect_profile_privileges() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if auth.uid()=old.id and not public.is_admin() then if new.role='admin' and old.role<>'admin' then new.role:=old.role;end if;new.account_status:=old.account_status;new.auth_provider:=old.auth_provider;new.external_subject_id:=old.external_subject_id;end if;
 return new;
end$$;
revoke all on function public.protect_profile_privileges() from public;
drop trigger if exists profiles_protect_privileges on public.profiles;
create trigger profiles_protect_privileges before update on public.profiles for each row execute function public.protect_profile_privileges();

create or replace function public.cancel_reservation_atomic(p_reservation uuid)
returns integer language plpgsql security definer set search_path=public as $$
declare v_res reservations%rowtype;v_paid integer;v_refund integer;
begin
 if auth.uid() is null then raise exception 'authentication required';end if;
 if p_reservation is null then raise exception 'reservation unavailable';end if;
 select * into v_res from reservations where id=p_reservation and driver_id=auth.uid() for update;
 if not found then raise exception 'reservation unavailable';end if;
 if v_res.status='cancelled' then return v_res.refunded_cents;end if;
 if v_res.status not in('confirmed','pending') then raise exception 'reservation cannot be cancelled';end if;
 v_paid:=case when v_res.payment_mode='full' then v_res.gross_cents else v_res.deposit_cents end;
 v_refund:=case when v_res.starts_at-now()>=interval '2 hours' then v_paid else 0 end;
 update reservations set status='cancelled',refunded_cents=v_refund,payment_status=case when v_refund>0 then 'refunded' else 'cancelled_no_refund' end where id=p_reservation;
 if v_refund>0 then insert into simulated_payments(reservation_id,kind,status,amount_cents,provider_id,idempotency_key) values(p_reservation,'refund','succeeded',-v_refund,'refund-'||p_reservation,'refund-'||p_reservation) on conflict(idempotency_key) where idempotency_key is not null do nothing;end if;
 return v_refund;
end$$;
revoke all on function public.cancel_reservation_atomic(uuid) from public;
grant execute on function public.cancel_reservation_atomic(uuid) to authenticated;

-- Realtime invalidates connected clients; RLS still controls delivered rows.
do $$
begin
 begin alter publication supabase_realtime add table public.parking_lots;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.reservations;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.reviews;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.favorites;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.businesses;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.parking_photos;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.platform_settings;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.simulated_payments;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.support_reports;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.vehicles;exception when duplicate_object then null;end;
 begin alter publication supabase_realtime add table public.parking_lot_private_access;exception when duplicate_object then null;end;
end$$;

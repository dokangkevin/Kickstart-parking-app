-- Least-privilege API grants and RLS corrections for projects created with
-- automatic API grants disabled. RLS remains enabled on every API-facing table.

alter table public.recurring_series enable row level security;
alter table public.pricing_history enable row level security;
alter table public.historical_demand enable row level security;
alter table public.comparable_prices enable row level security;
alter table public.demo_local_events enable row level security;

create or replace function public.has_vacante_role(p_role public.user_role)
returns boolean
language sql
stable
security definer
set search_path=public
as $$
  select exists(
    select 1 from public.profiles
    where id=auth.uid() and role=p_role and account_status='active'
  )
$$;

revoke all on function public.has_vacante_role(public.user_role) from public;
grant execute on function public.has_vacante_role(public.user_role) to authenticated;

create or replace function public.owns_business(p_business uuid)
returns boolean
language sql
stable
security definer
set search_path=public
as $$
  select exists(
    select 1
    from public.businesses b
    join public.profiles p on p.id=b.owner_id
    where b.id=p_business
      and b.owner_id=auth.uid()
      and p.role='business'
      and p.account_status='active'
  )
$$;

revoke all on function public.owns_business(uuid) from public;
grant execute on function public.owns_business(uuid) to authenticated;

-- Public listing access must not evaluate an owner policy that reads the
-- private businesses table. This was the source of the 42501 error.
drop policy if exists "published lots are public" on public.parking_lots;
create policy "published lots are public"
on public.parking_lots for select
to anon,authenticated
using(status='published');

drop policy if exists "owners see own lots" on public.parking_lots;
create policy "owners see own lots"
on public.parking_lots for select
to authenticated
using(public.owns_business(business_id) or public.is_admin());

drop policy if exists "owners create own lots" on public.parking_lots;
create policy "owners create own lots"
on public.parking_lots for insert
to authenticated
with check(
  public.owns_business(business_id)
  and status in ('draft','pending_verification')
);

drop policy if exists "owners update own lots" on public.parking_lots;
create policy "owners update own lots"
on public.parking_lots for update
to authenticated
using(public.owns_business(business_id) or public.is_admin())
with check(public.owns_business(business_id) or public.is_admin());

drop policy if exists "owners see own businesses" on public.businesses;
create policy "owners see own businesses"
on public.businesses for select
to authenticated
using(public.owns_business(id) or public.is_admin());

drop policy if exists "users create own businesses" on public.businesses;
create policy "users create own businesses"
on public.businesses for insert
to authenticated
with check(
  owner_id=auth.uid()
  and public.has_vacante_role('business')
  and status in ('draft','pending_verification')
);

drop policy if exists "owners update own businesses" on public.businesses;
create policy "owners update own businesses"
on public.businesses for update
to authenticated
using(public.owns_business(id) or public.is_admin())
with check(public.owns_business(id) or public.is_admin());

drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile"
on public.profiles for update
to authenticated
using(id=auth.uid() and account_status='active')
with check(id=auth.uid() and account_status='active');

drop policy if exists "drivers manage own vehicles" on public.vehicles;
create policy "drivers manage own vehicles"
on public.vehicles for all
to authenticated
using(driver_id=auth.uid() and public.has_vacante_role('driver'))
with check(driver_id=auth.uid() and public.has_vacante_role('driver'));

drop policy if exists "drivers manage favorites" on public.favorites;
create policy "drivers manage favorites"
on public.favorites for all
to authenticated
using(driver_id=auth.uid() and public.has_vacante_role('driver'))
with check(driver_id=auth.uid() and public.has_vacante_role('driver'));

drop policy if exists "drivers create own reports" on public.support_reports;
create policy "drivers create own reports"
on public.support_reports for insert
to authenticated
with check(reporter_id=auth.uid() and public.has_vacante_role('driver'));

drop policy if exists "admins manage reports" on public.support_reports;
create policy "admins manage reports"
on public.support_reports for all
to authenticated
using(public.is_admin())
with check(public.is_admin());

drop policy if exists "owners see property reservations" on public.reservations;
create policy "owners see property reservations"
on public.reservations for select
to authenticated
using(public.owns_business((select l.business_id from public.parking_lots l where l.id=lot_id)));

create policy "admins see reservations"
on public.reservations for select
to authenticated
using(public.is_admin());

drop policy if exists "drivers insert completed reservation reviews" on public.reviews;
create policy "drivers insert completed reservation reviews"
on public.reviews for insert
to authenticated
with check(
  driver_id=auth.uid()
  and public.has_vacante_role('driver')
  and exists(
    select 1 from public.reservations r
    where r.id=reservation_id
      and r.driver_id=auth.uid()
      and r.lot_id=lot_id
      and r.status='completed'
  )
);

create policy "admins see all reviews"
on public.reviews for select
to authenticated
using(public.is_admin());

create policy "reviewers add own review photos"
on public.review_photos for insert
to authenticated
with check(exists(
  select 1 from public.reviews r
  where r.id=review_id and r.driver_id=auth.uid()
));

drop policy if exists "users create review reports" on public.review_reports;
create policy "users create review reports"
on public.review_reports for insert
to authenticated
with check(
  reporter_id=auth.uid()
  and (
    public.has_vacante_role('driver')
    or public.has_vacante_role('business')
  )
);

create policy "owners see draft parking photos"
on public.parking_photos for select
to authenticated
using(exists(
  select 1 from public.parking_lots l
  where l.id=lot_id
    and (public.owns_business(l.business_id) or public.is_admin())
));

drop policy if exists "owners manage operating hours" on public.operating_hours;
create policy "owners manage operating hours"
on public.operating_hours for all
to authenticated
using(exists(
  select 1 from public.parking_lots l
  where l.id=lot_id and public.owns_business(l.business_id)
))
with check(exists(
  select 1 from public.parking_lots l
  where l.id=lot_id and public.owns_business(l.business_id)
));

-- Rebuild API privileges explicitly. RLS still determines which rows are visible.
revoke all privileges on all tables in schema public from anon,authenticated;
grant usage on schema public to anon,authenticated;

grant select on table
  public.parking_lots,
  public.operating_hours,
  public.parking_photos,
  public.reviews,
  public.review_photos,
  public.business_responses,
  public.platform_settings
to anon;

grant select on table
  public.profiles,
  public.businesses,
  public.business_documents,
  public.parking_lots,
  public.operating_hours,
  public.special_operating_hours,
  public.availability_blocks,
  public.vehicles,
  public.reservations,
  public.favorites,
  public.support_reports,
  public.parking_photos,
  public.reviews,
  public.review_photos,
  public.business_responses,
  public.review_reports,
  public.simulated_payments,
  public.platform_settings,
  public.parking_lot_private_access
to authenticated;

grant update(first_name,last_name,phone,onboarding_complete,profile_photo_path,full_name)
on public.profiles to authenticated;

grant insert(owner_id,legal_name,category,contact_email,phone,status)
on public.businesses to authenticated;
grant update(legal_name,category,contact_email,phone)
on public.businesses to authenticated;

grant insert(business_id,storage_path,document_type,file_name,file_size_bytes)
on public.business_documents to authenticated;
grant update(storage_path,document_type,file_name,file_size_bytes)
on public.business_documents to authenticated;

grant insert(
  business_id,name,address,latitude,longitude,description,capacity,
  hourly_rate_cents,min_rate_cents,max_rate_cents,covered,gated,
  accessible_verified,public_instructions,status,timezone,category,
  neighborhood,lighting,coordinates_verified,previous_rate_cents
) on public.parking_lots to authenticated;
grant update(
  name,address,latitude,longitude,description,capacity,hourly_rate_cents,
  min_rate_cents,max_rate_cents,covered,gated,accessible_verified,
  public_instructions,timezone,category,neighborhood,lighting,
  previous_rate_cents,status,coordinates_verified
) on public.parking_lots to authenticated;

grant insert(lot_id,weekday,opens_at,closes_at,is_closed)
on public.operating_hours to authenticated;
grant update(weekday,opens_at,closes_at,is_closed)
on public.operating_hours to authenticated;
grant delete on public.operating_hours to authenticated;

grant insert(lot_id,local_date,opens_at,closes_at,is_closed)
on public.special_operating_hours to authenticated;
grant update(local_date,opens_at,closes_at,is_closed)
on public.special_operating_hours to authenticated;
grant delete on public.special_operating_hours to authenticated;

grant insert(lot_id,starts_at,ends_at,spaces_blocked,reason)
on public.availability_blocks to authenticated;
grant update(starts_at,ends_at,spaces_blocked,reason)
on public.availability_blocks to authenticated;
grant delete on public.availability_blocks to authenticated;

grant insert(id,driver_id,nickname,make,model,color,plate)
on public.vehicles to authenticated;
grant update(nickname,make,model,color,plate)
on public.vehicles to authenticated;
grant delete on public.vehicles to authenticated;

grant insert(driver_id,lot_id) on public.favorites to authenticated;
grant delete on public.favorites to authenticated;

grant insert(reporter_id,reservation_id,lot_id,type,description,status)
on public.support_reports to authenticated;
grant update(status) on public.support_reports to authenticated;

grant insert(lot_id,storage_path,category,display_order,is_cover)
on public.parking_photos to authenticated;
grant update(storage_path,category,display_order,is_cover)
on public.parking_photos to authenticated;
grant delete on public.parking_photos to authenticated;

grant insert(
  reservation_id,driver_id,lot_id,overall_rating,access_rating,
  accuracy_rating,cleanliness_rating,safety_rating,value_rating,review_text
) on public.reviews to authenticated;
grant update(
  overall_rating,access_rating,accuracy_rating,cleanliness_rating,
  safety_rating,value_rating,review_text,moderation_status,moderation_reason
) on public.reviews to authenticated;

grant insert(review_id,storage_path) on public.review_photos to authenticated;

grant insert(review_id,business_id,response_text)
on public.business_responses to authenticated;
grant update(response_text,moderation_status)
on public.business_responses to authenticated;

grant insert(review_id,reporter_id,reason)
on public.review_reports to authenticated;
grant update(status,administrator_resolution)
on public.review_reports to authenticated;

grant insert(reservation_id,kind,status,amount_cents,provider_id,idempotency_key,user_id)
on public.simulated_payments to authenticated;

grant update(commission_bps,deposit_bps)
on public.platform_settings to authenticated;

grant insert(lot_id,instructions) on public.parking_lot_private_access to authenticated;
grant update(instructions,updated_at) on public.parking_lot_private_access to authenticated;

-- Reservation writes stay behind security-definer transactions.
revoke insert,update,delete on public.reservations from anon,authenticated;

-- Only the application RPC surface is callable by API roles.
revoke execute on function public.set_own_role(public.user_role) from anon,authenticated;
revoke execute on function public.overlaps_business_hours(uuid,timestamptz,timestamptz) from anon,authenticated;
revoke execute on function public.validate_review_reservation() from anon,authenticated;
grant execute on function public.is_admin() to anon,authenticated;
grant execute on function public.get_available_lots(timestamptz,timestamptz) to anon,authenticated;
grant execute on function public.create_reservation_atomic(uuid,uuid,timestamptz,timestamptz,text,text,integer,text) to authenticated;
grant execute on function public.cancel_reservation_atomic(uuid) to authenticated;

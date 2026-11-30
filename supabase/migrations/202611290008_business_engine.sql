-- Business onboarding, verification workflow, drafts, and audit history.

alter table public.businesses add column if not exists public_name text;
alter table public.businesses add column if not exists registration_number text;
alter table public.businesses add column if not exists contact_name text;
alter table public.businesses add column if not exists website text;
alter table public.businesses add column if not exists description text;
alter table public.businesses add column if not exists business_address text;
alter table public.businesses add column if not exists verification_feedback text;
alter table public.businesses add column if not exists updated_at timestamptz not null default now();

alter table public.parking_lots add column if not exists accessible_spaces integer not null default 0 check(accessible_spaces>=0 and accessible_spaces<=capacity);
alter table public.parking_lots add column if not exists height_restriction text;
alter table public.parking_lots add column if not exists vehicle_restrictions text;
alter table public.parking_lots add column if not exists parking_rules text;
alter table public.parking_lots add column if not exists dynamic_pricing_enabled boolean not null default true;
alter table public.parking_lots add column if not exists rejection_reason text;
alter table public.parking_lots add column if not exists submission_key text;
alter table public.parking_lots add column if not exists updated_at timestamptz not null default now();
create unique index if not exists parking_lots_submission_key_unique on public.parking_lots(submission_key) where submission_key is not null;

create table if not exists public.business_onboarding_drafts(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 step integer not null default 0 check(step between 0 and 5),
 draft jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now()
);

create table if not exists public.verification_audit(
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 lot_id uuid references public.parking_lots(id) on delete cascade,
 document_id uuid references public.business_documents(id) on delete cascade,
 administrator_id uuid not null references public.profiles(id),
 action text not null check(action in('document_approved','document_rejected','replacement_requested','listing_approved','listing_rejected','information_requested','listing_suspended','listing_unpublished')),
 explanation text,
 created_at timestamptz not null default now()
);
create index if not exists verification_audit_business_idx on public.verification_audit(business_id,created_at desc);

alter table public.business_onboarding_drafts enable row level security;
alter table public.verification_audit enable row level security;
create policy "users manage own onboarding draft" on public.business_onboarding_drafts for all to authenticated using(user_id=auth.uid() and public.has_vacante_role('business')) with check(user_id=auth.uid() and public.has_vacante_role('business'));
create policy "verification participants read audit" on public.verification_audit for select to authenticated using(public.is_admin() or public.owns_business(business_id));
create policy "admins add verification audit" on public.verification_audit for insert to authenticated with check(public.is_admin() and administrator_id=auth.uid());
create policy "private launch gate" on public.business_onboarding_drafts as restrictive for all to anon,authenticated using(public.marketplace_access_allowed()) with check(public.marketplace_access_allowed());
create policy "private launch gate" on public.verification_audit as restrictive for all to anon,authenticated using(public.marketplace_access_allowed()) with check(public.marketplace_access_allowed());

grant select,insert,update,delete on public.business_onboarding_drafts to authenticated;
grant select,insert on public.verification_audit to authenticated;
grant select(public_name,registration_number,contact_name,website,description,business_address,verification_feedback,updated_at) on public.businesses to authenticated;
grant update(public_name,registration_number,contact_name,website,description,business_address,verification_feedback,updated_at) on public.businesses to authenticated;
grant select(accessible_spaces,height_restriction,vehicle_restrictions,parking_rules,dynamic_pricing_enabled,rejection_reason,submission_key,updated_at) on public.parking_lots to authenticated;
grant update(accessible_spaces,height_restriction,vehicle_restrictions,parking_rules,dynamic_pricing_enabled,rejection_reason,updated_at) on public.parking_lots to authenticated;

-- A returned INSERT row no longer depends on owns_business recursively reading
-- the table being inserted. Role/active checks remain on INSERT and downstream
-- ownership helpers.
drop policy if exists "owners see own businesses" on public.businesses;
create policy "owners see own businesses" on public.businesses for select to authenticated using(owner_id=auth.uid() or public.is_admin());

-- Keep verification fields administrator-controlled during ordinary updates,
-- while allowing the narrowly scoped submission/document RPCs below to reset a
-- corrected application to pending review.
create or replace function public.protect_business_verification() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then
  new.owner_id:=old.owner_id;
  if current_setting('vacante.authorized_business_submission',true) is distinct from 'on' then new.status:=old.status;end if;
 end if;
 return new;
end$$;
revoke all on function public.protect_business_verification() from public;

create or replace function public.protect_document_verification() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then
  new.business_id:=old.business_id;
  if current_setting('vacante.authorized_document_replacement',true) is distinct from 'on' then
   new.verification_status:=old.verification_status;
   new.administrator_feedback:=old.administrator_feedback;
  end if;
 end if;
 return new;
end$$;
revoke all on function public.protect_document_verification() from public;

create or replace function public.submit_business_listing(p_submission jsonb,p_submission_key text)
returns table(business_id uuid,lot_id uuid)
language plpgsql security definer set search_path=public as $$
declare v_business uuid;v_lot uuid;v_min integer;v_max integer;v_base integer;v_hours jsonb;v_hour jsonb;
begin
 perform public.assert_marketplace_access();
 if auth.uid() is null or not public.has_vacante_role('business') then raise exception 'active business account required' using errcode='42501';end if;
 perform set_config('vacante.authorized_business_submission','on',true);
 if nullif(btrim(p_submission_key),'') is null then raise exception 'submission key required';end if;
 select l.id,l.business_id into v_lot,v_business from public.parking_lots l join public.businesses b on b.id=l.business_id where l.submission_key=p_submission_key and b.owner_id=auth.uid();
 if found then return query select v_business,v_lot;return;end if;
 if nullif(btrim(p_submission->>'legalName'),'') is null or nullif(btrim(p_submission->>'lotName'),'') is null or nullif(btrim(p_submission->>'address'),'') is null then raise exception 'required business and listing fields are missing';end if;
 if coalesce((p_submission->>'coordinatesVerified')::boolean,false) is not true then raise exception 'verified coordinates are required';end if;
 v_min:=round((p_submission->>'minRate')::numeric*100);v_max:=round((p_submission->>'maxRate')::numeric*100);v_base:=round((p_submission->>'baseRate')::numeric*100);
 if v_min<=0 or v_max<v_min or v_base<v_min or v_base>v_max then raise exception 'invalid pricing boundaries';end if;
 select id into v_business from public.businesses where owner_id=auth.uid() order by created_at limit 1 for update;
 if v_business is null then
  insert into public.businesses(owner_id,legal_name,public_name,category,registration_number,contact_name,contact_email,phone,website,description,business_address,status)
  values(auth.uid(),btrim(p_submission->>'legalName'),nullif(btrim(p_submission->>'publicName'),''),btrim(p_submission->>'category'),nullif(btrim(p_submission->>'registrationNumber'),''),nullif(btrim(p_submission->>'contactName'),''),btrim(p_submission->>'contactEmail'),nullif(btrim(p_submission->>'phone'),''),nullif(btrim(p_submission->>'website'),''),nullif(btrim(p_submission->>'businessDescription'),''),btrim(p_submission->>'businessAddress'),'pending_verification') returning id into v_business;
 else
  update public.businesses set legal_name=btrim(p_submission->>'legalName'),public_name=nullif(btrim(p_submission->>'publicName'),''),category=btrim(p_submission->>'category'),registration_number=nullif(btrim(p_submission->>'registrationNumber'),''),contact_name=nullif(btrim(p_submission->>'contactName'),''),contact_email=btrim(p_submission->>'contactEmail'),phone=nullif(btrim(p_submission->>'phone'),''),website=nullif(btrim(p_submission->>'website'),''),description=nullif(btrim(p_submission->>'businessDescription'),''),business_address=btrim(p_submission->>'businessAddress'),status='pending_verification',verification_feedback=null,updated_at=now() where id=v_business;
 end if;
 insert into public.parking_lots(business_id,name,address,latitude,longitude,description,capacity,hourly_rate_cents,min_rate_cents,max_rate_cents,covered,gated,accessible_verified,accessible_spaces,public_instructions,status,category,neighborhood,lighting,coordinates_verified,previous_rate_cents,height_restriction,vehicle_restrictions,parking_rules,dynamic_pricing_enabled,submission_key)
 values(v_business,btrim(p_submission->>'lotName'),btrim(p_submission->>'address'),(p_submission->>'latitude')::double precision,(p_submission->>'longitude')::double precision,nullif(btrim(p_submission->>'lotDescription'),''),(p_submission->>'capacity')::integer,v_base,v_min,v_max,coalesce((p_submission->>'covered')::boolean,false),coalesce((p_submission->>'gated')::boolean,false),coalesce((p_submission->>'accessibleSpaces')::integer,0)>0,coalesce((p_submission->>'accessibleSpaces')::integer,0),nullif(btrim(p_submission->>'entranceInstructions'),''),'pending_verification',btrim(p_submission->>'category'),coalesce(nullif(btrim(p_submission->>'neighborhood'),''),'Vancouver'),coalesce((p_submission->>'lighting')::boolean,true),true,v_base,nullif(btrim(p_submission->>'heightRestriction'),''),nullif(btrim(p_submission->>'vehicleRestrictions'),''),nullif(btrim(p_submission->>'parkingRules'),''),coalesce((p_submission->>'dynamicPricingEnabled')::boolean,true),p_submission_key) returning id into v_lot;
 insert into public.parking_lot_private_access(lot_id,instructions) values(v_lot,coalesce(nullif(btrim(p_submission->>'privateInstructions'),''),'Confirmed drivers receive access instructions with their permit.'));
 v_hours:=coalesce(p_submission->'operatingHours','[]'::jsonb);
 for v_hour in select value from jsonb_array_elements(v_hours) loop
  insert into public.operating_hours(lot_id,weekday,opens_at,closes_at,is_closed) values(v_lot,(v_hour->>'weekday')::smallint,nullif(v_hour->>'opensAt','')::time,nullif(v_hour->>'closesAt','')::time,coalesce((v_hour->>'isClosed')::boolean,false));
 end loop;
 return query select v_business,v_lot;
end$$;
revoke all on function public.submit_business_listing(jsonb,text) from public,anon;
grant execute on function public.submit_business_listing(jsonb,text) to authenticated;

create or replace function public.record_business_document(p_business uuid,p_path text,p_type text,p_name text,p_size bigint)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid;
begin
 if not public.owns_business(p_business) then raise exception 'business ownership required' using errcode='42501';end if;
 if p_type not in('Registration document','Property authorization') or p_size<1 or p_size>8388608 then raise exception 'invalid verification document';end if;
 select id into v_id from public.business_documents where business_id=p_business and document_type=p_type order by created_at desc limit 1 for update;
 if v_id is null then insert into public.business_documents(business_id,storage_path,document_type,file_name,file_size_bytes) values(p_business,p_path,p_type,p_name,p_size) returning id into v_id;
 else perform set_config('vacante.authorized_document_replacement','on',true);update public.business_documents set storage_path=p_path,file_name=p_name,file_size_bytes=p_size,verification_status='pending',administrator_feedback=null where id=v_id;end if;
 return v_id;
end$$;
revoke all on function public.record_business_document(uuid,text,text,text,bigint) from public,anon;
grant execute on function public.record_business_document(uuid,text,text,text,bigint) to authenticated;

create or replace function public.review_business_document(p_document uuid,p_status text,p_explanation text default null)
returns void language plpgsql security definer set search_path=public as $$
declare v_business uuid;v_action text;
begin
 if not public.is_admin() then raise exception 'administrator required' using errcode='42501';end if;
 if p_status not in('approved','rejected','replacement_requested') then raise exception 'invalid document decision';end if;
 if p_status<>'approved' and nullif(btrim(p_explanation),'') is null then raise exception 'written explanation required';end if;
 update public.business_documents set verification_status=p_status,administrator_feedback=nullif(btrim(p_explanation),'') where id=p_document returning business_id into v_business;
 if v_business is null then raise exception 'document not found';end if;
 v_action:=case p_status when 'approved' then 'document_approved' when 'rejected' then 'document_rejected' else 'replacement_requested' end;
 insert into public.verification_audit(business_id,document_id,administrator_id,action,explanation) values(v_business,p_document,auth.uid(),v_action,p_explanation);
end$$;
revoke all on function public.review_business_document(uuid,text,text) from public,anon;
grant execute on function public.review_business_document(uuid,text,text) to authenticated;

create or replace function public.review_business_listing(p_lot uuid,p_decision text,p_explanation text default null)
returns void language plpgsql security definer set search_path=public as $$
declare v_business uuid;v_action text;v_required integer;v_approved integer;
begin
 if not public.is_admin() then raise exception 'administrator required' using errcode='42501';end if;
 select business_id into v_business from public.parking_lots where id=p_lot for update;if v_business is null then raise exception 'listing not found';end if;
 if p_decision in('rejected','information_requested') and nullif(btrim(p_explanation),'') is null then raise exception 'written explanation required';end if;
 if p_decision='approved' then
  select count(*),count(*) filter(where verification_status='approved') into v_required,v_approved from public.business_documents where business_id=v_business and document_type in('Registration document','Property authorization');
  if not exists(select 1 from public.business_documents where business_id=v_business and document_type='Registration document' and verification_status='approved') or not exists(select 1 from public.business_documents where business_id=v_business and document_type='Property authorization' and verification_status='approved') then raise exception 'all mandatory documents must be approved';end if;
  if not exists(select 1 from public.parking_lots where id=p_lot and coordinates_verified) then raise exception 'coordinates must be verified';end if;
  if (select count(distinct category) from public.parking_photos where lot_id=p_lot and category in('entrance','lot_overview','individual_spaces'))<3 then raise exception 'mandatory parking photographs are missing';end if;
  update public.businesses set status='verified',verification_feedback=null,updated_at=now() where id=v_business;
  update public.parking_lots set status='published',rejection_reason=null,updated_at=now() where id=p_lot;v_action:='listing_approved';
 elsif p_decision='rejected' then update public.parking_lots set status='rejected',rejection_reason=btrim(p_explanation),updated_at=now() where id=p_lot;update public.businesses set status='rejected',verification_feedback=btrim(p_explanation),updated_at=now() where id=v_business;v_action:='listing_rejected';
 elsif p_decision='information_requested' then update public.parking_lots set status='pending_verification',rejection_reason=btrim(p_explanation),updated_at=now() where id=p_lot;update public.businesses set verification_feedback=btrim(p_explanation),updated_at=now() where id=v_business;v_action:='information_requested';
 elsif p_decision='suspended' then update public.parking_lots set status='suspended',rejection_reason=btrim(p_explanation),updated_at=now() where id=p_lot;v_action:='listing_suspended';
 elsif p_decision='unpublished' then update public.parking_lots set status='verified',rejection_reason=btrim(p_explanation),updated_at=now() where id=p_lot;v_action:='listing_unpublished';
 else raise exception 'invalid listing decision';end if;
 insert into public.verification_audit(business_id,lot_id,administrator_id,action,explanation) values(v_business,p_lot,auth.uid(),v_action,p_explanation);
end$$;
revoke all on function public.review_business_listing(uuid,text,text) from public,anon;
grant execute on function public.review_business_listing(uuid,text,text) to authenticated;

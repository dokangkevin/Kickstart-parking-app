-- Private launch gate. Private is the safe default; only active administrators
-- may use marketplace data until an administrator explicitly enables public mode.

alter table public.platform_settings
  add column if not exists launch_mode text not null default 'private'
  check (launch_mode in ('private','public'));

create or replace function public.marketplace_access_allowed()
returns boolean
language sql
stable
security definer
set search_path=public
as $$
  select coalesce((select launch_mode='public' from public.platform_settings where singleton=true),false)
    or public.is_admin()
$$;

revoke all on function public.marketplace_access_allowed() from public;
grant execute on function public.marketplace_access_allowed() to anon,authenticated;

create or replace function public.get_launch_mode()
returns text
language sql
stable
security definer
set search_path=public
as $$
  select coalesce((select launch_mode from public.platform_settings where singleton=true),'private')
$$;

revoke all on function public.get_launch_mode() from public;
grant execute on function public.get_launch_mode() to anon,authenticated;

grant update(launch_mode) on public.platform_settings to authenticated;

-- Public buckets bypass object SELECT policies for direct asset delivery.
-- Keep parking photographs private and issue short-lived URLs only after the
-- caller passes the storage.objects policies below.
update storage.buckets set public=false where id='parking-photos';

-- Restrictive policies are combined with every existing policy using AND.
-- This closes direct PostgREST access in private mode without weakening any
-- existing owner/driver/admin row policy.
do $$
declare table_name text;
begin
  foreach table_name in array array[
    'profiles','businesses','business_documents','parking_lots','operating_hours',
    'special_operating_hours','availability_blocks','vehicles','reservations',
    'favorites','support_reports','parking_photos','reviews','review_photos',
    'business_responses','review_reports','simulated_payments',
    'parking_lot_private_access','recurring_series','pricing_history',
    'historical_demand','comparable_prices','demo_local_events'
  ] loop
    execute format('drop policy if exists "private launch gate" on public.%I',table_name);
    execute format(
      'create policy "private launch gate" on public.%I as restrictive for all to anon,authenticated using (public.marketplace_access_allowed()) with check (public.marketplace_access_allowed())',
      table_name
    );
  end loop;
end $$;

drop policy if exists "private launch storage gate" on storage.objects;
create policy "private launch storage gate"
on storage.objects as restrictive for all
to anon,authenticated
using(public.marketplace_access_allowed())
with check(public.marketplace_access_allowed());

-- Security-definer RPCs bypass table RLS, so enforce the launch gate inside
-- each callable marketplace function as well.
create or replace function public.assert_marketplace_access()
returns void
language plpgsql
stable
security definer
set search_path=public
as $$
begin
  if not public.marketplace_access_allowed() then
    raise exception 'marketplace is in private launch mode' using errcode='42501';
  end if;
end
$$;

revoke all on function public.assert_marketplace_access() from public;

create or replace function public.enforce_private_launch_write()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
begin
  perform public.assert_marketplace_access();
  return case when tg_op='DELETE' then old else new end;
end
$$;

revoke all on function public.enforce_private_launch_write() from public;
drop trigger if exists reservations_private_launch on public.reservations;
create trigger reservations_private_launch
before insert or update or delete on public.reservations
for each row execute function public.enforce_private_launch_write();

-- Preserve the previously validated implementations and add a gate at entry.
create or replace function public.get_available_lots(p_start timestamptz,p_end timestamptz)
returns table(lot_id uuid,remaining integer,reason text) language plpgsql stable security definer set search_path=public as $$
begin
 perform public.assert_marketplace_access();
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

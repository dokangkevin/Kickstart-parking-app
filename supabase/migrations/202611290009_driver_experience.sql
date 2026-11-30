-- Driver vehicle management additions. Existing listing, reservation, review,
-- and favorite RLS policies remain unchanged.

alter table public.vehicles
  add column if not exists is_default boolean not null default false;

create unique index if not exists vehicles_one_default_per_driver
  on public.vehicles(driver_id) where is_default;

with first_vehicle as (
  select distinct on(driver_id) id from public.vehicles
  order by driver_id,id
)
update public.vehicles set is_default=true
where id in(select id from first_vehicle)
  and not exists(
    select 1 from public.vehicles existing
    where existing.driver_id=public.vehicles.driver_id and existing.is_default
  );

grant select(is_default) on public.vehicles to authenticated;
grant update(is_default) on public.vehicles to authenticated;

create or replace function public.save_driver_vehicle(
  p_id uuid,
  p_nickname text,
  p_make text,
  p_model text,
  p_color text,
  p_plate text,
  p_default boolean default false
) returns uuid
language plpgsql security definer set search_path=public as $$
declare
  v_id uuid:=coalesce(p_id,gen_random_uuid());
  v_default boolean;
begin
  perform public.assert_marketplace_access();
  if auth.uid() is null or not public.has_vacante_role('driver') then
    raise exception 'active driver account required' using errcode='42501';
  end if;
  if nullif(btrim(p_make),'') is null or nullif(btrim(p_model),'') is null
     or nullif(btrim(p_color),'') is null or nullif(btrim(p_plate),'') is null then
    raise exception 'make, model, colour, and licence plate are required';
  end if;
  if char_length(btrim(p_plate)) not between 2 and 16
     or btrim(p_plate) !~ '^[[:alnum:]][[:alnum:] -]*$' then
    raise exception 'invalid licence plate';
  end if;

  perform 1 from public.vehicles where driver_id=auth.uid() for update;
  if p_id is not null and exists(
    select 1 from public.vehicles where id=p_id and driver_id<>auth.uid()
  ) then
    raise exception 'vehicle not found' using errcode='42501';
  end if;

  v_default:=coalesce(p_default,false) or not exists(
    select 1 from public.vehicles where driver_id=auth.uid() and is_default
  );
  if v_default then
    update public.vehicles set is_default=false where driver_id=auth.uid();
  end if;

  insert into public.vehicles(id,driver_id,nickname,make,model,color,plate,is_default)
  values(
    v_id,auth.uid(),coalesce(nullif(btrim(p_nickname),''),'Vehicle'),
    btrim(p_make),btrim(p_model),btrim(p_color),upper(btrim(p_plate)),v_default
  )
  on conflict(id) do update set
    nickname=excluded.nickname,make=excluded.make,model=excluded.model,
    color=excluded.color,plate=excluded.plate,is_default=excluded.is_default
  where public.vehicles.driver_id=auth.uid();
  return v_id;
end$$;

create or replace function public.set_default_vehicle(p_id uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform public.assert_marketplace_access();
  if not exists(select 1 from public.vehicles where id=p_id and driver_id=auth.uid()) then
    raise exception 'vehicle not found' using errcode='42501';
  end if;
  perform 1 from public.vehicles where driver_id=auth.uid() for update;
  update public.vehicles set is_default=false where driver_id=auth.uid();
  update public.vehicles set is_default=true where id=p_id and driver_id=auth.uid();
end$$;

create or replace function public.delete_driver_vehicle(p_id uuid) returns void
language plpgsql security definer set search_path=public as $$
declare v_was_default boolean;
begin
  perform public.assert_marketplace_access();
  select is_default into v_was_default from public.vehicles
   where id=p_id and driver_id=auth.uid() for update;
  if not found then raise exception 'vehicle not found' using errcode='42501';end if;
  if exists(select 1 from public.reservations where vehicle_id=p_id) then
    raise exception 'a vehicle used by a reservation cannot be removed';
  end if;
  delete from public.vehicles where id=p_id and driver_id=auth.uid();
  if v_was_default then
    update public.vehicles set is_default=true
     where id=(select id from public.vehicles where driver_id=auth.uid() order by id limit 1);
  end if;
end$$;

revoke all on function public.save_driver_vehicle(uuid,text,text,text,text,text,boolean) from public,anon;
revoke all on function public.set_default_vehicle(uuid) from public,anon;
revoke all on function public.delete_driver_vehicle(uuid) from public,anon;
grant execute on function public.save_driver_vehicle(uuid,text,text,text,text,text,boolean) to authenticated;
grant execute on function public.set_default_vehicle(uuid) to authenticated;
grant execute on function public.delete_driver_vehicle(uuid) to authenticated;

drop policy if exists "drivers create own reports" on public.support_reports;
create policy "marketplace users create own reports"
on public.support_reports for insert to authenticated
with check(
  reporter_id=auth.uid()
  and (public.has_vacante_role('driver') or public.has_vacante_role('business'))
);

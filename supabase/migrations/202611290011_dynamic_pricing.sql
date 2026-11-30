-- Dynamic pricing settings, pending recommendations and server-enforced rate bounds.
-- Existing reservations, holds and payments are never touched: they keep their locked hourly_rate_cents.

alter table public.pricing_history add column if not exists previous_price_cents integer;
alter table public.pricing_history drop constraint if exists pricing_history_source_check;
alter table public.pricing_history add constraint pricing_history_source_check check(source in ('Gemini','Fallback','Fixed','Manual'));

create table if not exists public.lot_pricing_settings(
 lot_id uuid primary key references public.parking_lots on delete cascade,
 strategy text not null default 'fixed' check(strategy in ('fixed','occupancy','revenue')),
 auto_apply boolean not null default false,
 base_rate_cents integer not null check(base_rate_cents>0),
 recommended_rate_cents integer check(recommended_rate_cents>0),
 recommendation_demand text check(recommendation_demand in ('Low','Moderate','High')),
 recommendation_explanation text,
 recommendation_factors jsonb not null default '[]',
 recommendation_source text check(recommendation_source in ('Gemini','Fallback','Fixed')),
 recommended_at timestamptz,
 evaluated_at timestamptz,
 updated_at timestamptz not null default now()
);
insert into public.lot_pricing_settings(lot_id,base_rate_cents) select id,hourly_rate_cents from public.parking_lots on conflict do nothing;
alter table public.lot_pricing_settings enable row level security;
drop policy if exists "owners read pricing settings" on public.lot_pricing_settings;
create policy "owners read pricing settings" on public.lot_pricing_settings for select to authenticated using(public.is_admin() or exists(select 1 from public.parking_lots l join public.businesses b on b.id=l.business_id where l.id=lot_id and b.owner_id=auth.uid()));
revoke all on public.lot_pricing_settings from anon,authenticated;
grant select on public.lot_pricing_settings to authenticated;

-- Hard bound check on the live rate, regardless of which code path writes it.
create or replace function public.enforce_lot_rate_bounds() returns trigger language plpgsql as $$
begin
 if new.hourly_rate_cents<new.min_rate_cents or new.hourly_rate_cents>new.max_rate_cents then raise exception 'hourly rate must stay within the business minimum and maximum';end if;
 return new;
end $$;
drop trigger if exists lot_rate_bounds on public.parking_lots;
create trigger lot_rate_bounds before update of hourly_rate_cents,min_rate_cents,max_rate_cents on public.parking_lots for each row execute function public.enforce_lot_rate_bounds();

create or replace function public.pricing_owned_lot(p_lot uuid) returns public.parking_lots language plpgsql security definer set search_path=public as $$
declare v_lot public.parking_lots;
begin
 select l.* into v_lot from public.parking_lots l join public.businesses b on b.id=l.business_id where l.id=p_lot and b.owner_id=auth.uid() for update of l;
 if not found then raise exception 'not authorized to change pricing for this listing' using errcode='42501';end if;
 return v_lot;
end $$;

create or replace function public.set_lot_pricing(p_lot uuid,p_enabled boolean,p_strategy text,p_auto boolean,p_base integer,p_min integer,p_max integer) returns void language plpgsql security definer set search_path=public as $$
declare v_lot public.parking_lots;v_rate integer;
begin
 v_lot:=public.pricing_owned_lot(p_lot);
 if p_strategy not in ('fixed','occupancy','revenue') then raise exception 'invalid pricing strategy';end if;
 if p_min is null or p_base is null or p_max is null or p_min<=0 or p_base<p_min or p_max<p_base then raise exception 'invalid pricing boundaries';end if;
 v_rate:=case when p_enabled and p_strategy<>'fixed' then least(p_max,greatest(p_min,v_lot.hourly_rate_cents)) else p_base end;
 update public.parking_lots set min_rate_cents=p_min,max_rate_cents=p_max,hourly_rate_cents=v_rate,dynamic_pricing_enabled=p_enabled,previous_rate_cents=case when v_rate<>v_lot.hourly_rate_cents then v_lot.hourly_rate_cents else previous_rate_cents end where id=p_lot;
 insert into public.lot_pricing_settings(lot_id,strategy,auto_apply,base_rate_cents) values(p_lot,p_strategy,p_auto,p_base)
  on conflict(lot_id) do update set strategy=excluded.strategy,auto_apply=excluded.auto_apply,base_rate_cents=excluded.base_rate_cents,recommended_rate_cents=null,recommendation_demand=null,recommendation_explanation=null,recommendation_factors='[]',recommendation_source=null,recommended_at=null,evaluated_at=null,updated_at=now();
 if v_rate<>v_lot.hourly_rate_cents then insert into public.pricing_history(lot_id,price_cents,previous_price_cents,demand_level,explanation,factors,source) values(p_lot,v_rate,v_lot.hourly_rate_cents,'Moderate','Business updated pricing settings.','[]','Manual');end if;
end $$;

create or replace function public.store_lot_recommendation(p_lot uuid,p_cents integer,p_demand text,p_explanation text,p_factors jsonb,p_source text) returns void language plpgsql security definer set search_path=public as $$
declare v_lot public.parking_lots;
begin
 v_lot:=public.pricing_owned_lot(p_lot);
 if p_cents<v_lot.min_rate_cents or p_cents>v_lot.max_rate_cents then raise exception 'recommendation outside business price limits';end if;
 insert into public.lot_pricing_settings(lot_id,base_rate_cents) values(p_lot,v_lot.hourly_rate_cents) on conflict do nothing;
 update public.lot_pricing_settings set recommended_rate_cents=p_cents,recommendation_demand=p_demand,recommendation_explanation=left(p_explanation,300),recommendation_factors=coalesce(p_factors,'[]'),recommendation_source=p_source,recommended_at=now(),evaluated_at=now() where lot_id=p_lot;
end $$;

-- Applies a price to the lot only; reservations/holds keep their own locked rate.
create or replace function public.apply_lot_recommendation(p_lot uuid) returns integer language plpgsql security definer set search_path=public as $$
declare v_lot public.parking_lots;v_set public.lot_pricing_settings;
begin
 v_lot:=public.pricing_owned_lot(p_lot);
 select * into v_set from public.lot_pricing_settings where lot_id=p_lot for update;
 if not found or v_set.recommended_rate_cents is null then raise exception 'no recommendation to apply';end if;
 if v_set.recommended_rate_cents<v_lot.min_rate_cents or v_set.recommended_rate_cents>v_lot.max_rate_cents then raise exception 'recommendation outside business price limits';end if;
 if v_set.recommended_rate_cents<>v_lot.hourly_rate_cents then
  update public.parking_lots set previous_rate_cents=hourly_rate_cents,hourly_rate_cents=v_set.recommended_rate_cents where id=p_lot;
  insert into public.pricing_history(lot_id,price_cents,previous_price_cents,demand_level,explanation,factors,source) values(p_lot,v_set.recommended_rate_cents,v_lot.hourly_rate_cents,coalesce(v_set.recommendation_demand,'Moderate'),coalesce(v_set.recommendation_explanation,'Recommendation applied.'),v_set.recommendation_factors,coalesce(v_set.recommendation_source,'Fallback'));
 end if;
 update public.lot_pricing_settings set recommended_rate_cents=null,recommendation_demand=null,recommendation_explanation=null,recommendation_factors='[]',recommendation_source=null,recommended_at=null,updated_at=now() where lot_id=p_lot;
 return v_set.recommended_rate_cents;
end $$;

revoke all on function public.pricing_owned_lot(uuid),public.set_lot_pricing(uuid,boolean,text,boolean,integer,integer,integer),public.store_lot_recommendation(uuid,integer,text,text,jsonb,text),public.apply_lot_recommendation(uuid) from public,anon;
grant execute on function public.set_lot_pricing(uuid,boolean,text,boolean,integer,integer,integer),public.store_lot_recommendation(uuid,integer,text,text,jsonb,text),public.apply_lot_recommendation(uuid) to authenticated;

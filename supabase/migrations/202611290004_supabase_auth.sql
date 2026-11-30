-- Supabase Auth is the sole connected-mode identity provider.
-- Public registration may create driver or business accounts, never administrators.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
declare
  requested_role public.user_role := case
    when new.raw_user_meta_data->>'requested_role' = 'business' then 'business'::public.user_role
    else 'driver'::public.user_role
  end;
begin
  insert into public.profiles(
    id,role,full_name,email,email_verified,first_name,last_name,
    auth_provider,external_subject_id,onboarding_complete,updated_at
  ) values(
    new.id,
    requested_role,
    coalesce(nullif(new.raw_user_meta_data->>'full_name',''),new.email),
    new.email,
    new.email_confirmed_at is not null,
    nullif(new.raw_user_meta_data->>'first_name',''),
    nullif(new.raw_user_meta_data->>'last_name',''),
    'supabase',
    new.id::text,
    false,
    now()
  )
  on conflict(id) do update set
    full_name=coalesce(nullif(excluded.full_name,''),public.profiles.full_name),
    email=excluded.email,
    email_verified=excluded.email_verified,
    first_name=coalesce(excluded.first_name,public.profiles.first_name),
    last_name=coalesce(excluded.last_name,public.profiles.last_name),
    auth_provider='supabase',
    external_subject_id=excluded.external_subject_id,
    updated_at=now();
  return new;
end
$$;

revoke all on function public.handle_new_user() from public;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert or update of email,email_confirmed_at,raw_user_meta_data on auth.users
for each row execute function public.handle_new_user();

create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
begin
  if auth.uid()=old.id and not public.is_admin() then
    new.role:=old.role;
    new.account_status:=old.account_status;
    new.auth_provider:=old.auth_provider;
    new.external_subject_id:=old.external_subject_id;
    new.email:=old.email;
    new.email_verified:=old.email_verified;
  end if;
  return new;
end
$$;

revoke all on function public.protect_profile_privileges() from public;
revoke execute on function public.set_own_role(public.user_role) from authenticated;

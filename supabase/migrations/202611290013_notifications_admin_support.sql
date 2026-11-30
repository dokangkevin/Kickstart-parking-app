-- Persistent notifications (event triggers), support conversations, and audited administrator actions.
-- Every trigger swallows its own errors: a notification problem can never fail a reservation, payment or approval.

create table if not exists public.notifications(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 type text not null,
 title text not null,
 body text not null default '',
 link text,
 dedupe_key text not null,
 email_pending boolean not null default false,
 email_sent_at timestamptz,
 email_error text,
 read_at timestamptz,
 created_at timestamptz not null default now(),
 unique(user_id,dedupe_key)
);
create index if not exists notifications_user_idx on public.notifications(user_id,created_at desc);
create index if not exists notifications_email_idx on public.notifications(created_at) where email_pending;
alter table public.notifications enable row level security;
drop policy if exists "users read own notifications" on public.notifications;
create policy "users read own notifications" on public.notifications for select to authenticated using(user_id=auth.uid());
revoke all on public.notifications from anon,authenticated;
grant select(id,type,title,body,link,read_at,created_at) on public.notifications to authenticated;
grant select,insert,update on public.notifications to service_role;

create or replace function public.create_notification(p_user uuid,p_type text,p_title text,p_body text,p_link text,p_key text,p_email boolean default false) returns void
language plpgsql security definer set search_path=public as $$
begin
 if p_user is null then return;end if;
 insert into public.notifications(user_id,type,title,body,link,dedupe_key,email_pending) values(p_user,p_type,left(p_title,160),left(coalesce(p_body,''),1000),p_link,p_key,p_email) on conflict(user_id,dedupe_key) do nothing;
exception when others then null;
end$$;
revoke all on function public.create_notification(uuid,text,text,text,text,text,boolean) from public,anon,authenticated;

create or replace function public.mark_notification_read(p_id uuid) returns void language sql security definer set search_path=public as $$
 update public.notifications set read_at=coalesce(read_at,now()) where id=p_id and user_id=auth.uid()
$$;
create or replace function public.mark_all_notifications_read() returns void language sql security definer set search_path=public as $$
 update public.notifications set read_at=now() where user_id=auth.uid() and read_at is null
$$;
revoke all on function public.mark_notification_read(uuid),public.mark_all_notifications_read() from public,anon;
grant execute on function public.mark_notification_read(uuid),public.mark_all_notifications_read() to authenticated;

-- Reservations: confirmed / cancelled / extended
create or replace function public.notify_reservation_event() returns trigger language plpgsql security definer set search_path=public as $$
declare v_lot text;v_owner uuid;
begin
 begin
  select l.name,b.owner_id into v_lot,v_owner from public.parking_lots l join public.businesses b on b.id=l.business_id where l.id=new.lot_id;
  if tg_op='INSERT' and new.status::text in('confirmed','active') then
   perform public.create_notification(new.driver_id,'reservation_confirmed','Reservation confirmed','Reference '||new.reference||' at '||coalesce(v_lot,'your parking lot')||'. Show this reference as your digital parking permit.','/dashboard','res:'||new.id||':confirmed',true);
   perform public.create_notification(v_owner,'reservation_new','New reservation','Reservation '||new.reference||' at '||coalesce(v_lot,'your lot')||'.','/business','res:'||new.id||':new',false);
  elsif tg_op='UPDATE' then
   if new.status::text='cancelled' and old.status::text<>'cancelled' then
    perform public.create_notification(new.driver_id,'reservation_cancelled','Reservation cancelled','Reservation '||new.reference||' was cancelled.','/dashboard','res:'||new.id||':cancelled',true);
    perform public.create_notification(v_owner,'reservation_cancelled','Reservation cancelled','Reservation '||new.reference||' was cancelled.','/business','res:'||new.id||':cancelled:owner',false);
   end if;
   if new.ends_at>old.ends_at and new.status::text in('confirmed','active') then
    perform public.create_notification(new.driver_id,'reservation_extended','Reservation extended','Reservation '||new.reference||' now ends '||to_char(new.ends_at at time zone 'America/Vancouver','Mon DD HH24:MI')||'.','/dashboard','res:'||new.id||':extended:'||extract(epoch from new.ends_at)::bigint,false);
   end if;
  end if;
 exception when others then null;
 end;
 return new;
end$$;
drop trigger if exists notify_reservation_event on public.reservations;
create trigger notify_reservation_event after insert or update on public.reservations for each row execute function public.notify_reservation_event();

-- Sandbox payments and refunds
create or replace function public.notify_transaction_event() returns trigger language plpgsql security definer set search_path=public as $$
declare v_amount text:=to_char(abs(new.amount_cents)/100.0,'FM999990.00');
begin
 begin
  if new.kind in('payment','balance','adjustment') and new.status='succeeded' then
   perform public.create_notification(new.driver_id,'payment_confirmed','Payment confirmed','CA$'||v_amount||' was received (sandbox test payment).','/dashboard','tx:'||new.id||':succeeded',true);
  elsif new.kind='refund' and new.status in('succeeded','failed') and (tg_op='INSERT' or old.status is distinct from new.status) then
   perform public.create_notification(new.driver_id,case when new.status='succeeded' then 'refund_confirmed' else 'refund_failed' end,case when new.status='succeeded' then 'Refund confirmed' else 'Refund failed' end,case when new.status='succeeded' then 'CA$'||v_amount||' was refunded (sandbox).' else 'A refund of CA$'||v_amount||' could not be completed. Support has been alerted.' end,'/dashboard','tx:'||new.id||':'||new.status,true);
  end if;
 exception when others then null;
 end;
 return new;
end$$;
drop trigger if exists notify_transaction_event on public.stripe_transactions;
create trigger notify_transaction_event after insert or update of status on public.stripe_transactions for each row execute function public.notify_transaction_event();

create or replace function public.notify_hold_failed() returns trigger language plpgsql security definer set search_path=public as $$
begin
 begin
  if new.status='failed' and old.status is distinct from 'failed' then
   perform public.create_notification(new.driver_id,'payment_failed','Payment failed','Your payment could not be completed. No reservation was created; you can try again.','/search','hold:'||new.id||':failed',false);
  end if;
 exception when others then null;
 end;
 return new;
end$$;
drop trigger if exists notify_hold_failed on public.reservation_holds;
create trigger notify_hold_failed after update of status on public.reservation_holds for each row execute function public.notify_hold_failed();

-- Business verification decisions (reuses the existing audit rows written by the review functions)
create or replace function public.notify_verification_event() returns trigger language plpgsql security definer set search_path=public as $$
declare v_owner uuid;v_type text;v_title text;v_email boolean:=true;
begin
 begin
  select owner_id into v_owner from public.businesses where id=new.business_id;
  v_type:=case new.action when 'listing_approved' then 'business_approved' when 'listing_rejected' then 'business_rejected' when 'information_requested' then 'documents_requested' when 'replacement_requested' then 'documents_requested' when 'document_rejected' then 'documents_requested' else 'listing_status' end;
  v_title:=case v_type when 'business_approved' then 'Your business was approved' when 'business_rejected' then 'Your business application was not approved' when 'documents_requested' then 'Additional verification needed' else 'Listing status updated' end;
  if v_type='listing_status' then v_email:=false;end if;
  if new.action<>'document_approved' then
   perform public.create_notification(v_owner,v_type,v_title,coalesce(new.explanation,case when v_type='business_approved' then 'Your listing is now published.' else '' end),'/business','audit:'||new.id,v_email);
  end if;
 exception when others then null;
 end;
 return new;
end$$;
drop trigger if exists notify_verification_event on public.verification_audit;
create trigger notify_verification_event after insert on public.verification_audit for each row execute function public.notify_verification_event();

-- Application submitted: owner confirmation + every active administrator
create or replace function public.notify_application_submitted() returns trigger language plpgsql security definer set search_path=public as $$
declare v_owner uuid;v_admin record;
begin
 begin
  if new.status='pending_verification' and (tg_op='INSERT' or old.status is distinct from new.status) then
   select owner_id into v_owner from public.businesses where id=new.business_id;
   perform public.create_notification(v_owner,'application_submitted','Application submitted','"'||new.name||'" is waiting for administrator verification.','/business','lot:'||new.id||':submitted',false);
   for v_admin in select id from public.profiles where role='admin' and account_status='active' loop
    perform public.create_notification(v_admin.id,'application_received','New business application','"'||new.name||'" needs verification.','/admin','lot:'||new.id||':received',false);
   end loop;
  end if;
 exception when others then null;
 end;
 return new;
end$$;
drop trigger if exists notify_application_submitted on public.parking_lots;
create trigger notify_application_submitted after insert or update of status on public.parking_lots for each row execute function public.notify_application_submitted();

-- Support conversations
create table if not exists public.support_messages(
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references public.support_reports(id) on delete cascade,
 author_id uuid not null references public.profiles(id),
 is_admin boolean not null default false,
 body text not null check(char_length(btrim(body)) between 1 and 4000),
 created_at timestamptz not null default now()
);
create index if not exists support_messages_report_idx on public.support_messages(report_id,created_at);
alter table public.support_messages enable row level security;
drop policy if exists "support participants read messages" on public.support_messages;
create policy "support participants read messages" on public.support_messages for select to authenticated using(public.is_admin() or exists(select 1 from public.support_reports r where r.id=report_id and r.reporter_id=auth.uid()));
revoke all on public.support_messages from anon,authenticated;
grant select on public.support_messages to authenticated;

create or replace function public.add_support_message(p_report uuid,p_body text) returns uuid language plpgsql security definer set search_path=public as $$
declare v_report public.support_reports;v_admin boolean:=public.is_admin();v_id uuid;
begin
 if auth.uid() is null then raise exception 'sign in required' using errcode='42501';end if;
 select * into v_report from public.support_reports where id=p_report;
 if not found or (not v_admin and v_report.reporter_id<>auth.uid()) then raise exception 'support request not found' using errcode='42501';end if;
 if nullif(btrim(p_body),'') is null then raise exception 'message required';end if;
 insert into public.support_messages(report_id,author_id,is_admin,body) values(p_report,auth.uid(),v_admin,btrim(p_body)) returning id into v_id;
 if v_admin then
  update public.support_reports set status='in_progress' where id=p_report and status='open';
  perform public.create_notification(v_report.reporter_id,'support_response','Support replied to your request',left(btrim(p_body),200),'/dashboard#support','msg:'||v_id,false);
 end if;
 return v_id;
end$$;
revoke all on function public.add_support_message(uuid,text) from public,anon;
grant execute on function public.add_support_message(uuid,text) to authenticated;

create or replace function public.admin_set_support_status(p_report uuid,p_status text) returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then raise exception 'administrator required' using errcode='42501';end if;
 if p_status not in('open','in_progress','resolved') then raise exception 'invalid status';end if;
 update public.support_reports set status=p_status::public.report_status where id=p_report;
 if not found then raise exception 'support request not found';end if;
end$$;
revoke all on function public.admin_set_support_status(uuid,text) from public,anon;
grant execute on function public.admin_set_support_status(uuid,text) to authenticated;

-- Audited administrator actions (reason required; no deletion)
create table if not exists public.admin_actions(
 id uuid primary key default gen_random_uuid(),
 admin_id uuid not null references public.profiles(id),
 action text not null,
 target_type text not null,
 target_id uuid not null,
 reason text not null check(char_length(btrim(reason))>=5),
 created_at timestamptz not null default now()
);
alter table public.admin_actions enable row level security;
drop policy if exists "admins read admin actions" on public.admin_actions;
create policy "admins read admin actions" on public.admin_actions for select to authenticated using(public.is_admin());
revoke all on public.admin_actions from anon,authenticated;
grant select on public.admin_actions to authenticated;

create or replace function public.admin_set_account_status(p_user uuid,p_status text,p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare v_role text;
begin
 if not public.is_admin() then raise exception 'administrator required' using errcode='42501';end if;
 if p_status not in('active','suspended') then raise exception 'invalid account status';end if;
 if nullif(btrim(p_reason),'') is null or char_length(btrim(p_reason))<5 then raise exception 'a recorded reason is required';end if;
 if p_user=auth.uid() then raise exception 'administrators cannot change their own status';end if;
 select role::text into v_role from public.profiles where id=p_user;
 if v_role is null then raise exception 'account not found';end if;
 if v_role='admin' then raise exception 'administrator accounts cannot be changed here';end if;
 update public.profiles set account_status=p_status,updated_at=now() where id=p_user;
 insert into public.admin_actions(admin_id,action,target_type,target_id,reason) values(auth.uid(),'account_'||p_status,'profile',p_user,btrim(p_reason));
 perform public.create_notification(p_user,'account_status',case when p_status='suspended' then 'Account suspended' else 'Account reactivated' end,btrim(p_reason),'/settings#support','acct:'||p_user||':'||p_status||':'||extract(epoch from now())::bigint,false);
end$$;
revoke all on function public.admin_set_account_status(uuid,text,text) from public,anon;
grant execute on function public.admin_set_account_status(uuid,text,text) to authenticated;

create or replace function public.admin_listing_action(p_lot uuid,p_decision text,p_reason text) returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then raise exception 'administrator required' using errcode='42501';end if;
 if p_decision not in('suspended','unpublished') then raise exception 'invalid listing action';end if;
 if nullif(btrim(p_reason),'') is null or char_length(btrim(p_reason))<5 then raise exception 'a recorded reason is required';end if;
 perform public.review_business_listing(p_lot,p_decision,btrim(p_reason));
 insert into public.admin_actions(admin_id,action,target_type,target_id,reason) values(auth.uid(),'listing_'||p_decision,'parking_lot',p_lot,btrim(p_reason));
end$$;
revoke all on function public.admin_listing_action(uuid,text,text) from public,anon;
grant execute on function public.admin_listing_action(uuid,text,text) to authenticated;

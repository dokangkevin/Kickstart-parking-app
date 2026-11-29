-- Trust, photography, reviews and provider-independent identity preparation.
alter table public.profiles add column if not exists auth_provider text not null default 'supabase' check(auth_provider in ('supabase','auth0','demo'));
alter table public.profiles add column if not exists external_subject_id text;
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists email_verified boolean not null default false;
alter table public.profiles add column if not exists first_name text;
alter table public.profiles add column if not exists last_name text;
alter table public.profiles add column if not exists profile_photo_path text;
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists account_status text not null default 'active' check(account_status in ('active','suspended','closed'));
alter table public.profiles add column if not exists onboarding_complete boolean not null default false;
alter table public.profiles add column if not exists updated_at timestamptz not null default now();
create unique index if not exists profiles_external_identity_unique on public.profiles(auth_provider,external_subject_id) where external_subject_id is not null;

alter table public.business_documents add column if not exists verification_status text not null default 'pending' check(verification_status in ('pending','approved','rejected','replacement_requested'));
alter table public.business_documents add column if not exists administrator_feedback text;
alter table public.business_documents add column if not exists file_name text;
alter table public.business_documents add column if not exists file_size_bytes bigint check(file_size_bytes is null or file_size_bytes between 1 and 8388608);

create table public.parking_photos(
 id uuid primary key default gen_random_uuid(),lot_id uuid not null references public.parking_lots on delete cascade,
 storage_path text not null,category text not null check(category in ('entrance','overview','spaces','gate','signage','covered','lighting','accessible','street','surroundings','other')),
 display_order integer not null default 0, is_cover boolean not null default false, created_at timestamptz not null default now()
);
create unique index parking_photos_one_cover on public.parking_photos(lot_id) where is_cover;
create index parking_photos_order on public.parking_photos(lot_id,display_order);

create type public.review_moderation_status as enum ('visible','reported','hidden');
create table public.reviews(
 id uuid primary key default gen_random_uuid(),reservation_id uuid not null unique references public.reservations on delete cascade,
 driver_id uuid not null references public.profiles,lot_id uuid not null references public.parking_lots on delete cascade,
 overall_rating smallint not null check(overall_rating between 1 and 5),access_rating smallint not null check(access_rating between 1 and 5),
 accuracy_rating smallint not null check(accuracy_rating between 1 and 5),cleanliness_rating smallint not null check(cleanliness_rating between 1 and 5),
 safety_rating smallint not null check(safety_rating between 1 and 5),value_rating smallint not null check(value_rating between 1 and 5),
 review_text text not null check(char_length(review_text) between 20 and 1000),moderation_status review_moderation_status not null default 'visible',
 moderation_reason text,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table public.review_photos(id uuid primary key default gen_random_uuid(),review_id uuid not null references public.reviews on delete cascade,storage_path text not null,created_at timestamptz not null default now());
create table public.business_responses(id uuid primary key default gen_random_uuid(),review_id uuid not null unique references public.reviews on delete cascade,business_id uuid not null references public.businesses on delete cascade,response_text text not null check(char_length(response_text) between 1 and 1000),moderation_status review_moderation_status not null default 'visible',created_at timestamptz not null default now(),updated_at timestamptz not null default now());
create table public.review_reports(id uuid primary key default gen_random_uuid(),review_id uuid not null references public.reviews on delete cascade,reporter_id uuid not null references public.profiles,reason text not null,status report_status not null default 'open',administrator_resolution text,created_at timestamptz not null default now(),unique(review_id,reporter_id));
alter table public.parking_photos enable row level security;alter table public.reviews enable row level security;alter table public.review_photos enable row level security;alter table public.business_responses enable row level security;alter table public.review_reports enable row level security;
create policy "public sees published lot photos" on public.parking_photos for select using(exists(select 1 from public.parking_lots l where l.id=lot_id and l.status='published'));
create policy "public sees visible reviews" on public.reviews for select using(moderation_status='visible');
create policy "drivers insert completed reservation reviews" on public.reviews for insert with check(driver_id=auth.uid() and exists(select 1 from public.reservations r where r.id=reservation_id and r.driver_id=auth.uid() and r.lot_id=lot_id and r.status='completed'));
create policy "reviewers update own reviews" on public.reviews for update using(driver_id=auth.uid()) with check(driver_id=auth.uid());
create policy "public sees visible review photos" on public.review_photos for select using(exists(select 1 from public.reviews r where r.id=review_id and r.moderation_status='visible'));
create policy "public sees visible business responses" on public.business_responses for select using(moderation_status='visible');
create policy "owners respond to own lot reviews" on public.business_responses for insert with check(exists(select 1 from public.reviews r join public.parking_lots l on l.id=r.lot_id join public.businesses b on b.id=l.business_id where r.id=review_id and b.id=business_id and b.owner_id=auth.uid()));
create policy "users create review reports" on public.review_reports for insert with check(reporter_id=auth.uid());

create or replace function public.validate_review_reservation() returns trigger language plpgsql as $$begin
 if not exists(select 1 from public.reservations r where r.id=new.reservation_id and r.driver_id=new.driver_id and r.lot_id=new.lot_id and r.status='completed') then raise exception 'review requires a completed matching reservation';end if;return new;end$$;
create trigger reviews_completed_reservation before insert or update on public.reviews for each row execute function public.validate_review_reservation();

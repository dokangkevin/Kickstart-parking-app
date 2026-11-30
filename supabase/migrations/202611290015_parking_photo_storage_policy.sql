-- Parking photographs: signed URLs may be issued only for photos of published
-- lots (any visitor), or for the owner's / an administrator's own photos.
-- Replaces the bucket-wide "public reads parking photos" policy, which let any
-- caller sign URLs for unpublished listings. The bucket stays private and the
-- business-verification bucket is untouched.

create or replace function public.parking_photo_visible(p_path text)
returns boolean
language sql
stable
security definer
set search_path=public
as $$
  select exists(
    select 1 from public.parking_photos p
    join public.parking_lots l on l.id=p.lot_id
    where p.storage_path=p_path and l.status='published'
  )
$$;

revoke all on function public.parking_photo_visible(text) from public;
grant execute on function public.parking_photo_visible(text) to anon,authenticated;

drop policy if exists "public reads parking photos" on storage.objects;
drop policy if exists "readers see published or own parking photos" on storage.objects;
create policy "readers see published or own parking photos"
on storage.objects for select
to anon,authenticated
using(
  bucket_id='parking-photos'
  and (
    public.parking_photo_visible(name)
    or (storage.foldername(name))[1]=auth.uid()::text
    or public.is_admin()
  )
);

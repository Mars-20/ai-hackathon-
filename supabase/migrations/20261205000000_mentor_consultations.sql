-- Mentors consultation directory and manual booking coordination.
-- Payments and meeting-room hosting are intentionally out of scope.

create extension if not exists pgcrypto;

create table if not exists public.mentor_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name_en text not null,
  name_ar text not null,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.mentor_specialties (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.mentor_categories(id) on delete restrict,
  slug text not null,
  name_en text not null,
  name_ar text not null,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique(category_id, slug)
);

create table if not exists public.mentor_profiles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  display_name text not null check (length(btrim(display_name)) between 2 and 120),
  bio text not null default '' check (length(bio) <= 5000),
  timezone text not null default 'UTC',
  status text not null default 'draft' check (status in ('draft','published','archived')),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mentor_private_contacts (
  mentor_id uuid primary key references public.mentor_profiles(id) on delete cascade,
  email text,
  phone text,
  preferred_contact text,
  photo_path text,
  updated_at timestamptz not null default now()
);

create table if not exists public.mentor_offerings (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.mentor_profiles(id) on delete cascade,
  category_id uuid not null references public.mentor_categories(id) on delete restrict,
  specialty_id uuid not null references public.mentor_specialties(id) on delete restrict,
  title_en text not null,
  title_ar text not null,
  description_en text not null default '',
  description_ar text not null default '',
  duration_minutes integer not null check (duration_minutes between 15 and 240),
  price_minor bigint not null check (price_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  modality text not null check (modality in ('platform_coordinated','mentor_external')),
  revision integer not null default 1 check (revision > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (length(title_en) between 2 and 160 and length(title_ar) between 2 and 160)
);
create index if not exists mentor_offerings_directory_idx on public.mentor_offerings(category_id, specialty_id, currency, price_minor) where is_active;
create index if not exists mentor_offerings_mentor_idx on public.mentor_offerings(mentor_id, is_active);

create table if not exists public.mentor_availability_slots (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.mentor_profiles(id) on delete cascade,
  offering_id uuid not null references public.mentor_offerings(id) on delete restrict,
  start_at timestamptz not null,
  end_at timestamptz not null,
  timezone text not null,
  status text not null default 'open' check (status in ('open','blocked','cancelled')),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  check (end_at > start_at)
);
create index if not exists mentor_slots_open_start_idx on public.mentor_availability_slots(start_at) where status='open';
create index if not exists mentor_slots_mentor_start_idx on public.mentor_availability_slots(mentor_id, start_at);

create table if not exists public.mentor_bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mentor_id uuid not null references public.mentor_profiles(id) on delete cascade,
  offering_id uuid not null references public.mentor_offerings(id) on delete restrict,
  slot_id uuid not null references public.mentor_availability_slots(id) on delete restrict,
  offer_revision integer not null,
  slot_revision integer not null,
  price_minor bigint not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  duration_minutes integer not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'confirmed' check (status in ('confirmed','cancelled_by_user','cancelled_by_admin','completed','no_show')),
  admin_followup_status text not null default 'needs_contact' check (admin_followup_status in ('needs_contact','contacted','details_ready','closed')),
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at > start_at)
);
create unique index if not exists mentor_one_confirmed_booking_per_slot on public.mentor_bookings(slot_id) where status='confirmed';
create index if not exists mentor_bookings_user_start_idx on public.mentor_bookings(user_id, start_at desc);
create index if not exists mentor_bookings_mentor_start_idx on public.mentor_bookings(mentor_id, start_at);

create table if not exists public.mentor_booking_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  operation text not null check (operation in ('book','cancel','reschedule')),
  payload_hash text not null,
  receipt jsonb not null,
  created_at timestamptz not null default now(),
  primary key(user_id, request_id)
);

create table if not exists public.mentor_booking_private_details (
  booking_id uuid primary key references public.mentor_bookings(id) on delete cascade,
  meeting_url text,
  instructions text,
  issued_at timestamptz not null default now(),
  check (meeting_url is null or meeting_url ~ '^https://[^[:space:]]+$'),
  check (instructions is null or length(instructions) <= 5000),
  check (meeting_url is not null or instructions is not null)
);

create table if not exists public.mentor_link_revocations (
  id uuid primary key default gen_random_uuid(),
  task_kind text not null check (task_kind in ('link_revoke','contact_only')),
  status text not null default 'open' check (status in ('open','completed')),
  mentor_id uuid,
  slot_id uuid,
  provider text,
  secret_to_revoke text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((task_kind='link_revoke' and (secret_to_revoke is not null or status='completed')) or (task_kind='contact_only' and secret_to_revoke is null)),
  check ((status='open' and completed_at is null) or (status='completed' and completed_at is not null))
);
create index if not exists mentor_revocations_pending_idx on public.mentor_link_revocations(mentor_id, slot_id) where status='open';

alter table public.mentor_categories enable row level security;
alter table public.mentor_specialties enable row level security;
alter table public.mentor_profiles enable row level security;
alter table public.mentor_private_contacts enable row level security;
alter table public.mentor_offerings enable row level security;
alter table public.mentor_availability_slots enable row level security;
alter table public.mentor_bookings enable row level security;
alter table public.mentor_booking_requests enable row level security;
alter table public.mentor_booking_private_details enable row level security;
alter table public.mentor_link_revocations enable row level security;

drop policy if exists mentor_categories_read on public.mentor_categories;
create policy mentor_categories_read on public.mentor_categories for select to authenticated using (archived_at is null);
drop policy if exists mentor_specialties_read on public.mentor_specialties;
create policy mentor_specialties_read on public.mentor_specialties for select to authenticated using (archived_at is null and exists(select 1 from public.mentor_categories c where c.id=category_id and c.archived_at is null));
drop policy if exists mentor_profiles_read on public.mentor_profiles;
create policy mentor_profiles_read on public.mentor_profiles for select to authenticated using (status='published');
drop policy if exists mentor_offerings_read on public.mentor_offerings;
create policy mentor_offerings_read on public.mentor_offerings for select to authenticated using (is_active and exists(select 1 from public.mentor_profiles m where m.id=mentor_id and m.status='published'));
drop policy if exists mentor_slots_read on public.mentor_availability_slots;
drop policy if exists mentor_bookings_owner_read on public.mentor_bookings;
create policy mentor_bookings_owner_read on public.mentor_bookings for select to authenticated using (user_id=(select auth.uid()));
drop policy if exists mentor_contacts_platform_read on public.mentor_private_contacts;
create policy mentor_contacts_platform_read on public.mentor_private_contacts for select to authenticated using (public.is_platform_admin((select auth.uid())));
drop policy if exists mentor_revocations_platform_read on public.mentor_link_revocations;
create policy mentor_revocations_platform_read on public.mentor_link_revocations for select to authenticated using (public.is_platform_admin((select auth.uid())));

grant usage on schema public to authenticated;
grant select on public.mentor_categories, public.mentor_specialties, public.mentor_profiles, public.mentor_offerings, public.mentor_availability_slots, public.mentor_bookings to authenticated;
revoke all on public.mentor_private_contacts, public.mentor_booking_requests, public.mentor_booking_private_details from anon, authenticated;
grant select on public.mentor_private_contacts, public.mentor_link_revocations to authenticated;
revoke insert, update, delete on public.mentor_categories, public.mentor_specialties, public.mentor_profiles, public.mentor_offerings, public.mentor_availability_slots, public.mentor_bookings from anon, authenticated;
revoke all on public.mentor_link_revocations from anon, authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('mentor-photos','mentor-photos',false,2097152,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists mentor_photo_admin_insert on storage.objects;
create policy mentor_photo_admin_insert on storage.objects for insert to authenticated with check (bucket_id='mentor-photos' and public.is_platform_admin((select auth.uid())));
drop policy if exists mentor_photo_admin_update on storage.objects;
create policy mentor_photo_admin_update on storage.objects for update to authenticated using (bucket_id='mentor-photos' and public.is_platform_admin((select auth.uid()))) with check (bucket_id='mentor-photos' and public.is_platform_admin((select auth.uid())));
drop policy if exists mentor_photo_admin_delete on storage.objects;
create policy mentor_photo_admin_delete on storage.objects for delete to authenticated using (bucket_id='mentor-photos' and public.is_platform_admin((select auth.uid())));

create or replace function public.mentor_time_is_available(p_mentor_id uuid,p_user_id uuid,p_start timestamptz,p_end timestamptz,p_exclude_booking uuid default null)
returns boolean language sql stable security definer set search_path='' as $$
  select not exists (
    select 1 from public.mentor_bookings b
    where b.status='confirmed' and b.id is distinct from p_exclude_booking
      and (b.mentor_id=p_mentor_id or b.user_id=p_user_id)
      and b.start_at < p_end and p_start < b.end_at
  )
$$;
revoke all on function public.mentor_time_is_available(uuid,uuid,timestamptz,timestamptz,uuid) from public,anon,authenticated;
create or replace function private.mentor_slot_is_visible(p_slot_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1
    from public.mentor_availability_slots s
    where s.id=p_slot_id
      and s.status='open'
      and s.start_at >= now()+interval '2 hours'
      and s.start_at <= now()+interval '90 days'
      and exists (
        select 1
        from public.mentor_profiles m
        join public.mentor_offerings o on o.mentor_id=m.id
        where m.id=s.mentor_id
          and m.status='published'
          and o.id=s.offering_id
          and o.is_active
      )
      and public.mentor_time_is_available(s.mentor_id,(select auth.uid()),s.start_at,s.end_at,null)
  )
$$;
revoke all on function private.mentor_slot_is_visible(uuid) from public,anon;
grant execute on function private.mentor_slot_is_visible(uuid) to authenticated;
create policy mentor_slots_read on public.mentor_availability_slots for select to authenticated using (
  public.mentor_availability_slots.status='open' and public.mentor_availability_slots.start_at >= now()+interval '2 hours' and public.mentor_availability_slots.start_at <= now()+interval '90 days'
  and exists(select 1 from public.mentor_profiles m join public.mentor_offerings o on o.mentor_id=m.id where m.id=public.mentor_availability_slots.mentor_id and m.status='published' and o.id=public.mentor_availability_slots.offering_id and o.is_active)
  and private.mentor_slot_is_visible(public.mentor_availability_slots.id)
);

create or replace function public.book_mentor_slot(p_slot_id uuid,p_expected_slot_revision integer,p_expected_offer_revision integer,p_expected_price_minor bigint,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_user uuid := auth.uid(); v_mentor uuid; v_slot public.mentor_availability_slots%rowtype; v_offer public.mentor_offerings%rowtype;
  v_booking uuid; v_hash text; v_saved public.mentor_booking_requests%rowtype; v_receipt jsonb;
begin
  if v_user is null then raise exception using errcode='42501',message='AUTH_REQUIRED'; end if;
  perform 1 from auth.users where id=v_user for update;
  if p_request_id is null then raise exception using errcode='22023',message='REQUEST_ID_REQUIRED'; end if;
  v_hash := md5(jsonb_build_object('operation','book','slot_id',p_slot_id,'slot_revision',p_expected_slot_revision,'offer_revision',p_expected_offer_revision,'price',p_expected_price_minor)::text);
  select * into v_saved from public.mentor_booking_requests where user_id=v_user and request_id=p_request_id;
  if found then
    if v_saved.operation <> 'book' or v_saved.payload_hash <> v_hash then raise exception using errcode='P0001',message='IDEMPOTENCY_KEY_REUSED'; end if;
    return v_saved.receipt;
  end if;
  select mentor_id into v_mentor from public.mentor_availability_slots where id=p_slot_id;
  if v_mentor is null then raise exception using errcode='P0002',message='SLOT_NOT_FOUND'; end if;
  perform 1 from public.mentor_profiles where id=v_mentor for update;
  select * into v_slot from public.mentor_availability_slots where id=p_slot_id for update;
  select * into v_offer from public.mentor_offerings where id=v_slot.offering_id;
  if not found or v_offer.mentor_id <> v_mentor then raise exception using errcode='P0002',message='OFFER_NOT_FOUND'; end if;
  if v_slot.status <> 'open' or v_slot.revision <> p_expected_slot_revision then raise exception using errcode='P0001',message='SLOT_UNAVAILABLE'; end if;
  if v_offer.revision <> p_expected_offer_revision or v_offer.price_minor <> p_expected_price_minor then raise exception using errcode='P0001',message='OFFER_CHANGED'; end if;
  if not v_offer.is_active or v_offer.mentor_id is null or v_offer.duration_minutes * interval '1 minute' <> v_slot.end_at-v_slot.start_at then raise exception using errcode='P0001',message='OFFER_UNAVAILABLE'; end if;
  if not exists(select 1 from public.mentor_profiles m where m.id=v_mentor and m.status='published') then raise exception using errcode='P0001',message='MENTOR_UNAVAILABLE'; end if;
  if v_slot.start_at < now()+interval '2 hours' or v_slot.start_at > now()+interval '90 days' then raise exception using errcode='P0001',message='BOOKING_WINDOW'; end if;
  if not public.mentor_time_is_available(v_mentor,v_user,v_slot.start_at,v_slot.end_at,null) then raise exception using errcode='P0001',message='SLOT_CONFLICT'; end if;
  v_booking := gen_random_uuid();
  insert into public.mentor_bookings(id,user_id,mentor_id,offering_id,slot_id,offer_revision,slot_revision,price_minor,currency,duration_minutes,start_at,end_at)
  values(v_booking,v_user,v_mentor,v_offer.id,v_slot.id,v_offer.revision,v_slot.revision,v_offer.price_minor,v_offer.currency,v_offer.duration_minutes,v_slot.start_at,v_slot.end_at);
  v_receipt := jsonb_build_object('booking_id',v_booking,'status','confirmed','mentor_id',v_mentor,'offering_id',v_offer.id,'slot_id',v_slot.id,'start_at',v_slot.start_at,'end_at',v_slot.end_at,'price_minor',v_offer.price_minor,'currency',v_offer.currency,'duration_minutes',v_offer.duration_minutes);
  insert into public.mentor_booking_requests(user_id,request_id,operation,payload_hash,receipt) values(v_user,p_request_id,'book',v_hash,v_receipt);
  return v_receipt;
end $$;

create or replace function public.mentor_queue_private_details(p_booking public.mentor_bookings,p_contact_if_empty boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare v_detail public.mentor_booking_private_details%rowtype;
begin
  select * into v_detail from public.mentor_booking_private_details where booking_id=p_booking.id;
  if found then
    if v_detail.meeting_url is not null then
      insert into public.mentor_link_revocations(task_kind,status,mentor_id,slot_id,provider,secret_to_revoke)
      values('link_revoke','open',p_booking.mentor_id,p_booking.slot_id,'external',v_detail.meeting_url);
    else
      insert into public.mentor_link_revocations(task_kind,status,mentor_id,slot_id)
      values('contact_only','open',p_booking.mentor_id,p_booking.slot_id);
    end if;
    delete from public.mentor_booking_private_details where booking_id=p_booking.id;
  elsif p_contact_if_empty then
    insert into public.mentor_link_revocations(task_kind,status,mentor_id,slot_id)
    values('contact_only','open',p_booking.mentor_id,p_booking.slot_id);
  end if;
end $$;
revoke all on function public.mentor_queue_private_details(public.mentor_bookings,boolean) from public,anon,authenticated;

create or replace function public.cancel_mentor_booking(p_booking_id uuid,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_initial public.mentor_bookings%rowtype; v_booking public.mentor_bookings%rowtype; v_slot public.mentor_availability_slots%rowtype; v_hash text; v_saved public.mentor_booking_requests%rowtype; v_receipt jsonb;
begin
  if v_user is null then raise exception using errcode='42501',message='AUTH_REQUIRED'; end if;
  if p_request_id is null then raise exception using errcode='22023',message='REQUEST_ID_REQUIRED'; end if;
  perform 1 from auth.users where id=v_user for update;
  v_hash:=md5(jsonb_build_object('operation','cancel','booking_id',p_booking_id)::text);
  select * into v_saved from public.mentor_booking_requests where user_id=v_user and request_id=p_request_id;
  if found then if v_saved.operation<>'cancel' or v_saved.payload_hash<>v_hash then raise exception using errcode='P0001',message='IDEMPOTENCY_KEY_REUSED'; end if; return v_saved.receipt; end if;
  select * into v_initial from public.mentor_bookings where id=p_booking_id;
  if not found or v_initial.user_id<>v_user then raise exception using errcode='P0002',message='BOOKING_NOT_FOUND'; end if;
  perform 1 from public.mentor_profiles where id=v_initial.mentor_id for update;
  select * into v_booking from public.mentor_bookings where id=p_booking_id for update;
  select * into v_slot from public.mentor_availability_slots where id=v_booking.slot_id for update;
  if v_booking.status<>'confirmed' then raise exception using errcode='P0001',message='BOOKING_NOT_ACTIVE'; end if;
  if v_booking.start_at < now()+interval '24 hours' then raise exception using errcode='P0001',message='CANCELLATION_CUTOFF'; end if;
  update public.mentor_bookings set status='cancelled_by_user',admin_followup_status='needs_contact',updated_at=now() where id=p_booking_id returning * into v_booking;
  perform public.mentor_queue_private_details(v_booking,false);
  if exists(select 1 from public.mentor_link_revocations r where r.status='open' and r.mentor_id=v_slot.mentor_id and r.slot_id=v_slot.id) then
    update public.mentor_availability_slots set status='blocked' where id=v_slot.id;
  elsif v_slot.start_at >= now()+interval '2 hours' and v_slot.start_at <= now()+interval '90 days' and public.mentor_time_is_available(v_slot.mentor_id,v_user,v_slot.start_at,v_slot.end_at,null) then
    update public.mentor_availability_slots set status='open' where id=v_slot.id;
  else update public.mentor_availability_slots set status='cancelled' where id=v_slot.id; end if;
  v_receipt:=jsonb_build_object('booking_id',p_booking_id,'status','cancelled_by_user','slot_id',v_slot.id);
  insert into public.mentor_booking_requests values(v_user,p_request_id,'cancel',v_hash,v_receipt,now());
  return v_receipt;
end $$;

create or replace function public.reschedule_mentor_booking(p_booking_id uuid,p_new_slot_id uuid,p_expected_slot_revision integer,p_expected_offer_revision integer,p_expected_price_minor bigint,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_original public.mentor_bookings%rowtype; v_booking public.mentor_bookings%rowtype; v_source public.mentor_availability_slots%rowtype; v_target public.mentor_availability_slots%rowtype; v_offer public.mentor_offerings%rowtype; v_mentor uuid; v_hash text; v_saved public.mentor_booking_requests%rowtype; v_new uuid; v_receipt jsonb;
begin
  if v_user is null then raise exception using errcode='42501',message='AUTH_REQUIRED'; end if;
  if p_request_id is null then raise exception using errcode='22023',message='REQUEST_ID_REQUIRED'; end if;
  perform 1 from auth.users where id=v_user for update;
  v_hash:=md5(jsonb_build_object('operation','reschedule','booking_id',p_booking_id,'new_slot_id',p_new_slot_id,'slot_revision',p_expected_slot_revision,'offer_revision',p_expected_offer_revision,'price',p_expected_price_minor)::text);
  select * into v_saved from public.mentor_booking_requests where user_id=v_user and request_id=p_request_id;
  if found then if v_saved.operation<>'reschedule' or v_saved.payload_hash<>v_hash then raise exception using errcode='P0001',message='IDEMPOTENCY_KEY_REUSED'; end if; return v_saved.receipt; end if;
  select * into v_original from public.mentor_bookings where id=p_booking_id;
  if not found or v_original.user_id<>v_user then raise exception using errcode='P0002',message='BOOKING_NOT_FOUND'; end if;
  if p_new_slot_id=v_original.slot_id then raise exception using errcode='P0001',message='SOURCE_SLOT_TARGET'; end if;
  select mentor_id into v_mentor from public.mentor_availability_slots where id=p_new_slot_id;
  if v_mentor is distinct from v_original.mentor_id then raise exception using errcode='P0001',message='SAME_MENTOR_REQUIRED'; end if;
  perform 1 from public.mentor_profiles where id=v_mentor for update;
  select * into v_booking from public.mentor_bookings where id=p_booking_id for update;
  if v_booking.status<>'confirmed' or v_booking.start_at<now()+interval '24 hours' then raise exception using errcode='P0001',message='RESCHEDULE_CUTOFF'; end if;
  perform 1 from public.mentor_availability_slots where id in (v_booking.slot_id,p_new_slot_id) order by id for update;
  select * into v_source from public.mentor_availability_slots where id=v_booking.slot_id;
  select * into v_target from public.mentor_availability_slots where id=p_new_slot_id;
  select * into v_offer from public.mentor_offerings where id=v_target.offering_id;
  if v_target.status<>'open' or v_target.revision<>p_expected_slot_revision or v_offer.revision<>p_expected_offer_revision or v_offer.price_minor<>p_expected_price_minor or v_offer.id<>v_booking.offering_id then raise exception using errcode='P0001',message='OFFER_OR_SLOT_CHANGED'; end if;
  if v_target.start_at<now()+interval '2 hours' or v_target.start_at>now()+interval '90 days' then raise exception using errcode='P0001',message='BOOKING_WINDOW'; end if;
  if not public.mentor_time_is_available(v_mentor,v_user,v_target.start_at,v_target.end_at,p_booking_id) then raise exception using errcode='P0001',message='SLOT_CONFLICT'; end if;
  update public.mentor_bookings set status='cancelled_by_user',admin_followup_status='needs_contact',updated_at=now() where id=p_booking_id returning * into v_booking;
  perform public.mentor_queue_private_details(v_booking,false);
  if exists(select 1 from public.mentor_link_revocations r where r.status='open' and r.mentor_id=v_source.mentor_id and r.slot_id=v_source.id) then update public.mentor_availability_slots set status='blocked' where id=v_source.id;
  elsif v_source.start_at>=now()+interval '2 hours' and v_source.start_at<=now()+interval '90 days' and public.mentor_time_is_available(v_source.mentor_id,v_user,v_source.start_at,v_source.end_at,null) then update public.mentor_availability_slots set status='open' where id=v_source.id;
  else update public.mentor_availability_slots set status='cancelled' where id=v_source.id; end if;
  v_new:=gen_random_uuid();
  insert into public.mentor_bookings(id,user_id,mentor_id,offering_id,slot_id,offer_revision,slot_revision,price_minor,currency,duration_minutes,start_at,end_at)
  values(v_new,v_user,v_mentor,v_offer.id,v_target.id,v_offer.revision,v_target.revision,v_offer.price_minor,v_offer.currency,v_offer.duration_minutes,v_target.start_at,v_target.end_at);
  v_receipt:=jsonb_build_object('booking_id',v_new,'previous_booking_id',p_booking_id,'status','confirmed','slot_id',v_target.id,'mentor_id',v_mentor,'start_at',v_target.start_at,'end_at',v_target.end_at,'price_minor',v_offer.price_minor,'currency',v_offer.currency,'duration_minutes',v_offer.duration_minutes);
  insert into public.mentor_booking_requests values(v_user,p_request_id,'reschedule',v_hash,v_receipt,now());
  return v_receipt;
end $$;

create or replace function public.get_mentor_booking_details(p_booking_id uuid)
returns table(meeting_url text,instructions text) language sql stable security definer set search_path='' as $$
  select d.meeting_url,d.instructions from public.mentor_booking_private_details d join public.mentor_bookings b on b.id=d.booking_id
  where b.id=p_booking_id and b.user_id=(select auth.uid()) and b.status='confirmed'
$$;

create or replace function public.mentor_admin_action(p_action text,p_payload jsonb,p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_booking public.mentor_bookings%rowtype; v_initial public.mentor_bookings%rowtype; v_slot public.mentor_availability_slots%rowtype; v_task public.mentor_link_revocations%rowtype; v_url text; v_instructions text; v_result jsonb; v_user uuid; v_mentor uuid;
begin
  if v_actor is null or not public.is_platform_admin(v_actor) then raise exception using errcode='42501',message='PLATFORM_ADMIN_REQUIRED'; end if;
  if p_action not in ('upsert_mentor','archive_mentor','upsert_contact','upsert_category','archive_category','upsert_specialty','archive_specialty','upsert_offering','archive_offering','create_slot','block_slot','reopen_slot','set_meeting_details','clear_meeting_details','confirm_revocation','set_followup','cancel_booking','complete_booking','no_show') then raise exception using errcode='22023',message='ADMIN_ACTION_NOT_ALLOWED'; end if;
  if p_action in ('set_meeting_details','clear_meeting_details','cancel_booking','complete_booking','no_show','set_followup') then
    select * into v_initial from public.mentor_bookings where id=(p_payload->>'booking_id')::uuid;
    if not found then raise exception using errcode='P0002',message='BOOKING_NOT_FOUND'; end if;
    v_user:=v_initial.user_id; v_mentor:=v_initial.mentor_id;
    perform 1 from auth.users where id=v_user for update;
    perform 1 from public.mentor_profiles where id=v_mentor for update;
    select * into v_booking from public.mentor_bookings where id=v_initial.id for update;
    select * into v_slot from public.mentor_availability_slots where id=v_booking.slot_id for update;
  end if;
  case p_action
  when 'upsert_mentor' then
    if p_payload ? 'id' then
      perform 1 from public.mentor_profiles where id=(p_payload->>'id')::uuid for update;
      if coalesce(p_payload->>'status','') in ('draft','archived') and exists(select 1 from public.mentor_bookings where mentor_id=(p_payload->>'id')::uuid and status='confirmed' and start_at>now()) then raise exception using errcode='P0001',message='CANCEL_UPCOMING_BOOKINGS_FIRST'; end if;
      update public.mentor_profiles set display_name=p_payload->>'display_name',slug=p_payload->>'slug',bio=coalesce(p_payload->>'bio',''),timezone=coalesce(p_payload->>'timezone',timezone),status=coalesce(p_payload->>'status',status),revision=revision+1,updated_at=now() where id=(p_payload->>'id')::uuid returning id into v_mentor;
      if coalesce(p_payload->>'status','') in ('draft','archived') then
        update public.mentor_availability_slots set status='cancelled' where mentor_id=v_mentor and status='open';
        update public.mentor_offerings set is_active=false,updated_at=now() where mentor_id=v_mentor and is_active;
      end if;
    else insert into public.mentor_profiles(display_name,slug,bio,timezone,status) values(p_payload->>'display_name',p_payload->>'slug',coalesce(p_payload->>'bio',''),coalesce(p_payload->>'timezone','UTC'),coalesce(p_payload->>'status','draft')) returning id into v_mentor; end if;
    v_result:=jsonb_build_object('mentor_id',v_mentor);
  when 'archive_mentor' then
    v_mentor:=(p_payload->>'mentor_id')::uuid;
    perform 1 from public.mentor_profiles where id=v_mentor for update;
    if exists(select 1 from public.mentor_bookings where mentor_id=(p_payload->>'mentor_id')::uuid and status='confirmed' and start_at>now()) then raise exception using errcode='P0001',message='CANCEL_UPCOMING_BOOKINGS_FIRST'; end if;
    update public.mentor_profiles set status='archived',updated_at=now() where id=v_mentor;
    update public.mentor_availability_slots set status='cancelled' where mentor_id=v_mentor and status='open';
    update public.mentor_offerings set is_active=false,updated_at=now() where mentor_id=v_mentor and is_active;
    v_result:='{"archived":true}'::jsonb;
  when 'upsert_contact' then
    perform 1 from public.mentor_profiles where id=(p_payload->>'mentor_id')::uuid for update;
    insert into public.mentor_private_contacts(mentor_id,email,phone,preferred_contact,photo_path) values((p_payload->>'mentor_id')::uuid,p_payload->>'email',p_payload->>'phone',p_payload->>'preferred_contact',p_payload->>'photo_path') on conflict(mentor_id) do update set email=coalesce(excluded.email,mentor_private_contacts.email),phone=coalesce(excluded.phone,mentor_private_contacts.phone),preferred_contact=coalesce(excluded.preferred_contact,mentor_private_contacts.preferred_contact),photo_path=coalesce(excluded.photo_path,mentor_private_contacts.photo_path),updated_at=now();
    v_result:='{"saved":true}'::jsonb;
  when 'upsert_category' then
    insert into public.mentor_categories(id,slug,name_en,name_ar,sort_order) values(coalesce((p_payload->>'id')::uuid,gen_random_uuid()),p_payload->>'slug',p_payload->>'name_en',p_payload->>'name_ar',coalesce((p_payload->>'sort_order')::integer,0)) on conflict(id) do update set slug=excluded.slug,name_en=excluded.name_en,name_ar=excluded.name_ar,sort_order=excluded.sort_order;
    v_result:=jsonb_build_object('category_id',coalesce((p_payload->>'id')::uuid,(select id from public.mentor_categories where slug=p_payload->>'slug')));
  when 'archive_category' then update public.mentor_categories set archived_at=now() where id=(p_payload->>'category_id')::uuid; v_result:='{"archived":true}'::jsonb;
  when 'upsert_specialty' then
    insert into public.mentor_specialties(id,category_id,slug,name_en,name_ar,sort_order) values(coalesce((p_payload->>'id')::uuid,gen_random_uuid()),(p_payload->>'category_id')::uuid,p_payload->>'slug',p_payload->>'name_en',p_payload->>'name_ar',coalesce((p_payload->>'sort_order')::integer,0)) on conflict(id) do update set category_id=excluded.category_id,slug=excluded.slug,name_en=excluded.name_en,name_ar=excluded.name_ar,sort_order=excluded.sort_order;
    v_result:='{"saved":true}'::jsonb;
  when 'archive_specialty' then update public.mentor_specialties set archived_at=now() where id=(p_payload->>'specialty_id')::uuid; v_result:='{"archived":true}'::jsonb;
  when 'upsert_offering' then
    if p_payload ? 'id' and exists(select 1 from public.mentor_offerings where id=(p_payload->>'id')::uuid) then raise exception using errcode='P0001',message='OFFERING_IMMUTABLE_CREATE_NEW_REVISION'; end if;
    perform 1 from public.mentor_profiles where id=(p_payload->>'mentor_id')::uuid for update;
    insert into public.mentor_offerings(id,mentor_id,category_id,specialty_id,title_en,title_ar,description_en,description_ar,duration_minutes,price_minor,currency,modality,revision,is_active)
    values(coalesce((p_payload->>'id')::uuid,gen_random_uuid()),(p_payload->>'mentor_id')::uuid,(p_payload->>'category_id')::uuid,(p_payload->>'specialty_id')::uuid,p_payload->>'title_en',p_payload->>'title_ar',coalesce(p_payload->>'description_en',''),coalesce(p_payload->>'description_ar',''),(p_payload->>'duration_minutes')::integer,(p_payload->>'price_minor')::bigint,p_payload->>'currency',p_payload->>'modality',coalesce((p_payload->>'revision')::integer,1),coalesce((p_payload->>'is_active')::boolean,true)) returning id into v_mentor;
    v_result:=jsonb_build_object('offering_id',v_mentor);
  when 'archive_offering' then
    select mentor_id into v_mentor from public.mentor_offerings where id=(p_payload->>'offering_id')::uuid;
    if v_mentor is null then raise exception using errcode='P0002',message='OFFERING_NOT_FOUND'; end if;
    perform 1 from public.mentor_profiles where id=v_mentor for update;
    update public.mentor_offerings set is_active=false,updated_at=now() where id=(p_payload->>'offering_id')::uuid;
    v_result:='{"archived":true}'::jsonb;
  when 'create_slot' then
    select mentor_id into v_mentor from public.mentor_offerings where id=(p_payload->>'offering_id')::uuid and is_active;
    if v_mentor is null then raise exception using errcode='P0002',message='OFFERING_NOT_FOUND'; end if;
    perform 1 from public.mentor_profiles where id=v_mentor for update;
    insert into public.mentor_availability_slots(mentor_id,offering_id,start_at,end_at,timezone,revision)
    select v_mentor,o.id,(p_payload->>'start_at')::timestamptz,(p_payload->>'start_at')::timestamptz+o.duration_minutes*interval '1 minute',p_payload->>'timezone',1 from public.mentor_offerings o where o.id=(p_payload->>'offering_id')::uuid
    and (p_payload->>'start_at')::timestamptz>=now()+interval '2 hours' and (p_payload->>'start_at')::timestamptz<=now()+interval '90 days'
    returning id into v_slot.id;
    if v_slot.id is null then raise exception using errcode='P0001',message='SLOT_OUTSIDE_BOOKING_WINDOW'; end if;
    v_result:=jsonb_build_object('slot_id',v_slot.id);
  when 'block_slot' then
    select mentor_id into v_mentor from public.mentor_availability_slots where id=(p_payload->>'slot_id')::uuid;
    if v_mentor is null then raise exception using errcode='P0002',message='SLOT_NOT_FOUND'; end if;
    perform 1 from public.mentor_profiles where id=v_mentor for update;
    if exists(select 1 from public.mentor_bookings where slot_id=(p_payload->>'slot_id')::uuid and status='confirmed') then raise exception using errcode='P0001',message='SLOT_HAS_CONFIRMED_BOOKING'; end if;
    update public.mentor_availability_slots set status='blocked',revision=revision+1 where id=(p_payload->>'slot_id')::uuid and status='open'; v_result:='{"blocked":true}'::jsonb;
  when 'reopen_slot' then
    select mentor_id into v_mentor from public.mentor_availability_slots where id=(p_payload->>'slot_id')::uuid;
    if v_mentor is null then raise exception using errcode='P0002',message='SLOT_NOT_FOUND'; end if;
    perform 1 from public.mentor_profiles where id=v_mentor for update;
    if exists(select 1 from public.mentor_link_revocations where slot_id=(p_payload->>'slot_id')::uuid and status='open') then raise exception using errcode='P0001',message='REVOCATIONS_PENDING'; end if;
    if exists(select 1 from public.mentor_bookings where slot_id=(p_payload->>'slot_id')::uuid and status='confirmed') then raise exception using errcode='P0001',message='SLOT_HAS_CONFIRMED_BOOKING'; end if;
    if not public.mentor_time_is_available(v_mentor,gen_random_uuid(),(select start_at from public.mentor_availability_slots where id=(p_payload->>'slot_id')::uuid),(select end_at from public.mentor_availability_slots where id=(p_payload->>'slot_id')::uuid),null) then raise exception using errcode='P0001',message='SLOT_CONFLICT'; end if;
    update public.mentor_availability_slots set status='open',revision=revision+1 where id=(p_payload->>'slot_id')::uuid and status='blocked' and start_at>=now()+interval '2 hours' and start_at<=now()+interval '90 days';
    if not found then raise exception using errcode='P0001',message='SLOT_CANNOT_REOPEN'; end if;
    v_result:='{"reopened":true}'::jsonb;
  when 'set_meeting_details' then
    if v_booking.status<>'confirmed' then raise exception using errcode='P0001',message='BOOKING_NOT_ACTIVE'; end if;
    v_url:=nullif(p_payload->>'url',''); v_instructions:=nullif(p_payload->>'instructions','');
    if v_url is not null and (v_url !~ '^https://[^[:space:]]+$' or v_url ~* '(@|[?&](email|attendee|participant)=)') then raise exception using errcode='22023',message='MEETING_URL_MUST_BE_NON_IDENTIFYING_HTTPS'; end if;
    if v_url is null and v_instructions is null then raise exception using errcode='22023',message='MEETING_DETAILS_REQUIRED'; end if;
    if exists(select 1 from public.mentor_booking_private_details where booking_id=v_booking.id) then perform public.mentor_queue_private_details(v_booking,false); end if;
    insert into public.mentor_booking_private_details(booking_id,meeting_url,instructions) values(v_booking.id,v_url,v_instructions) on conflict(booking_id) do update set meeting_url=excluded.meeting_url,instructions=excluded.instructions,issued_at=now();
    update public.mentor_bookings set admin_followup_status='details_ready',updated_at=now() where id=v_booking.id;
    v_result:='{"details_saved":true}'::jsonb;
  when 'clear_meeting_details' then perform public.mentor_queue_private_details(v_booking,false); update public.mentor_availability_slots set status='blocked' where id=v_slot.id; v_result:='{"cleared":true}'::jsonb;
  when 'confirm_revocation' then
    select * into v_task from public.mentor_link_revocations where id=(p_payload->>'task_id')::uuid for update;
    if not found or v_task.status<>'open' then raise exception using errcode='P0002',message='REVOCATION_TASK_NOT_OPEN'; end if;
    update public.mentor_link_revocations set status='completed',secret_to_revoke=null,completed_at=now() where id=v_task.id;
    v_result:='{"completed":true}'::jsonb;
  when 'set_followup' then update public.mentor_bookings set admin_followup_status=(p_payload->>'status'),updated_at=now() where id=v_booking.id and p_payload->>'status' in ('contacted','closed'); v_result:='{"updated":true}'::jsonb;
  when 'cancel_booking' then
    if nullif(btrim(p_reason),'') is null then raise exception using errcode='22023',message='REASON_REQUIRED'; end if;
    if v_booking.status<>'confirmed' then raise exception using errcode='P0001',message='BOOKING_NOT_ACTIVE'; end if;
    update public.mentor_bookings set status='cancelled_by_admin',admin_followup_status='needs_contact',cancellation_reason=p_reason,updated_at=now() where id=v_booking.id returning * into v_booking;
    perform public.mentor_queue_private_details(v_booking,true); update public.mentor_availability_slots set status='blocked' where id=v_slot.id;
    v_result:='{"cancelled":true}'::jsonb;
  when 'complete_booking' then
    if v_booking.status<>'confirmed' or v_booking.end_at>now() then raise exception using errcode='P0001',message='SESSION_NOT_FINISHED'; end if;
    update public.mentor_bookings set status='completed',updated_at=now() where id=v_booking.id returning * into v_booking; perform public.mentor_queue_private_details(v_booking,false); v_result:='{"completed":true}'::jsonb;
  when 'no_show' then
    if v_booking.status<>'confirmed' or v_booking.end_at>now() then raise exception using errcode='P0001',message='SESSION_NOT_FINISHED'; end if;
    update public.mentor_bookings set status='no_show',updated_at=now() where id=v_booking.id returning * into v_booking; perform public.mentor_queue_private_details(v_booking,false); v_result:='{"no_show":true}'::jsonb;
  end case;
  insert into public.audit_log(actor,action,target,reason,diff,workspace_id,result)
  values(v_actor,'mentor_'||p_action,jsonb_build_object('mentor_id',coalesce(v_mentor,v_booking.mentor_id), 'slot_id',v_slot.id, 'task_id',v_task.id),nullif(p_reason,''),jsonb_build_object('result',v_result),null,'ok');
  return v_result;
end $$;

create or replace function public.mentor_auth_user_before_delete()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_booking public.mentor_bookings%rowtype; v_mentor_id uuid;
begin
  perform 1 from auth.users where id=old.id for update;
  for v_mentor_id in select distinct b.mentor_id from public.mentor_bookings b where b.user_id=old.id order by b.mentor_id loop
    perform 1 from public.mentor_profiles where id=v_mentor_id for update;
  end loop;
  perform 1 from public.mentor_bookings where user_id=old.id order by id for update;
  perform 1 from public.mentor_availability_slots s where s.id in (select b.slot_id from public.mentor_bookings b where b.user_id=old.id) order by s.id for update;
  for v_booking in select * from public.mentor_bookings where user_id=old.id order by id loop
    if v_booking.status='confirmed' and v_booking.start_at>now() then
      update public.mentor_availability_slots set status='blocked' where id=v_booking.slot_id;
      perform public.mentor_queue_private_details(v_booking,true);
    else
      perform public.mentor_queue_private_details(v_booking,false);
    end if;
  end loop;
  return old;
end $$;
drop trigger if exists mentor_auth_user_delete_guard on auth.users;
create trigger mentor_auth_user_delete_guard before delete on auth.users for each row execute function public.mentor_auth_user_before_delete();

revoke all on function public.book_mentor_slot(uuid,integer,integer,bigint,uuid) from public,anon;
grant execute on function public.book_mentor_slot(uuid,integer,integer,bigint,uuid) to authenticated;
revoke all on function public.cancel_mentor_booking(uuid,uuid) from public,anon;
grant execute on function public.cancel_mentor_booking(uuid,uuid) to authenticated;
revoke all on function public.reschedule_mentor_booking(uuid,uuid,integer,integer,bigint,uuid) from public,anon;
grant execute on function public.reschedule_mentor_booking(uuid,uuid,integer,integer,bigint,uuid) to authenticated;
revoke all on function public.get_mentor_booking_details(uuid) from public,anon;
grant execute on function public.get_mentor_booking_details(uuid) to authenticated;
revoke all on function public.mentor_admin_action(text,jsonb,text) from public,anon;
grant execute on function public.mentor_admin_action(text,jsonb,text) to authenticated;
revoke all on function public.mentor_auth_user_before_delete() from public,anon,authenticated;

-- Run this in your Supabase project's SQL Editor.
-- Safe to re-run: uses IF NOT EXISTS for tables and drops policies before recreating them.

-- ===================================================================
-- PROJECTS
-- ===================================================================
alter table projects add column if not exists project_code text; -- legacy: district imports used to mint local codes (SUKE-01…); the site now shows the district report id from projects.id ("<slug>-d3292-<reportId>") instead

create table if not exists projects (
  id text primary key,
  club_slug text not null,
  title text not null,
  category text,
  date text,
  location text,
  summary text,
  body text,
  cover text,
  gallery jsonb default '[]'::jsonb,
  attendees int,
  volunteer_hours numeric,
  duration text,
  jointly_with text,
  host_status text,
  updated bigint
);
alter table projects enable row level security;

-- If projects already existed before this update, run these once:
-- alter table projects add column if not exists attendees int;
-- alter table projects add column if not exists volunteer_hours numeric;
-- alter table projects add column if not exists duration text;
-- alter table projects add column if not exists jointly_with text;
-- alter table projects add column if not exists host_status text;
drop policy if exists "Public can view projects" on projects;
drop policy if exists "Anon can write projects" on projects;
create policy "Public can view projects" on projects for select using (true);
create policy "Anon can write projects" on projects for all using (true) with check (true);

-- ===================================================================
-- CLUB PROFILES — editable BOD, about, vision, goals per club
-- ===================================================================
create table if not exists club_profiles (
  club_slug text primary key,
  board jsonb default '[]'::jsonb,
  about text,
  vision text,
  goals jsonb default '[]'::jsonb,
  members jsonb default '[]'::jsonb,
  updated bigint
);
alter table club_profiles enable row level security;
drop policy if exists "Public can view club_profiles" on club_profiles;
drop policy if exists "Anon can write club_profiles" on club_profiles;
create policy "Public can view club_profiles" on club_profiles for select using (true);
create policy "Anon can write club_profiles" on club_profiles for all using (true) with check (true);

-- ===================================================================
-- EVENTS
-- ===================================================================
create table if not exists events (
  id text primary key,
  title text not null,
  event_date text,
  description text,
  rsvp_link text,
  updated bigint
);
alter table events enable row level security;
drop policy if exists "Public can view events" on events;
drop policy if exists "Anon can write events" on events;
create policy "Public can view events" on events for select using (true);
create policy "Anon can write events" on events for all using (true) with check (true);

-- ===================================================================
-- GUIDES
-- ===================================================================
create table if not exists guides (
  id text primary key,
  title text not null,
  category text,
  description text,
  file_name text,
  file_data text,
  updated bigint
);
alter table guides enable row level security;
drop policy if exists "Public can view guides" on guides;
drop policy if exists "Anon can write guides" on guides;
create policy "Public can view guides" on guides for select using (true);
create policy "Anon can write guides" on guides for all using (true) with check (true);

-- ===================================================================
-- BAROMETER
-- ===================================================================
create table if not exists barometer (
  club_slug text primary key,
  checked_items jsonb default '[]'::jsonb,
  updated bigint
);
alter table barometer enable row level security;
drop policy if exists "Public can view barometer" on barometer;
drop policy if exists "Anon can write barometer" on barometer;
create policy "Public can view barometer" on barometer for select using (true);
create policy "Anon can write barometer" on barometer for all using (true) with check (true);

-- ===================================================================
-- LEADERSHIP — current zonal team (ZRR, Secretary, etc.)
-- ===================================================================
create table if not exists leadership (
  id text primary key,
  role text not null,
  role_full text not null,
  name text not null,
  club text,
  bio text,
  photo text,
  sort_order int default 0,
  updated bigint
);
alter table leadership enable row level security;
alter table leadership add column if not exists club text;
drop policy if exists "Public can view leadership" on leadership;
drop policy if exists "Anon can write leadership" on leadership;
create policy "Public can view leadership" on leadership for select using (true);
create policy "Anon can write leadership" on leadership for all using (true) with check (true);

-- ===================================================================
-- ZRRS — ZRR history timeline
-- ===================================================================
create table if not exists zrrs (
  id text primary key,
  name text not null,
  years text not null,
  sort_order int default 0,
  is_current boolean default false,
  club text,
  bio text,
  photo text,
  updated bigint
);
alter table zrrs enable row level security;
alter table zrrs add column if not exists club text;
drop policy if exists "Public can view zrrs" on zrrs;
drop policy if exists "Anon can write zrrs" on zrrs;
create policy "Public can view zrrs" on zrrs for select using (true);
create policy "Anon can write zrrs" on zrrs for all using (true) with check (true);

-- ===================================================================
-- CLUB MINUTES
-- ===================================================================
create table if not exists club_minutes (
  id text primary key,
  club_slug text not null,
  data jsonb not null default '{}'::jsonb,
  updated bigint
);
alter table club_minutes enable row level security;
drop policy if exists "Public can view club_minutes" on club_minutes;
drop policy if exists "Anon can write club_minutes" on club_minutes;
create policy "Public can view club_minutes" on club_minutes for select using (true);
create policy "Anon can write club_minutes" on club_minutes for all using (true) with check (true);

-- ===================================================================
-- CLUB TRANSACTIONS (Treasury)
-- ===================================================================
create table if not exists club_transactions (
  id text primary key,
  club_slug text not null,
  date text,
  type text,
  category text,
  description text,
  amount numeric,
  updated bigint
);
alter table club_transactions enable row level security;
drop policy if exists "Public can view club_transactions" on club_transactions;
drop policy if exists "Anon can write club_transactions" on club_transactions;
create policy "Public can view club_transactions" on club_transactions for select using (true);
create policy "Anon can write club_transactions" on club_transactions for all using (true) with check (true);

-- ===================================================================
-- GUEST VISIT REQUESTS (join.html "Request a guest visit" form)
-- ===================================================================
create table if not exists guest_requests (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  fullname text not null,
  email text not null,
  preferred_club text,
  phone text,
  message text,
  status text not null default 'new'
);
alter table guest_requests enable row level security;
drop policy if exists "Public can view guest_requests" on guest_requests;
drop policy if exists "Anon can write guest_requests" on guest_requests;
create policy "Public can view guest_requests" on guest_requests for select using (true);
create policy "Anon can write guest_requests" on guest_requests for all using (true) with check (true);

-- ===================================================================
-- MEMBERSHIP APPLICATIONS (join.html membership form)
-- ===================================================================
create table if not exists membership_applications (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  fullname text not null,
  email text not null,
  phone text,
  age text,
  dob text,
  bloodgroup text,
  occupation text,
  institution text,
  preferred_club text,
  interests text,
  reason text,
  contribution text,
  prior_experience text,
  referral text,
  status text not null default 'new'
);
alter table membership_applications enable row level security;
drop policy if exists "Public can view membership_applications" on membership_applications;
drop policy if exists "Anon can write membership_applications" on membership_applications;
create policy "Public can view membership_applications" on membership_applications for select using (true);
create policy "Anon can write membership_applications" on membership_applications for all using (true) with check (true);

-- Club Admin -> Club Page: full district member roster with bio data.
--
-- Filled nightly by sync/sync_clubs.py from the district portal membersList.
-- Displayed ONLY in the Club Admin section (no public page reads it), but the
-- site's anon key is public, so this is display-restricted, not access-locked.
--
-- Run once in the Supabase SQL editor (project pdlolyghlgztjrpxwytl).

alter table club_profiles
  add column if not exists members jsonb default '[]'::jsonb;

comment on column club_profiles.members is
  'Admin-only district roster: district_id, name, role, photo, blood_group, profession, email, phone, status, zone, club, joined';

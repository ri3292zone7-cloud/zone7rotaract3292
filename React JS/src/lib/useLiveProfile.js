import { useEffect, useState } from 'react';

/*
 * Live club profile (vision/goals/board) from Supabase via zone7-data.js,
 * which the club demo pages already load. Falls back to null so callers keep
 * their static snapshot. zone7-data.js declares ZONE7_DB as a lexical
 * (const) global, so window.ZONE7_DB is undefined — use the bare global
 * behind a typeof guard.
 */
export default function useLiveProfile(slug) {
  const [profile, setProfile] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const db = typeof ZONE7_DB !== 'undefined' ? ZONE7_DB : window.ZONE7_DB;
        if (db?.getClubProfile) {
          const p = await db.getClubProfile(slug);
          if (alive && p) setProfile(p);
        }
      } catch {
        /* static fallback stays */
      }
    })();
    return () => {
      alive = false;
    };
  }, [slug]);
  return profile;
}

export const GOAL_LABEL = { inprogress: 'In progress', completed: 'Completed', canceled: 'Canceled' };

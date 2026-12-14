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

/* Rotary years turn over on 1 July. The demo islands show only the current
   year's missions, so the cutoff is derived at runtime instead of being
   frozen to the season this page was built in. */
export function currentRYStart(now = new Date()) {
  const year = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}-07-01`;
}

export function useLiveProjects(slug, ryStart = currentRYStart()) {
  const [projects, setProjects] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const db = typeof ZONE7_DB !== 'undefined' ? ZONE7_DB : window.ZONE7_DB;
        if (!db?.getProjects) return;
        const rows = await db.getProjects(slug, { limit: 100 });
        const inYear = rows
          .filter((p) => p.date && String(p.date).slice(0, 10) >= ryStart)
          .sort((a, b) => String(b.date).localeCompare(String(a.date)));
        if (alive && inYear.length) setProjects(inYear);
      } catch {
        /* static snapshot stays */
      }
    })();
    return () => {
      alive = false;
    };
  }, [slug, ryStart]);
  return projects;
}

export const GOAL_LABEL = { inprogress: 'In progress', completed: 'Completed', canceled: 'Canceled' };

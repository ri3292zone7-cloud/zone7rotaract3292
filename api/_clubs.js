/* Zone 7 inboxes used by the server-side mail sender.
   Recipients are resolved here, never from the request body, so the
   endpoint can only address the zone team and its own clubs. */

export const ZONE_EMAIL = "ri3292zone7@gmail.com";

export const CLUB_EMAILS = {
  balkumari: { name: "Rotaract Club of Balkumari", primary: "balkumari@rotaract3292.org", alternates: ["rotaractclubofbalkumari@gmail.com"] },
  baneshwor: { name: "Rotaract Club of Baneshwor", primary: "baneshwor@rotaract3292.org", alternates: ["rcbaneshwor@gmail.com"] },
  liberty: { name: "Rotaract Club of Liberty College", primary: "libertycollege@rotaract3292.org", alternates: ["raclibertycollege123@gmail.com"] },
  kathmanduwest: { name: "Rotaract Club of Kathmandu West", primary: "kathmanduwest@rotaract3292.org", alternates: [] },
  kathmanduheight: { name: "Rotaract Club of Kathmandu Height", primary: "kathmanduheight@rotaract3292.org", alternates: [] },
  sankhu: { name: "Rotaract Club of Sankhu", primary: "sankhu@rotaract3292.org", alternates: ["Rotaractclubofsankhu@gmail.com"] },
  newroadcity: { name: "Rotaract Club of New Road City Kathmandu", primary: "NewRoadCityKathmandu@rotaract3292.org", alternates: ["racnewroadcitykathmandu@gmail.com"] },
  sukedhara: { name: "Rotaract Club of Sukedhara", primary: "sukedhara@rotaract3292.org", alternates: ["s.sukedhara@rotaract3292.org"] },
  tripureswor: { name: "Rotaract Club of Tripureswor", primary: "tripureshwor@rotaract3292.org", alternates: [] }
};

/* mode: "zone" | "all" | "club" (slug). Returns null for an unknown club. */
export function resolveRecipients(mode, slug) {
  if (mode === "zone") {
    return { to: [ZONE_EMAIL], bcc: [], label: "Zone 7" };
  }
  if (mode === "all") {
    return { to: [ZONE_EMAIL], bcc: Object.values(CLUB_EMAILS).map((c) => c.primary), label: "Zone 7 and all nine clubs" };
  }
  if (mode === "club") {
    const club = CLUB_EMAILS[slug];
    if (!club) return null;
    return { to: [club.primary], bcc: club.alternates.slice(), label: club.name };
  }
  return null;
}

/* ===================================================================
   Zone 7 Rotaract — shared data layer (Supabase-backed)
   Used by club.html, project.html, /admin

   SETUP: fill in SUPABASE_URL and SUPABASE_ANON_KEY below, from your
   Supabase project's Settings → API page. Run supabase_schema.sql in
   the SQL Editor once before this will work.

   Every page only talks to ZONE7_DB below — this is the one file that
   changes if you ever swap backends.
=================================================================== */

const SUPABASE_URL = "https://pdlolyghlgztjrpxwytl.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_MNRC6w2H8lZ9OANmmntZaQ__OBFwqCj";

/* Media path normalizer — DB rows may hold legacy paths (team/…, /logos/…)
   from before the 2026 media reorg; always render through this. */
if(typeof zone7MediaPath !== "function"){
  window.zone7MediaPath = function(p){
    if(!p) return "";
    const s = String(p);
    /* Portraits committed under /media win over storage URLs, so a full or
       restricted Supabase bucket can never hide a key face. Matched on the
       normalised file name; add a line whenever a portrait is committed. */
    const face = s.split("?")[0].split("/").pop().toLowerCase().replace(/[^a-z0-9]/g, "");
    if(face.indexOf("rajaybajracharya") !== -1) return "/media/members/sukedhara-rajay-bajracharya.jpg";
    if(/^(https?:)?\/\//.test(s) || /^data:/.test(s)) return s;
    const t = s.replace(/^\/+/, "");
    if(t.startsWith("media/")) return "/" + t;
    if(/^(images|logos|team|guides|magazine|libs|docs|vendor)\//.test(t)) return "/media/" + t;
    return "/" + t;
  };
}

const CLUB_DIRECTORY = {
  balkumari:        { name:"Rotaract Club of Balkumari",              ig:"rac_balkumari",              logo:"media/logos/balkumari.jpg" },
  baneshwor:         { name:"Rotaract Club of Baneshwor",               ig:"racbaneshwor",                logo:"media/logos/baneshwor.jpg" },
  liberty:           { name:"Rotaract Club of Liberty College",         ig:"rotaractcluboflibertycollege", logo:"media/logos/liberty.jpg" },
  kathmanduwest:     { name:"Rotaract Club of Kathmandu West",          ig:"kathmanduwest",               logo:"media/logos/kathmanduwest.jpg" },
  kathmanduheight:   { name:"Rotaract Club of Kathmandu Height",        ig:"rackathmanduheight",          logo:"media/logos/kathmanduheight.jpg" },
  sankhu:            { name:"Rotaract Club of Sankhu",                  ig:"racsankhu",                   logo:"media/logos/sankhu.jpg" },
  newroadcity:       { name:"Rotaract Club of New Road City Kathmandu", ig:"racnewroadcity1",             logo:"media/logos/newroadcity.jpg" },
  sukedhara:         { name:"Rotaract Club of Sukedhara",               ig:"rac_sukedhara",               logo:"media/logos/sukedhara.jpg" },
  tripureswor:       { name:"Rotaract Club of Tripureswor",             ig:"ractripureswor",              logo:"media/logos/tripureswor.jpg" }
};

/* The district portal's canonical Avenue list (my.rotaract3292.org report
   list filter, seen 2026-12-17). `projects.category` stores THESE values:
   the portal also has a separate detailed "Project Category" (Blood
   Donation, Dental Camp, …) which the sync used to store by mistake —
   backfill_avenues.py rewrote every report to its portal avenue.
   This list feeds the admin Avenue filter and the project form. */
const PORTAL_AVENUES = [
  "Membership Development", "Club Administration", "Service Project",
  "International Service", "Professional Development", "Finance",
  "The Rotary Foundation", "Public Image", "Young Leaders Contact"
];

/* Demo login gate — front-end only. Anyone who reads this file can see
   these, so treat them as "keep casual visitors out," not real security.
   For real per-club security, move to Supabase Auth (happy to wire up
   if you want that later). */
/* Per-club letterhead defaults — used to auto-fill Meeting Minutes so
   secretaries don't retype sponsor/charter-date every time. Sourced from
   the same real club data shown on each club's public page. */
const CLUB_LETTERHEAD = {
  balkumari:       { sponsor:"Rotary Club of Butwal",         chartered:"18th October 2023" },
  baneshwor:       { sponsor:"Rotary Club of Baneshwor",      chartered:"13th October 2020" },
  liberty:         { sponsor:"Rotary Club of Nagarjun",       chartered:"1st May 2012" },
  kathmanduwest:   { sponsor:"Rotary Club of Kathmandu West", chartered:"10th September 2007" },
  kathmanduheight: { sponsor:"Rotary Club of Kathmandu Height", chartered:"6th January 2026" },
  sankhu:          { sponsor:"Rotary Club of Sankhu",         chartered:"25th June 2020" },
  newroadcity:     { sponsor:"Rotary Club of New Road City",  chartered:"1st September 2004" },
  sukedhara:       { sponsor:"Rotary Club of Nagarjun",       chartered:"1st July 2019" },
  tripureswor:     { sponsor:"Rotary Club of Tripureswor",    chartered:"24th November 2003" }
};

const CLUB_CREDENTIALS = {
  balkumari:       "balkumari2026",
  baneshwor:        "baneshwor2026",
  liberty:          "liberty2026",
  kathmanduwest:    "ktmwest2026",
  kathmanduheight:  "ktmheight2026",
  sankhu:           "sankhu2026",
  newroadcity:      "newroadcity2026",
  sukedhara:        "sukedhara2026",
  tripureswor:      "tripureswor2026"
};

/* Zonal team login — separate from club logins, used to manage the
   shared Guides for Clubs resource page. Same "front-end gate" caveat
   as club passwords above. */
const ZONAL_PASSWORD = "zone7admin2026";

/* Clubs that are University-Based (everyone else is Community-Based)
   — this decides which barometer a club sees in the admin dashboard. */
const UNIVERSITY_CLUBS = ["liberty"];

/* ===================================================================
   DISTRICT 3292 BAROMETER — RY 2026-27
   Two variants: Community-Based Clubs & University-Based Clubs.
   Items 1-7, 9-23, 25-27, 29-31(ish), 33-40 are shared/near-identical;
   a handful of items differ in wording, points, or targets between the
   two club types (noted per item). Each item can optionally carry an
   "auto" key naming a rule zone7AutoCheck() knows how to evaluate from
   a club's uploaded projects — everything else is self-reported by the
   club and meant to be confirmed later by the ZRR / Recognition Committee.
=================================================================== */
const BAROMETER_THRESHOLDS = [
  { min:96, max:100, label:"Star Excellence" },
  { min:86, max:95,  label:"Diamond Excellence" },
  { min:71, max:85,  label:"Premier Excellence" },
  { min:60, max:70,  label:"Distinguished Excellence" }
];

function zone7BarometerCategory(score){
  for(const t of BAROMETER_THRESHOLDS){ if(score >= t.min) return t.label; }
  return "Not Yet Rated";
}

const BAROMETER_GROUPS = [
  { key:"governance", label:"Governance & Foundations", icon:"🏛️" },
  { key:"meetings",   label:"Meetings & Development",   icon:"🎓" },
  { key:"reporting",  label:"Reporting & Compliance",    icon:"📋" },
  { key:"projects",   label:"Projects & District Events", icon:"🤝" },
  { key:"service",    label:"Service & Recognition",      icon:"🏆" }
];
function zone7BarometerGroup(id){
  if(id <= 7) return "governance";
  if(id <= 16) return "meetings";
  if(id <= 24) return "reporting";
  if(id <= 31) return "projects";
  return "service";
}

const BAROMETER_COMMUNITY = [
  {id:1,  points:2, verifier:"Zonal Rotaract Representative", text:"Form a strategic planning team to create a strategic plan with vision, mission and aligned yearly goals, update it in district software, and submit it by July 30, 2026."},
  {id:2,  points:2, verifier:"Zonal Rotaract Representative", text:"Maintain and organize all club assets and records such as charter documents, collar, gong and gavel, attendance, minutes, reports, and official guidelines (Rotaract Handbook, Statement of Policy, Constitution and Standard Club Bylaws)."},
  {id:3,  points:3, verifier:"Recognition Committee", text:"Update members' demographic details in the Rotaract Nepal Software and RI portal, assign mentors and committee roles, and verify through updates in the Members section of both platforms."},
  {id:4,  points:2, verifier:"Zonal Rotaract Representative", text:"Update your Goal Mission in Rotary Central at My Rotary."},
  {id:5,  points:2, verifier:"Zonal Rotaract Representative", text:"Form and appoint club committee members and conduct committee meetings as per the Club By-laws."},
  {id:6,  points:2, verifier:"Zonal Rotaract Representative", text:"Establish financial guidelines to ensure transparent and responsible management of all club funds."},
  {id:7,  points:2, verifier:"Zonal Rotaract Representative", text:"Prepare a realistic annual club budget and review it with feedback during the club assembly."},
  {id:8,  points:3, verifier:"Zonal Rotaract Representative", text:"Conduct 24 General Meetings and 12 BOD Meetings."},
  {id:9,  points:2, verifier:"Zonal Rotaract Representative", text:"Conduct at least two club assemblies."},
  {id:10, points:2, verifier:"Zonal Rotaract Representative", text:"President Elect finalized within deadline."},
  {id:11, points:2, verifier:"Zonal Rotaract Representative", text:"Complete the club installation within August."},
  {id:12, points:2, verifier:"Zonal Rotaract Representative", text:"Increase membership by at least 20%."},
  {id:13, points:2, verifier:"Zonal Rotaract Representative", text:"Maintain member retention at up to 80%."},
  {id:14, points:1, verifier:"Zonal Rotaract Representative", text:"Participate in the PST Elect Learning Seminar."},
  {id:15, points:3, verifier:"Zonal Rotaract Representative", text:"Ensure at least 10% member participation in Zonal COTS."},
  {id:16, points:3, verifier:"Zonal Rotaract Representative", text:"Host a Club COTS."},
  {id:17, points:4, verifier:"Recognition Committee", text:"Submit quarterly reports to the Rotaract District."},
  {id:18, points:4, verifier:"Zonal Rotaract Representative", text:"Facilitate ZRR visits semi-annually."},
  {id:19, points:4, verifier:"Zonal Rotaract Representative", text:"Conduct the DRR visit."},
  {id:20, points:2, verifier:"Recognition Committee", text:"Achieve 100% access to My Rotary."},
  {id:21, points:2, verifier:"Zonal Rotaract Representative", text:"Intra District Twin Club Formation."},
  {id:22, points:4, verifier:"Zonal Rotaract Representative", text:"Payment of RI Dues + District Dues (within deadline, as per email)."},
  {id:23, points:2, verifier:"Recognition Committee", text:"Participate in the Grant Management Seminar."},
  {id:24, points:3, verifier:"Recognition Committee", text:"Invite experts from different sectors to speak at your meetings (minimum of 3 meetings)."},
  {id:25, points:2, verifier:"Recognition Committee", text:"Conduct a project supporting the DRR Theme."},
  {id:26, points:2, verifier:"Zonal Rotaract Representative", text:"Joint meeting and program with sponsoring/partner Rotary club."},
  {id:27, points:2, verifier:"Recognition Committee", text:"Implement a club signature project."},
  {id:28, points:3, verifier:"Recognition Committee", text:"Conduct at least two public fundraising events to support the club's activities."},
  {id:29, points:4, verifier:"Recognition Committee", text:"Celebrate World Rotaract Week for 7 days."},
  {id:30, points:5, verifier:"Recognition Committee", text:"Participate in five major district events."},
  {id:31, points:2, verifier:"Recognition Committee", text:"Host / Collaborate / Co-Host / Support any Rotaract District Event."},
  {id:32, points:2, verifier:"Recognition Committee", text:"Conduct the 13th Late Rtr. Sachin Memorial Nationwide Blood Donation, or at least one blood donation event during the year.", auto:"blood"},
  {id:33, points:2, verifier:"Recognition Committee", text:"Participate in the Late Rtr. Santosh Memorial ROTA Quiz."},
  {id:34, points:2, verifier:"Recognition Committee", text:"Participate in the Nationwide Futsal Tournament."},
  {id:35, points:2, verifier:"Recognition Committee", text:"Conduct a joint project with another organization (other than Rotaract)."},
  {id:36, points:4, verifier:"Recognition Committee", text:"Project based on Rotary's 7 Areas of Focus (at least projects across 4 focus areas).", auto:"focusareas"},
  {id:37, points:2, verifier:"Zonal Rotaract Representative", text:"Project based on the International Avenue (Twinship + Project)."},
  {id:38, points:2, verifier:"Recognition Committee", text:"Conduct a project focused on members' professional development."},
  {id:39, points:2, verifier:"Recognition Committee", text:"Collaboration with other organizations for privilege cards and benefits."},
  {id:40, points:2, verifier:"Recognition Committee", text:"Maintain the club's social media regularly."}
].map(item => ({...item, group: zone7BarometerGroup(item.id)}));

/* University-based variant — same numbering, differences vs. Community
   noted inline (items 8, 12, 13, 24, 28, 29, 30, 31, 35 differ). */
const BAROMETER_UNIVERSITY = BAROMETER_COMMUNITY.map(item => ({...item})).map(item => {
  const overrides = {
    8:  {points:4, text:"Conduct 18 General Meetings and 12 BOD Meetings."},
    12: {text:"Increase membership by at least 50%."},
    13: {text:"Maintain member retention at up to 40%."},
    24: {points:4},
    28: {points:2, text:"Conduct at least one public fundraising event to support the club's activities."},
    29: {points:4, verifier:"Zonal Rotaract Representative", text:"Conduct at least two Goodwill Visits with Rotaract Clubs."},
    30: {points:4, text:"Participate in any four major district events."},
    31: {text:"Conduct a project based on Maternal Health or Child Health."},
    35: {text:"Conduct a project based on Basic Education and TEACH."}
  };
  return overrides[item.id] ? {...item, ...overrides[item.id]} : item;
});

function zone7GetBarometer(clubSlug){
  return UNIVERSITY_CLUBS.includes(clubSlug) ? BAROMETER_UNIVERSITY : BAROMETER_COMMUNITY;
}

/* Rotary's 7 Areas of Focus — used to auto-tally item 36. Matched loosely
   against a project's category/title/summary/body text. */
const ROTARY_FOCUS_AREAS = {
  "Peacebuilding & Conflict Prevention": ["peace","conflict"],
  "Disease Prevention & Treatment": ["disease","health camp","medical","vaccination"],
  "Water, Sanitation & Hygiene": ["water","sanitation","hygiene","wash"],
  "Maternal & Child Health": ["maternal","child health","mother","newborn"],
  "Basic Education & Literacy": ["education","literacy","school","teach"],
  "Community Economic Development": ["economic","livelihood","entrepreneur","income"],
  "Environment": ["environment","tree","plantation","clean-up","cleanup","climate"]
};

/* Rotary Year of a project date: RY starts 1 Jul, so Jul 2026–Jun 2027
   is "2026-27". Returns null for missing/unparseable dates. */
function zone7RYOf(dateStr){
  if(!dateStr) return null;
  const d = new Date(dateStr);
  if(isNaN(d)) return null;
  const y = d.getFullYear(), m = d.getMonth(); /* 0-based; Jul = 6 */
  const start = (m >= 6) ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/* Short label for year pills: "2026-27" -> "RY 26–27". Pass null for Archive. */
function zone7RYLabel(ry){
  if(!ry) return "Archive · all";
  const m = String(ry).match(/(\d{4})-(\d{2,4})/);
  if(!m) return `RY ${ry}`;
  return `RY ${m[1].slice(2)}–${m[2].slice(-2)}`;
}

/* Is a project's date within Rotary Year 2026-27 (1 Jul 2026 – 30 Jun 2027)? */
function zone7InRY2627(dateStr){
  return zone7RYOf(dateStr) === "2026-27";
}

/* Deterministic 4-digit confirmation code per club+barometer-item, so a
   club can "fill in the code" to confirm a criterion instead of just
   self-ticking a box. Not real security — same front-end-gate caveat as
   the rest of this file — just a lightweight confirm-to-check step. */
function zone7ItemCode(clubSlug, itemId){
  const str = `${clubSlug}-${itemId}-zone7`;
  let h = 0;
  for(let i=0;i<str.length;i++){ h = (h*31 + str.charCodeAt(i)) >>> 0; }
  return String(1000 + (h % 9000));
}

/* Given a club's project list, auto-evaluate the handful of barometer
   items that can be reasonably inferred from project data. Only projects
   dated within RY 2026-27 count. Returns a Set of item ids that should
   be considered satisfied. */
function zone7AutoCheck(allProjects){
  const projects = allProjects.filter(p => zone7InRY2627(p.date));
  const satisfied = new Set();
  const blob = p => `${p.title||""} ${p.category||""} ${p.summary||""} ${p.body||""}`.toLowerCase();

  // item 32 — any project mentioning blood donation
  if(projects.some(p => blob(p).includes("blood"))){
    satisfied.add(32);
  }

  // item 36 — projects touching at least 4 of Rotary's 7 Areas of Focus
  const matchedAreas = new Set();
  projects.forEach(p => {
    const text = blob(p);
    Object.entries(ROTARY_FOCUS_AREAS).forEach(([area, keywords]) => {
      if(keywords.some(k => text.includes(k))) matchedAreas.add(area);
    });
  });
  if(matchedAreas.size >= 4){
    satisfied.add(36);
  }

  return satisfied;
}

const CLUB_PROFILES_URL = `${SUPABASE_URL}/rest/v1/club_profiles`;
const BAROMETER_URL = `${SUPABASE_URL}/rest/v1/barometer`;
const LEADERSHIP_URL = `${SUPABASE_URL}/rest/v1/leadership`;

const GUIDES_URL = `${SUPABASE_URL}/rest/v1/guides`;
const ZRRS_URL = `${SUPABASE_URL}/rest/v1/zrrs`;
const GUEST_URL = `${SUPABASE_URL}/rest/v1/guest_requests`;
const APP_URL = `${SUPABASE_URL}/rest/v1/membership_applications`;
const REST_URL = `${SUPABASE_URL}/rest/v1/projects`;
const EVENTS_URL = `${SUPABASE_URL}/rest/v1/events`;
const REST_HEADERS = {
  "apikey": SUPABASE_ANON_KEY,
  "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
  "Content-Type": "application/json",
  "Prefer": "return=representation"
};

/* Warm the Supabase connection early — injected by this head-loaded file
   on every page so the first data fetch skips the DNS/TLS handshake. */
if(typeof document !== "undefined" && document.head &&
   !document.querySelector('link[rel="preconnect"][href="' + SUPABASE_URL + '"]')){
  const _pc = document.createElement("link");
  _pc.rel = "preconnect";
  _pc.href = SUPABASE_URL;
  document.head.appendChild(_pc);
}

/* ---- tiny localStorage cache for public reads (TTL in ms) ----
   Repeat visits render instantly from cache instead of waiting on
   Supabase round trips. Admin writes (full/withCount/offset) bypass it. */
function zone7CacheGet(key, ttlMs){
  try{
    const raw = localStorage.getItem("z7c_" + key);
    if(!raw) return null;
    const hit = JSON.parse(raw);
    if(!hit || !hit.t || Date.now() - hit.t > ttlMs){ localStorage.removeItem("z7c_" + key); return null; }
    return hit.v;
  }catch(e){ return null; }
}
function zone7CacheSet(key, val){
  try{ localStorage.setItem("z7c_" + key, JSON.stringify({ t: Date.now(), v: val })); }catch(e){}
}
/* Read a cached value regardless of age, without deleting it - used as the
   offline fallback when the network fails and stale data beats nothing. */
function zone7CachePeek(key){
  try{
    const raw = localStorage.getItem("z7c_" + key);
    if(!raw) return null;
    const hit = JSON.parse(raw);
    return hit && hit.v !== undefined ? hit.v : null;
  }catch(e){ return null; }
}
/* The only official project number is the district portal's report id,
   carried inside district-synced project ids ("<slug>-d3292-<reportId>").
   Admin-entered projects have none — there are no locally minted codes. */
function zone7DistrictRef(idOrObj){
  const id = (idOrObj && typeof idOrObj === "object") ? (idOrObj.id || "") : String(idOrObj || "");
  const m = String(id).match(/-d3292-(\d+)$/);
  return m ? "#" + m[1] : "";
}
/* Analytics dedupe: the same event often exists twice — once as the district
   sync import (id ends -d3292-<portalId>) and once as a manual admin upload.
   Group by club + normalized title + date; when a group holds at most one
   district row, merge the manual copies into the district canonical row
   (filling any empty attendees/hours/category/location). District-vs-district
   same-title groups are separate portal reports and are kept apart.
   Returns { rows, merged, mergedByClub }. */
function zone7AnalyticsDedupe(rows){
  const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const isEmpty = (v) => v === null || v === undefined || v === "";
  const groups = new Map();
  (rows || []).forEach((r) => {
    const key = `${r.club_slug || ""}|${norm(r.title)}|${r.date || ""}`;
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  const out = [];
  let merged = 0;
  const mergedByClub = {};
  groups.forEach((group) => {
    const district = group.filter(r => /-d3292-\d+$/.test(r.id || ""));
    if(group.length === 1 || district.length > 1){ out.push(...group); return; }
    const canonical = district[0] || group[0];
    group.forEach((r) => {
      if(r === canonical) return;
      merged++;
      mergedByClub[canonical.club_slug] = (mergedByClub[canonical.club_slug] || 0) + 1;
      ["attendees", "volunteer_hours", "category", "location"].forEach((f) => {
        if(isEmpty(canonical[f]) && !isEmpty(r[f])) canonical[f] = r[f];
      });
    });
    out.push(canonical);
  });
  return { rows: out, merged, mergedByClub };
}

/* Drop a club's cached project pages + homepage batch after an admin
   write, so the next list render refetches instead of showing stale rows. */
function zone7CacheBustClub(clubSlug){
  try{
    for(let i = localStorage.length - 1; i >= 0; i--){
      const k = localStorage.key(i);
      if(!k) continue;
      if(k === "z7c_p_" + clubSlug || k.indexOf("z7c_p_page_" + clubSlug) === 0 || k.indexOf("z7c_batch_") === 0 || k === "z7c_analytics_all") localStorage.removeItem(k);
    }
  }catch(e){}
}

const STORAGE_BUCKET = "project-images";

/* Resize + compress an uploaded image, then upload it to Supabase Storage
   and return its public URL. Replaces zone7ReadImage (base64-in-DB) for
   anything going into a projects.cover / projects.gallery column, so rows
   stay small and getProjects() stops risking response-size 500s.
   2026-11-02: defaults tightened (960px q0.72) after the Free-plan 1 GB
   storage outage — callers can still pass explicit sizes. */
async function zone7UploadImage(file, folder = "misc", maxWidth = 960, quality = 0.72){
  const blob = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (b) => b ? resolve(b) : reject(new Error("Image compression failed")),
          "image/jpeg",
          quality
        );
      };
      img.onerror = () => reject(new Error("Could not read image"));
      img.src = e.target.result;
    };
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });

  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${path}`, {
    method: "POST",
    headers: {
      "apikey": SUPABASE_ANON_KEY,
      "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "image/jpeg",
      "cache-control": "max-age=31536000"
    },
    body: blob
  });
  if(!res.ok){
    const errText = await res.text();
    throw new Error("Image upload failed: " + res.status + " " + errText);
  }
  return `${SUPABASE_URL}/storage/v1/object/public/${STORAGE_BUCKET}/${path}`;
}

const ZONE7_DB = {
  _sessionKey: "zone7_admin_session",
  _cache: {}, // clubSlug -> [projects], fallback if a fetch fails

  async getEvents(){
    // Two views (home cards + calendar) ask at once on the first load; share
    // one request instead of firing two identical ones.
    if(this._eventsPromise) return this._eventsPromise;
    this._eventsPromise = this._loadEvents();
    try { return await this._eventsPromise; } finally { this._eventsPromise = null; }
  },

  async _loadEvents(){
    try{
      const cached = zone7CacheGet("events", 600000);
      if(cached){ this._eventsCache = cached; return cached; }
      const res = await fetch(`${EVENTS_URL}?order=event_date.asc`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      zone7CacheSet("events", rows);
      this._eventsCache = rows;
      return rows;
    } catch(e){
      console.error("ZONE7_DB.getEvents error", e);
      return this._eventsCache || [];
    }
  },

  async saveEvent(event){
    event.updated = Date.now();
    const res = await fetch(`${EVENTS_URL}?on_conflict=id`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(event)
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Save failed: " + res.status + " " + errText);
    }
    return true;
  },

  async deleteEvent(id){
    const res = await fetch(`${EVENTS_URL}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: REST_HEADERS
    });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    return true;
  },

  async getAllProjects(opts = {}){
    try{
      const limit = Math.max(1, Math.min(1000, opts.limit || 1000));
      const offset = Math.max(0, opts.offset || 0);
      const withCount = !!opts.withCount;
      const cacheable = !withCount && offset === 0 && limit <= 500;
      if(cacheable){
        const cached = zone7CacheGet("all_" + limit, 180000);
        if(cached){ this._allCache = cached; return cached; }
      }
      const res = await fetch(`${REST_URL}?select=id,club_slug,title,category,date,cover,attendees,volunteer_hours,updated&order=updated.desc&limit=${limit}&offset=${offset}`, {
        headers: withCount ? { ...REST_HEADERS, "Prefer": "count=exact" } : REST_HEADERS
      });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      if(withCount){
        const cr = res.headers.get("content-range") || "";
        const total = parseInt(String(cr).split("/")[1], 10);
        return { rows, total: isNaN(total) ? null : total };
      }
      if(cacheable) zone7CacheSet("all_" + limit, rows);
      this._allCache = rows;
      return rows;
    } catch(e){
      console.error("ZONE7_DB.getAllProjects error", e);
      return opts.withCount ? { rows: [], total: null } : (this._allCache || []);
    }
  },

  /* Analytics collection: EVERY project row, paginated until a short page
     (the old single limit=1000 fetch silently dropped rows beyond the first
     1000 by updated.desc — at 2,452 rows that hid most of every older year),
     then deduped district-vs-manual via zone7AnalyticsDedupe. Slim fields
     only; cached 3 min like the other public reads and busted on writes. */
  async getAnalyticsProjects(){
    try{
      const cached = zone7CacheGet("analytics_all", 180000);
      if(cached && Array.isArray(cached.rows)){ this._analyticsCache = cached; return cached; }
      const cols = "id,club_slug,title,category,date,location,attendees,volunteer_hours,updated";
      const all = [];
      const PAGE = 1000;
      for(let offset = 0; offset < 20000; offset += PAGE){
        const res = await fetch(`${REST_URL}?select=${cols}&order=updated.desc&limit=${PAGE}&offset=${offset}`, { headers: REST_HEADERS });
        if(!res.ok) throw new Error("Fetch failed: " + res.status);
        const page = await res.json();
        all.push(...page);
        if(page.length < PAGE) break;
      }
      const deduped = zone7AnalyticsDedupe(all);
      zone7CacheSet("analytics_all", deduped);
      this._analyticsCache = deduped;
      return deduped;
    } catch(e){
      console.error("ZONE7_DB.getAnalyticsProjects error", e);
      return this._analyticsCache || zone7CacheGet("analytics_all", Infinity) || { rows: [], merged: 0, mergedByClub: {} };
    }
  },

  async getProjects(clubSlug, opts = {}){
    let stale = null;
    try{
      const limit = Math.max(1, Math.min(1000, opts.limit || 200));
      const offset = Math.max(0, opts.offset || 0);
      const cacheable = !opts.full && offset === 0 && limit <= 200;
      stale = cacheable ? zone7CachePeek("p_" + clubSlug) : null;
      if(cacheable){
        const cached = zone7CacheGet("p_" + clubSlug, 180000);
        if(cached){ this._cache[clubSlug] = cached; return cached; }
      }
      const cols = opts.full
        ? "id,club_slug,title,category,date,location,summary,body,cover,gallery,updated,attendees,volunteer_hours,duration,jointly_with,host_status"
        : "id,club_slug,title,category,date,location,cover,updated,attendees,volunteer_hours,duration,jointly_with,host_status";
      const res = await fetch(`${REST_URL}?select=${cols}&club_slug=eq.${encodeURIComponent(clubSlug)}&order=updated.desc&limit=${limit}&offset=${offset}`, {
        headers: REST_HEADERS
      });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      const projects = rows.map(this._fromRow);
      if(cacheable) zone7CacheSet("p_" + clubSlug, projects);
      if(offset === 0) this._cache[clubSlug] = projects;
      return projects;
    } catch(e){
      console.error("ZONE7_DB.getProjects error", e);
      return this._cache[clubSlug] || stale || [];
    }
  },

  /* One round trip for the homepage carousel: fetches the newest projects
     across all clubs, then splits them into per-club buckets. */
  async getProjectsBatch(slugs, perClub = 12){
    try{
      const want = Math.max(1, slugs.length * perClub);
      const limit = Math.min(500, want);
      const cached = zone7CacheGet("batch_" + limit, 180000);
      if(cached) return cached;
      const res = await fetch(`${REST_URL}?select=id,club_slug,title,category,date,location,cover,updated,attendees,volunteer_hours&club_slug=in.(${slugs.map(s => encodeURIComponent(s)).join(",")})&order=updated.desc&limit=${limit}`, {
        headers: REST_HEADERS
      });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      const grouped = {};
      slugs.forEach(s => { grouped[s] = []; });
      rows.forEach(r => {
        if(grouped[r.club_slug] && grouped[r.club_slug].length < perClub){
          grouped[r.club_slug].push(this._fromRow(r));
        }
      });
      zone7CacheSet("batch_" + limit, grouped);
      return grouped;
    } catch(e){
      console.error("ZONE7_DB.getProjectsBatch error", e);
      const out = {};
      slugs.forEach(s => { out[s] = this._cache[s] || []; });
      return out;
    }
  },

  /* Paged admin list: stale-while-revalidate. Cached pages render instantly
     (kept 30 min: writes bust it via zone7CacheBustClub, and a cached hit still
     revalidates in the background), so revisiting a club's reports costs no
     visible round trip. 12s timeout so a hung request surfaces the retry UI
     instead of spinning forever. */
  async getProjectsPage(clubSlug, offset, limit){
    const key = "p_page_" + clubSlug + "_" + offset + "_" + limit;
    const cols = "id,club_slug,title,category,date,location,cover,updated,attendees,volunteer_hours,duration,jointly_with,host_status";
    const fetchPage = async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try{
        const res = await fetch(`${REST_URL}?select=${cols}&club_slug=eq.${encodeURIComponent(clubSlug)}&order=updated.desc&limit=${limit}&offset=${offset}`, {
          headers: {
            ...REST_HEADERS,
            "Prefer": "count=exact",
            "Range-Unit": "items",
            "Range": `${offset}-${offset + limit - 1}`
          },
          signal: ctrl.signal
        });
        if(!res.ok) throw new Error("Fetch failed: " + res.status);
        const rows = await res.json();
        const cr = res.headers.get("content-range") || "";
        const total = parseInt(String(cr).split("/")[1], 10);
        const out = { rows: rows.map(this._fromRow), total: isNaN(total) ? rows.length : total };
        zone7CacheSet(key, out);
        return out;
      } finally { clearTimeout(timer); }
    };
    const cached = zone7CacheGet(key, 1800000);
    if(cached){
      this._pageRevalidated = this._pageRevalidated || {};
      const now = Date.now();
      if(now - (this._pageRevalidated[key] || 0) > 30000){
        this._pageRevalidated[key] = now;
        fetchPage().catch(e => console.warn("page revalidate failed:", e));
      }
      return cached;
    }
    try{
      return await fetchPage();
    } catch(e){
      console.error("ZONE7_DB.getProjectsPage error", e);
      return { rows: [], total: 0 };
    }
  },

  /* Server-side project search for the admin list: filters in PostgREST
     instead of downloading up to 500 rows and filtering client-side. */
  async searchProjects(clubSlug, q, limit = 50){
    try{
      const clean = String(q || "").replace(/[%(),"]/g, "").trim().slice(0, 60);
      if(!clean) return { rows: [], total: 0 };
      const like = encodeURIComponent(`*${clean}*`);
      const orParam = `(title.ilike.${like},id.ilike.${like},category.ilike.${like})`;
      const cols = "id,club_slug,title,category,date,location,cover,updated";
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try{
        const res = await fetch(`${REST_URL}?select=${cols}&club_slug=eq.${encodeURIComponent(clubSlug)}&or=${orParam}&order=updated.desc&limit=${limit}`, {
          headers: REST_HEADERS,
          signal: ctrl.signal
        });
        if(!res.ok) throw new Error("Fetch failed: " + res.status);
        const rows = await res.json();
        const out = rows.map(this._fromRow);
        return { rows: out, total: out.length };
      } finally { clearTimeout(timer); }
    } catch(e){
      console.error("ZONE7_DB.searchProjects error", e);
      return { rows: [], total: 0 };
    }
  },

  /* Lightweight dropdown source for the admin list: only the fields the Rota
     Year / Avenue filters need, so opening Reports doesn't download every
     full row (covers, body, etc.) just to fill two selects. */
  async getProjectFilterValues(clubSlug){
    const key = "p_filter_" + clubSlug;
    const fetchValues = async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try{
        const res = await fetch(`${REST_URL}?select=id,date,category&club_slug=eq.${encodeURIComponent(clubSlug)}&order=date.desc&limit=1000`, {
          headers: REST_HEADERS,
          signal: ctrl.signal
        });
        if(!res.ok) throw new Error("Fetch failed: " + res.status);
        const rows = await res.json();
        zone7CacheSet(key, rows);
        return rows;
      } finally { clearTimeout(timer); }
    };
    const cached = zone7CacheGet(key, 300000);
    if(cached){
      fetchValues().catch(e => console.warn("filter revalidate failed:", e));
      return cached;
    }
    try { return await fetchValues(); }
    catch(e){
      console.error("ZONE7_DB.getProjectFilterValues error", e);
      return [];
    }
  },

  async deleteStorageObjects(urls){
    const paths = (urls || []).filter(Boolean).map(u => {
      const m = String(u).match(new RegExp(`/storage/v1/object/public/${STORAGE_BUCKET}/(.+)$`));
      return m ? m[1] : null;
    }).filter(Boolean);
    if(!paths.length) return;
    await Promise.all(paths.map(async path => {
      try{
        await fetch(`${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${path}`, {
          method: "DELETE",
          headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": `Bearer ${SUPABASE_ANON_KEY}` }
        });
      }catch(e){ console.error("storage delete failed", path, e); }
    }));
  },

  async getProject(clubSlug, id){
    const cacheKey = "proj_" + clubSlug + "_" + id;
    try{
      const res = await fetch(`${REST_URL}?club_slug=eq.${encodeURIComponent(clubSlug)}&id=eq.${encodeURIComponent(id)}`, {
        headers: REST_HEADERS
      });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      const project = rows.length ? this._fromRow(rows[0]) : null;
      if(project) zone7CacheSet(cacheKey, project);
      return project;
    } catch(e){
      console.error("ZONE7_DB.getProject error", e);
      /* offline / Supabase unreachable: reopen the last version seen here */
      return zone7CachePeek(cacheKey);
    }
  },

  async saveProject(clubSlug, project){
    project.updated = Date.now();
    const row = {
      id: project.id,
      club_slug: clubSlug,
      title: project.title,
      category: project.category || "",
      date: project.date || "",
      location: project.location || "",
      summary: project.summary || "",
      body: project.body || "",
      cover: project.cover || "",
      gallery: project.gallery || [],
      attendees: project.attendees !== "" && project.attendees != null ? Number(project.attendees) : null,
      volunteer_hours: project.volunteer_hours !== "" && project.volunteer_hours != null ? Number(project.volunteer_hours) : null,
      duration: project.duration || "",
      jointly_with: project.jointly_with || "",
      host_status: project.host_status || "",
      updated: project.updated
    };
    const res = await fetch(`${REST_URL}?on_conflict=id`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(row)
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Save failed: " + res.status + " " + errText);
    }
    zone7CacheBustClub(clubSlug);
    return true;
  },

  async deleteProject(clubSlug, id){
    const res = await fetch(`${REST_URL}?club_slug=eq.${encodeURIComponent(clubSlug)}&id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { ...REST_HEADERS, "Prefer": "return=representation" }
    });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    const deleted = await res.json().catch(() => []);
    const row = deleted[0];
    if(row) this.deleteStorageObjects([row.cover, ...(row.gallery || [])]);
    zone7CacheBustClub(clubSlug);
    return true;
  },

  _fromRow(row){
    return {
      id: row.id,
      title: row.title,
      category: row.category,
      date: row.date,
      location: row.location,
      summary: row.summary,
      body: row.body,
      cover: row.cover,
      gallery: row.gallery || [],
      attendees: row.attendees ?? null,
      volunteer_hours: row.volunteer_hours ?? null,
      duration: row.duration || "",
      jointly_with: row.jointly_with || "",
      host_status: row.host_status || "",
      updated: row.updated
    };
  },

  /* ---- club profile (BOD + editable about/vision/goals) ---- */
  async getClubProfile(clubSlug){
    try{
      const res = await fetch(`${CLUB_PROFILES_URL}?club_slug=eq.${encodeURIComponent(clubSlug)}`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      return rows.length ? rows[0] : null;
    } catch(e){
      console.error("ZONE7_DB.getClubProfile error", e);
      return null;
    }
  },

  /* Every club's profile in one request. The homepage needs all nine for the
     faces wall; asking one at a time meant nine round trips before a single
     photo could paint. Returns {club_slug: row}. */
  async getClubProfiles(clubSlugs){
    try{
      const list = (clubSlugs || []).filter(Boolean);
      if(!list.length) return {};
      const res = await fetch(`${CLUB_PROFILES_URL}?select=*&club_slug=in.(${list.map(s => encodeURIComponent(s)).join(",")})`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      const by = {};
      rows.forEach(r => { if(r && r.club_slug) by[r.club_slug] = r; });
      return by;
    } catch(e){
      console.error("ZONE7_DB.getClubProfiles error", e);
      return {};
    }
  },

  async saveClubProfile(clubSlug, data){
    const row = { club_slug: clubSlug, board: data.board || [], about: data.about || "", vision: data.vision || "", goals: data.goals || [], updated: Date.now() };
    const res = await fetch(`${CLUB_PROFILES_URL}?on_conflict=club_slug`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(row)
    });
    if(!res.ok){ const t = await res.text(); throw new Error("Save failed: " + res.status + " " + t); }
    return true;
  },

  /* ---- barometer (District 3292 club excellence checklist) ---- */
  async getBarometer(clubSlug){
    try{
      const res = await fetch(`${BAROMETER_URL}?club_slug=eq.${encodeURIComponent(clubSlug)}`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      return rows.length ? rows[0] : { club_slug: clubSlug, checked_items: [], checked_items_quick: [] };
    } catch(e){
      console.error("ZONE7_DB.getBarometer error", e);
      return this._barometerCache && this._barometerCache[clubSlug] || { club_slug: clubSlug, checked_items: [], checked_items_quick: [] };
    }
  },

  async saveBarometer(clubSlug, checkedItems){
    const row = { club_slug: clubSlug, checked_items: checkedItems, updated: Date.now() };
    this._barometerCache = this._barometerCache || {};
    this._barometerCache[clubSlug] = { ...(this._barometerCache[clubSlug]||{}), ...row };
    const res = await fetch(`${BAROMETER_URL}?on_conflict=club_slug`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(row)
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Save failed: " + res.status + " " + errText);
    }
    return true;
  },

  async saveBarometerQuick(clubSlug, checkedItems){
    const row = { club_slug: clubSlug, checked_items_quick: checkedItems, updated: Date.now() };
    this._barometerCache = this._barometerCache || {};
    this._barometerCache[clubSlug] = { ...(this._barometerCache[clubSlug]||{}), ...row };
    const res = await fetch(`${BAROMETER_URL}?on_conflict=club_slug`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(row)
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Save failed: " + res.status + " " + errText);
    }
    return true;
  },

  /* ---- guides (Guides for Clubs resource page) ---- */
  async getGuides(){
    try{
      /* Select only lightweight columns: legacy rows carry embedded file_data
         (multi-MB base64 docs) that we never need to transmit — files are served
         from Storage/Vercel via file_url. */
      const res = await fetch(`${GUIDES_URL}?select=id,title,category,description,file_name,file_url,updated&order=updated.desc`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      return await res.json();
    } catch(e){
      console.error("ZONE7_DB.getGuides error", e);
      return this._guidesCache || [];
    }
  },

  async saveGuide(guide){
    guide.updated = Date.now();
    const res = await fetch(`${GUIDES_URL}?on_conflict=id`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(guide)
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Save failed: " + res.status + " " + errText);
    }
    return true;
  },

  async deleteGuide(id){
    const res = await fetch(`${GUIDES_URL}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { ...REST_HEADERS, "Prefer": "return=representation" }
    });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    const deleted = await res.json().catch(() => []);
    const row = deleted[0];
    if(row) this.deleteStorageObjects([row.file_url]);
    return true;
  },

  async uploadGuideFile(file){
    /* Storage guard — the free plan caps the bucket at 1 GB; keep raw
       uploads from blowing through it (8 MB max per guide file). */
    if(file.size > 8 * 1024 * 1024){
      throw new Error("Guide file is too large (" + Math.round(file.size/1048576*10)/10 +
        " MB). Please compress the PDF first — limit is 8 MB per file.");
    }
    const blob = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsArrayBuffer(file);
    });
    const ext = (file.name.match(/\.(\w+)$/) || [,"bin"])[1].toLowerCase();
    const path = `guides/${Date.now()}-${Math.random().toString(36).slice(2,8)}.${ext}`;
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${path}`, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": file.type || "application/octet-stream",
        "cache-control": "max-age=31536000"
      },
      body: blob
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Guide file upload failed: " + res.status + " " + errText);
    }
    return `${SUPABASE_URL}/storage/v1/object/public/${STORAGE_BUCKET}/${path}`;
  },

  /* ---- guest visit requests (/join) ---- */
  async submitGuestRequest(row){
    const res = await fetch(GUEST_URL, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "return=representation" },
      body: JSON.stringify(row)
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Save failed: " + res.status + " " + errText);
    }
    return true;
  },

  async getGuestRequests(){
    const res = await fetch(`${GUEST_URL}?order=created_at.desc&limit=100`, { headers: REST_HEADERS });
    if(!res.ok) throw new Error("Fetch failed: " + res.status);
    return await res.json();
  },

  async setGuestRequestStatus(id, status){
    const res = await fetch(`${GUEST_URL}?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { ...REST_HEADERS, "Prefer": "return=representation" },
      body: JSON.stringify({ status: status })
    });
    if(!res.ok) throw new Error("Update failed: " + res.status);
    return true;
  },

  async deleteGuestRequest(id){
    const res = await fetch(`${GUEST_URL}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: REST_HEADERS
    });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    return true;
  },

  /* ---- membership applications (/join) ---- */
  async submitMembershipApplication(row){
    const res = await fetch(APP_URL, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "return=representation" },
      body: JSON.stringify(row)
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Save failed: " + res.status + " " + errText);
    }
    return true;
  },

  async getMembershipApplications(){
    const res = await fetch(`${APP_URL}?order=created_at.desc&limit=100`, { headers: REST_HEADERS });
    if(!res.ok) throw new Error("Fetch failed: " + res.status);
    return await res.json();
  },

  async setMembershipApplicationStatus(id, status){
    const res = await fetch(`${APP_URL}?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { ...REST_HEADERS, "Prefer": "return=representation" },
      body: JSON.stringify({ status: status })
    });
    if(!res.ok) throw new Error("Update failed: " + res.status);
    return true;
  },

  async deleteMembershipApplication(id){
    const res = await fetch(`${APP_URL}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: REST_HEADERS
    });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    return true;
  },

  /* ---- ZRR history (Line of Leadership timeline on /) ---- */
  _zrrFallback: [
    { id:"zrr-2122", name:"Binaya Maharjan", years:"21-22", sort_order:1, is_current:false, club:"Rotaract Club of Liberty College", photo:"media/team/Binaya.jpg" },
    { id:"zrr-2223", name:"Ankush Adhikari", years:"22-23", sort_order:2, is_current:false, club:"Rotaract Club of Tripureswor", photo:"media/team/Ankush.jpg" },
    { id:"zrr-2324", name:"Gopal Shah", years:"23-24", sort_order:3, is_current:false, club:"Rotaract Club of Baneshwor", photo:"media/team/Gopal-Shah.jpg" },
    { id:"zrr-2425", name:"Subina Kuickel", years:"24-25", sort_order:4, is_current:false, club:"Rotaract Club of Sankhu", photo:"media/team/Subina.jpg" },
    { id:"zrr-2526", name:"Nitesh Thakur", years:"25-26", sort_order:5, is_current:false, club:"Rotaract Club of Balkumari", photo:"media/team/Nitesh.jpg" },
    { id:"zrr-2627", name:"Rajay Bajracharya", years:"26-27", sort_order:6, is_current:true, club:"Rotaract Club of Sukedhara", photo:"media/team/Rajay.jpg", bio:"Rajay Bajracharya serves as the Zonal Rotaract Representative of Zone 7 for RY 2026–27, representing the nine Zone 7 clubs on the District 3292 team. He is a member of the Rotaract Club of Sukedhara." }
  ],

  async getZRRs(){
    const newestFirst = arr => arr.slice().sort((a,b) => (b.sort_order||0) - (a.sort_order||0));
    try{
      const cached = zone7CacheGet("zrrs", 600000);
      if(cached){ this._zrrCache = cached; return newestFirst(cached); }
      const res = await fetch(`${ZRRS_URL}?order=sort_order.desc`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      if(rows.length){ zone7CacheSet("zrrs", rows); this._zrrCache = rows; return newestFirst(rows); }
      // Seed the fallback history into Supabase so it persists
      for(const z of this._zrrFallback){
        await this.saveZRR({...z});
      }
      this._zrrCache = this._zrrFallback;
      return newestFirst(this._zrrFallback);
    } catch(e){
      console.error("ZONE7_DB.getZRRs error", e);
      return newestFirst(this._zrrCache || this._zrrFallback);
    }
  },

  async saveZRR(zrr){
    zrr.updated = Date.now();
    const res = await fetch(`${ZRRS_URL}?on_conflict=id`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(zrr)
    });
    if(!res.ok){
      const errText = await res.text();
      throw new Error("Save failed: " + res.status + " " + errText);
    }
    return true;
  },

  async deleteZRR(id){
    const res = await fetch(`${ZRRS_URL}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: REST_HEADERS
    });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    return true;
  },

  /* ---- current zonal team / leadership (editable from admin) ---- */
  _leadershipFallback: [
    { id:"leader-zrr",  role:"ZRR",  role_full:"Zonal Rotaract Representative", name:"Rajay Bajracharya", club:"Rotaract Club of Sukedhara",         bio:"Rajay Bajracharya serves as Zone 7's Rotaract Representative for RY 2026–27, guiding the zone's clubs and coordinating between Zone 7 and the wider District 3292 leadership.", photo:"media/team/Rajay.jpg", sort_order:1 },
    { id:"leader-zs",   role:"ZS",   role_full:"Zonal Secretary",               name:"Peshal Basnet",     club:"Rotaract Club of Liberty College",   bio:"Peshal Basnet serves as Zone 7's Secretary for RY 2026–27, supporting the zone's administration, communication and record-keeping across its clubs.", photo:"media/team/Peshal.jpg", sort_order:2 },
    { id:"leader-zfc",  role:"ZFC",  role_full:"Zonal Fellowship Chair",         name:"Samrat Pandey",    club:"Rotaract Club of Tripureswor",       bio:"Samrat Pandey serves as Zone 7's Fellowship Chair for RY 2026–27, organizing fellowship activities that bring Zone 7's clubs together.", photo:"media/team/Samrat.jpg", sort_order:3 },
    { id:"leader-zpic", role:"ZPIC", role_full:"Zonal Public Image Chair",       name:"Rishav Thapa",     club:"Rotaract Club of Kathmandu Height",  bio:"Rishav Thapa serves as Zone 7's Public Image Chair for RY 2026–27, leading how the zone and its clubs are represented publicly.", photo:"media/team/Rishav.jpg", sort_order:4 }
  ],

  async getLeadership(){
    try{
      const cached = zone7CacheGet("leadership", 600000);
      if(cached){ this._leadershipCache = cached; return cached; }
      const res = await fetch(`${LEADERSHIP_URL}?order=sort_order.asc`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      const rows = await res.json();
      if(rows.length){ zone7CacheSet("leadership", rows); this._leadershipCache = rows; return rows; }
      // Seed fallback
      for(const l of this._leadershipFallback){ await this.saveLeader({...l}); }
      this._leadershipCache = this._leadershipFallback;
      return this._leadershipFallback;
    } catch(e){
      console.error("ZONE7_DB.getLeadership error", e);
      return this._leadershipCache || this._leadershipFallback;
    }
  },

  async saveLeader(leader){
    leader.updated = Date.now();
    const res = await fetch(`${LEADERSHIP_URL}?on_conflict=id`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(leader)
    });
    if(!res.ok){ const t = await res.text(); throw new Error("Save failed: " + res.status + " " + t); }
    return true;
  },

  async deleteLeader(id){
    const res = await fetch(`${LEADERSHIP_URL}?id=eq.${encodeURIComponent(id)}`, { method:"DELETE", headers: REST_HEADERS });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    return true;
  },

  /* ---- Meeting Minutes ---- */
  async getMinutes(clubSlug){
    try{
      const res = await fetch(`${SUPABASE_URL}/rest/v1/club_minutes?club_slug=eq.${encodeURIComponent(clubSlug)}&order=updated.desc`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      return await res.json();
    } catch(e){ console.error("getMinutes error", e); return []; }
  },
  async saveMinutes(clubSlug, id, data){
    const row = { id, club_slug: clubSlug, data, updated: Date.now() };
    const res = await fetch(`${SUPABASE_URL}/rest/v1/club_minutes?on_conflict=id`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(row)
    });
    if(!res.ok){ const t = await res.text(); throw new Error("Save failed: " + res.status + " " + t); }
    return true;
  },
  async deleteMinutes(id){
    const res = await fetch(`${SUPABASE_URL}/rest/v1/club_minutes?id=eq.${encodeURIComponent(id)}`, { method:"DELETE", headers: REST_HEADERS });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    return true;
  },

  /* ---- Treasury / Transactions ---- */
  async getTransactions(clubSlug){
    try{
      const res = await fetch(`${SUPABASE_URL}/rest/v1/club_transactions?club_slug=eq.${encodeURIComponent(clubSlug)}&order=date.desc`, { headers: REST_HEADERS });
      if(!res.ok) throw new Error("Fetch failed: " + res.status);
      return await res.json();
    } catch(e){ console.error("getTransactions error", e); return []; }
  },
  async saveTransaction(clubSlug, tx){
    const row = { id: tx.id || (Date.now().toString(36)), club_slug: clubSlug, date: tx.date||"", type: tx.type||"expense", category: tx.category||"", description: tx.desc||"", amount: Number(tx.amount)||0, updated: Date.now() };
    const res = await fetch(`${SUPABASE_URL}/rest/v1/club_transactions?on_conflict=id`, {
      method: "POST",
      headers: { ...REST_HEADERS, "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(row)
    });
    if(!res.ok){ const t = await res.text(); throw new Error("Save failed: " + res.status + " " + t); }
    return true;
  },
  async deleteTransaction(id){
    const res = await fetch(`${SUPABASE_URL}/rest/v1/club_transactions?id=eq.${encodeURIComponent(id)}`, { method:"DELETE", headers: REST_HEADERS });
    if(!res.ok) throw new Error("Delete failed: " + res.status);
    return true;
  },

  /* ---- zonal team session (separate from club login) ---- */
  loginZonal(password){
    if(password === ZONAL_PASSWORD){
      sessionStorage.setItem("zone7_zonal_session", "1");
      return true;
    }
    return false;
  },
  logoutZonal(){
    sessionStorage.removeItem("zone7_zonal_session");
  },
  isZonal(){
    return sessionStorage.getItem("zone7_zonal_session") === "1";
  },

  /* ---- auth (still a front-end password gate — see note above) ---- */
  login(clubSlug, password){
    if(CLUB_CREDENTIALS[clubSlug] && CLUB_CREDENTIALS[clubSlug] === password){
      sessionStorage.setItem(this._sessionKey, clubSlug);
      return true;
    }
    return false;
  },
  logout(){
    sessionStorage.removeItem(this._sessionKey);
  },
  currentClub(){
    return sessionStorage.getItem(this._sessionKey);
  }
};

/* Resize + compress an uploaded image to a base64 string before it's
   stored in the database, so photos don't bloat rows unnecessarily. */
function zone7ReadImage(file, maxWidth = 1400, quality = 0.82){
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/* Read any file (docx, pdf, etc.) to a base64 data URL as-is, no resizing.
   Used for Guides for Clubs uploads. Keep guide files reasonably small
   (a few MB) since they're stored directly as text in Supabase. */
function zone7ReadFile(file){
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function zone7Esc(str){
  return String(str ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

/* Does a join-request "preferred_club" string point at a given club slug?
   Normalizes both sides (lowercase, no spaces/punctuation) so
   "Rotaract Club of Kathmandu Height" matches slug kathmanduheight. */
function zone7PrefersClub(pref, slug){
  if(!pref) return false;
  return String(pref).toLowerCase().replace(/[^a-z0-9]/g, "").includes(slug);
}

function zone7Slugify(str){
  return str.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,'') || ('project-' + Date.now());
}

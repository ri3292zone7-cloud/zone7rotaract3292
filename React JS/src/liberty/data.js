/*
 * Real Liberty College data - pulled from the Zone 7 live database
 * (projects + club_profiles). The page upgrades itself at runtime with the
 * current roster and this Rotary year's missions; everything here is the
 * offline fallback. BOARD stays empty on purpose: when the live profile is
 * unavailable the page shows the eight-chair PEOPLE placeholder instead of
 * stale names.
 */
export const CLUB = {
  name: 'Rotaract Club of Liberty College',
  short: 'Liberty College',
  identity: 'The Empowerment Club',
  visionShort: 'Empower to Impact',
  ig: 'rotaractcluboflibertycollege',
  igUrl: 'https://instagram.com/rotaractcluboflibertycollege',
  emails: ['libertycollege@rotaract3292.org', 'raclibertycollege123@gmail.com'],
  venue: 'Liberty College, Buddha Nagar, Kathmandu-10',
  fullLoc: 'Liberty College, Shanti Binayak Marg, Pushpa Nagar, Buddha Nagar, Kathmandu-10, Bagmati Province · Zone VII',
  meeting: 'Tuesday · 12:00 PM',
  meetingLine: 'Every Tuesday at 12:00 PM',
  founded: '1 May 2012',
  foundedDisplay: '01 MAY 2012',
  sponsor: 'Rotary Club of Nagarjun',
  twin: 'Rotaract Club of Central Lumbini',
  interact: 'N/A',
  active: '21',
  inactive: '140',
  events: '45',
  reports: '304',
  logo: '/media/logos/liberty.jpg',
  vision:
    'To realize the spirit of \u201cEmpower to Impact\u201d by building an inclusive, innovative, and sustainable Rotaract Club where every member is empowered to lead with integrity, serve with purpose, and create lasting value for the community and future generations.',
  about:
    'A college-based club housed at Liberty College in Buddha Nagar, Kathmandu, the Rotaract Club of Liberty College is one of the longest-standing clubs in Zone 7, chartered on 1st May 2012 and sponsored by the Rotary Club of Nagarjun. Over more than a decade the club has run 45 events and filed 304 reports, and is twinned with the Rotaract Club of Central Lumbini. Members meet on Tuesdays around midday, and the club\u2019s guiding theme, \u201cEmpower to Impact,\u201d runs through its seven active goals.'
};

/* Officer roster on record — the live database has no names or photos yet.
   Add { name, role, photo } entries here (e.g. { name: 'Rtr. Anon', role: 'President',
   photo: '/media/liberty/anon.jpg' }) and the people grid renders real faces. */
export const BOARD = [];

export const PEOPLE = [
  { name: '', role: 'President', photo: '' },
  { name: '', role: 'Vice President', photo: '' },
  { name: '', role: 'Secretary', photo: '' },
  { name: '', role: 'Treasurer', photo: '' },
  { name: '', role: 'Service Chair', photo: '' },
  { name: '', role: 'Public Image', photo: '' },
  { name: '', role: 'Fellowship', photo: '' },
  { name: '', role: 'International Chair', photo: '' }
];

/* Static fallback for the current Rotary year (2026-27), mirroring the
   district record. The live page reads club_profiles + projects from
   ZONE7_DB and only falls back to this snapshot when the network is down.
   Covers are local copies in media/liberty/ry2627/ so the section never
   depends on storage hotlinks. */
export const PROJECTS = [
  {
    id: 'through-the-lens-a-beginner-s-photography-workshop-d3292-62403',
    title: "Through the Lens - A Beginner's Photography Workshop",
    category: 'Virtual Activity',
    date: '2026-12-11',
    location: 'Google Meet',
    cover: '/media/liberty/ry2627/62403.jpg'
  },
  {
    id: 'twinship-renewal-with-rac-central-lumbini-d3292-62406',
    title: 'Twinship Renewal with RAC Central Lumbini',
    category: 'Twin Club Formation',
    date: '2026-11-28',
    location: 'Pokhara, Kaski',
    cover: '/media/liberty/ry2627/62406.jpg'
  },
  {
    id: '1st-ps-meet-pokhara-d3292-62402',
    title: '1st PS Meet, Pokhara',
    category: 'District Event',
    date: '2026-11-28',
    location: 'Pokhara, Kaski',
    cover: '/media/liberty/ry2627/62402.jpg'
  },
  {
    id: 'zonal-express-d3292-62391',
    title: 'Zonal Express',
    category: 'Fund Raising',
    date: '2026-11-26',
    location: 'Kathmandu',
    cover: '/media/liberty/ry2627/62391.jpg'
  },
  {
    id: 'letterhead-exchange-with-rotaract-club-of-kantipur-dental-college-d3292-62404',
    title: 'Letterhead Exchange with Rotaract Club of Kantipur Dental College',
    category: 'Letterhead Exchange',
    date: '2026-11-19',
    location: 'Kantipur Dental College, Samakhusi',
    cover: '/media/liberty/ry2627/62404.jpg'
  },
  {
    id: 'r-tihar-d3292-62405',
    title: 'R-Tihar',
    category: 'Fellowship',
    date: '2026-11-06',
    location: 'Cultural House of Kathmandu, Newroad',
    cover: '/media/liberty/ry2627/62405.jpg'
  },
  {
    id: 'dhading-flood-relief-d3292-62396',
    title: 'Dhading Flood Relief',
    category: 'Special Area Projects',
    date: '2026-09-03',
    location: 'Galchhi, Dhading',
    cover: '/media/liberty/ry2627/62396.jpg'
  },
  {
    id: '15th-club-installation-d3292-62399',
    title: '15th Club Installation',
    category: 'Installation',
    date: '2026-08-15',
    location: 'Liberty College, Anamnagar',
    cover: '/media/liberty/ry2627/62399.jpg'
  }
];

export const STATS = [
  { value: '45', label: 'Events logged' },
  { value: '304', label: 'Reports filed' },
  { value: '21', label: 'Active members' },
  { value: '2012', label: 'Chartered' }
];

export const GOALS = [
  { t: 'Build a stronger, more engaged, sustainable club.' },
  { t: 'Empower members with leadership, career, entrepreneurial skills.' },
  { t: 'Deliver sustainable projects for genuine community needs.' },
  { t: 'Expand global understanding through collaboration & exchange.' },
  { t: 'Create a thriving membership experience, recruitment to leadership.' },
  { t: 'Strengthen the Rotary–Rotaract partnership.' },
  { t: 'Build a professional, recognizable club brand.' }
];

export const FACTS = [
  { k: 'Chartered', v: '1 May 2012' },
  { k: 'Sponsor', v: 'Rotary Club of Nagarjun' },
  { k: 'Twin club', v: 'Rotaract Club of Central Lumbini' },
  { k: 'Meeting', v: 'Every Tuesday · 12:00 PM' },
  { k: 'Where', v: 'Liberty College, Buddha Nagar, Kathmandu-10' },
  { k: 'Instagram', v: '@rotaractcluboflibertycollege' }
];
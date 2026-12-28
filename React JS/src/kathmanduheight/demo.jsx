import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SpeedInsights } from '@vercel/speed-insights/react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  AtSign,
  CalendarDays,
  Mail,
  MapPin,
  Quote,
  Users
} from 'lucide-react';
import { CLUB, BOARD, PROJECTS, STATS, GOALS, FACTS } from './data';
import './demo.css';

function initialsOf(name = '') {
  return (
    String(name)
      .replace(/^Rtr\.\s*/i, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || '?'
  );
}

function roleLabel(role) {
  const value = String(role || '').trim();
  return !value || value.toLowerCase() === 'n/a' ? 'Club Member' : value;
}

/* Live club profile (vision/goals/board) from Supabase via zone7-data.js.
   Falls back to the static snapshot in data.js when unavailable. */
function useLiveProfile() {
  const [profile, setProfile] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // zone7-data.js declares ZONE7_DB as a lexical (const) global, so
        // window.ZONE7_DB is undefined — reference the bare global guarded.
        const db = typeof ZONE7_DB !== 'undefined' ? ZONE7_DB : window.ZONE7_DB;
        if (db?.getClubProfile) {
          const p = await db.getClubProfile('kathmanduheight');
          if (alive && p) setProfile(p);
        }
      } catch {
        /* static fallback stays */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return profile;
}

const GOAL_LABEL = { inprogress: 'In progress', completed: 'Completed', canceled: 'Canceled' };

const MONO_TONES = ['kh-mono-a', 'kh-mono-b', 'kh-mono-c'];

/* --------------------------------------------------------------- shared --- */

function SunArcs({ className = '', tone = 'light' }) {
  const line = tone === 'dark' ? 'var(--on-plum)' : tone === 'ink' ? 'var(--panel-ink)' : 'var(--ink)';
  const coral = tone === 'ink' ? 'var(--panel-ink)' : 'var(--coral)';
  const gold = tone === 'ink' ? 'var(--panel-ink)' : 'var(--marigold)';
  return (
    <svg viewBox="0 0 520 300" aria-hidden="true" className={className} fill="none">
      <path d="M15 292a245 245 0 0 1 490 0" stroke={line} strokeWidth="2" opacity="0.22" />
      <path d="M75 292a185 185 0 0 1 370 0" stroke={coral} strokeWidth="2.5" opacity={tone === 'ink' ? 0.5 : 1} />
      <path d="M135 292a125 125 0 0 1 250 0" stroke={gold} strokeWidth="3" opacity={tone === 'ink' ? 0.72 : 1} />
      <path d="M198 292a62 62 0 0 1 124 0" fill={gold} fillOpacity={tone === 'ink' ? 0.16 : 1} stroke={line} strokeWidth="2" />
    </svg>
  );
}

function SectionHead({ index, label, title, sub }) {
  return (
    <div className="border-t-2 border-[var(--ink)] pt-5">
      <p className="kh-kicker flex items-center gap-3 text-[var(--coral-ink)]">
        <span>{index}</span>
        <span aria-hidden="true" className="h-0.5 w-7 bg-current" />
        <span>{label}</span>
      </p>
      <div className="mt-4 grid gap-5 md:grid-cols-[1.3fr_0.7fr] md:items-end md:gap-10">
        <h2 className="kh-display text-[clamp(2.35rem,5vw,4.5rem)] leading-[0.94] font-extrabold tracking-[-0.035em]">
          {title}
        </h2>
        {sub && (
          <p className="max-w-[40ch] text-base leading-relaxed text-[var(--muted)] md:justify-self-end">{sub}</p>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- hero --- */

function Hero() {
  const lead = PROJECTS[2];
  return (
    <header className="kh-hero relative overflow-hidden">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="kh-kicker flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-[var(--line)] py-4 text-[var(--muted)]">
          <span className="text-[var(--ink)]">The Rising Club · RY 2026–27</span>
          <span className="hidden sm:inline">Zone VII · District 3292</span>
          <span>Chartered 06 · 01 · 2026</span>
        </div>

        <div className="grid items-center gap-14 py-10 sm:py-14 lg:grid-cols-[1.06fr_0.94fr] lg:gap-10 lg:py-20">
          <div>
            <div className="flex items-center gap-3">
              <img
                src={CLUB.logo}
                alt=""
                aria-hidden="true"
                className="h-12 w-12 shrink-0 rounded-full border-2 border-[var(--ink)] bg-white object-contain p-1"
              />
              <div>
                <p className="kh-display text-lg leading-tight font-bold">Rotaract Club of Kathmandu Height</p>
                <p className="kh-kicker mt-0.5 text-[var(--muted)]">New Summit College · Baneshwar</p>
              </div>
            </div>

            <h1 className="kh-display mt-8 text-[clamp(3.6rem,9.2vw,8.2rem)] leading-[0.83] font-extrabold tracking-[-0.055em]">
              Kathmandu
              <br />
              Height
              <br />
              <span className="text-[var(--coral)]">rises.</span>
            </h1>

            <p className="mt-8 max-w-[48ch] text-lg leading-relaxed text-[var(--muted)] sm:text-xl">
              Chartered <strong className="font-semibold text-[var(--ink)]">{CLUB.foundedDisplay}</strong> and
              sponsored by the {CLUB.sponsor}. Based at New Summit College — building competent leaders, one
              Saturday morning at a time.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a href="#projects" className="kh-btn">
                See the first four <ArrowRight aria-hidden="true" className="size-4" strokeWidth={2.25} />
              </a>
              <a href="#board" className="kh-btn-outline">
                Meet the founding board <ArrowDown aria-hidden="true" className="size-4" strokeWidth={2.25} />
              </a>
            </div>

            <dl className="kh-kicker mt-9 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[var(--line)] pt-5 text-[var(--muted)]">
              <div>
                <dt className="sr-only">Active members</dt>
                <dd className="text-[var(--ink)]">{CLUB.active} active members</dd>
              </div>
              <div>
                <dt className="sr-only">Meeting</dt>
                <dd>{CLUB.meeting}</dd>
              </div>
              <div>
                <dt className="sr-only">Where</dt>
                <dd>Baneshwar, Kathmandu-31</dd>
              </div>
            </dl>
          </div>

          <div className="relative mx-auto w-full max-w-[500px] lg:max-w-none">
            <SunArcs className="pointer-events-none absolute top-2 -left-12 w-[118%] max-w-none sm:-left-20" />
            <figure className="relative ml-auto w-[88%] max-w-[450px]">
              <div
                aria-hidden="true"
                className="absolute inset-0 translate-x-4 translate-y-4 border-2 border-[var(--ink)] bg-[var(--lilac)]"
              />
              <div className="kh-arch relative overflow-hidden border-2 border-[var(--ink)] bg-[var(--bg-2)]">
                <img
                  src={lead.img}
                  alt={lead.imgAlt || lead.title}
                  fetchPriority="high"
                  decoding="async"
                  className="aspect-[4/5] w-full object-cover object-[center_45%]"
                />
              </div>
              <figcaption className="kh-kicker relative mt-5 flex items-center justify-between gap-3 text-[var(--muted)]">
                <span className="text-[var(--ink)]">{lead.short} · Kavre</span>
                <span>06 Feb 2026</span>
              </figcaption>
              <div className="absolute -bottom-8 -left-4 grid h-28 w-28 -rotate-6 place-items-center rounded-full border-2 border-[var(--ink)] bg-[var(--marigold)] text-center text-[#2a1733] sm:-left-10 sm:h-32 sm:w-32">
                <div>
                  <span className="kh-kicker block text-[0.54rem]">Chartered</span>
                  <span className="kh-display block text-2xl leading-none font-extrabold sm:text-[1.75rem]">06·01</span>
                  <span className="kh-kicker block text-[0.54rem]">2026</span>
                </div>
              </div>
            </figure>
          </div>
        </div>
      </div>
    </header>
  );
}

/* --------------------------------------------------------------- ledger --- */

function StatsBand() {
  return (
    <section aria-label="The founding ledger" className="kh-band">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="kh-kicker flex items-center justify-between gap-4 border-b border-[var(--band-line)] py-4 text-[var(--band-accent)]">
          <span>The founding ledger</span>
          <span className="text-[var(--band-muted)]">RY 2026–27</span>
        </div>
        <dl className="kh-ledger-grid grid grid-cols-2 md:grid-cols-4">
          {STATS.map((s) => (
            <div key={s.label} className="kh-ledger-cell">
              <dd className="kh-display text-[clamp(2.8rem,5.6vw,4.8rem)] leading-[0.9] font-extrabold tracking-[-0.04em]">
                {s.value}
              </dd>
              <dt className="kh-kicker mt-3 text-[var(--band-muted)]">{s.label}</dt>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- board --- */

function BoardFace({ name, photo, toneIndex = 0, featured = false }) {
  const [failed, setFailed] = useState(false);
  if (photo && !failed) {
    return (
      <img
        src={photo}
        alt={name}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover object-[center_20%] transition-transform duration-700 ease-out group-hover:scale-[1.035]"
      />
    );
  }
  const tone = MONO_TONES[toneIndex % MONO_TONES.length];
  return (
    <div role="img" aria-label={name} className={`flex h-full w-full items-center justify-center ${tone}`}>
      <span
        className={`kh-display leading-none font-extrabold tracking-[-0.04em] ${
          featured ? 'text-[clamp(5rem,15vw,11rem)]' : 'text-[clamp(2.8rem,7vw,4.6rem)]'
        }`}
      >
        {initialsOf(name)}
      </span>
    </div>
  );
}

function Board({ board }) {
  const list = board && board.length ? board : BOARD;

  if (!list || list.length === 0) {
    return (
      <section id="board" className="kh-board w-full scroll-mt-24 border-b-2 border-[var(--ink)] py-16 sm:py-24">
        <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
          <SectionHead
            index="01"
            label="The founding board"
            title="The founding board."
            sub="Kathmandu Height chartered in January 2026 — the officer line-up loads live from the district record."
          />
          <div className="mt-12 border-2 border-[var(--ink)] bg-[var(--bg)] p-7 text-center sm:p-12">
            <span className="kh-mono-a mx-auto mb-5 grid h-16 w-16 place-items-center border-2 border-[var(--ink)]">
              <Users className="size-7" strokeWidth={2} aria-hidden="true" />
            </span>
            <p className="kh-display text-xl font-bold sm:text-2xl">No board line-up on record yet.</p>
            <p className="mx-auto mt-2 max-w-[46ch] text-[15px] leading-relaxed text-[var(--muted)]">
              Club officers can add the President and team via the{' '}
              <a href="/admin" className="font-semibold text-[var(--coral-ink)] underline underline-offset-4">
                Club Admin panel
              </a>
              .
            </p>
          </div>
        </div>
      </section>
    );
  }

  const president = list[0];
  const officers = list.slice(1);
  return (
    <section id="board" className="kh-board w-full scroll-mt-24 border-b-2 border-[var(--ink)] py-16 sm:py-24">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <SectionHead
          index="01"
          label="The founding board"
          title={`${list.length} faces, one founding board.`}
          sub={`From the President’s seat to every committee chair — the ${CLUB.short} team that chartered in January 2026 and plans, funds and delivers the club’s first year.`}
        />

        <article className="mt-12 grid overflow-hidden border-2 border-[var(--ink)] bg-[var(--plum)] text-[var(--on-plum)] lg:grid-cols-[0.95fr_1.05fr]">
          <div className="relative aspect-[4/5] w-full overflow-hidden bg-[var(--bg-2)] lg:aspect-auto lg:min-h-[620px]">
            <BoardFace name={president.name} photo={president.photo} toneIndex={2} featured />
            <span className="kh-kicker absolute top-5 left-5 border-2 border-[var(--ink)] bg-[var(--marigold)] px-3 py-1.5 text-[#2a1733]">
              President · RY 2026–27
            </span>
          </div>
          <div className="relative flex flex-col justify-end overflow-hidden p-6 sm:p-10 lg:p-14">
            <SunArcs
              className="pointer-events-none absolute -top-8 -right-16 hidden w-[400px] sm:block"
              tone="dark"
            />
            <p className="kh-kicker relative text-[var(--marigold)]">The founding President</p>
            <h3 className="kh-display relative mt-4 text-[clamp(2.5rem,5.5vw,5rem)] leading-[0.9] font-extrabold tracking-[-0.035em]">
              {president.name}
            </h3>
            <p className="relative mt-5 max-w-[36ch] text-base leading-relaxed opacity-85 sm:text-lg">
              Leading {CLUB.short} through its vision — one Saturday morning at a time.
            </p>
          </div>
        </article>

        {officers.length > 0 && (
          <div className="mt-8 grid grid-cols-2 gap-x-3 gap-y-7 sm:mt-10 sm:gap-x-5 sm:gap-y-9 md:grid-cols-3 xl:grid-cols-4">
            {officers.map((m, i) => (
              <article key={`${m.name}-${m.role}`} className="group">
                <div className="relative aspect-[4/5] w-full overflow-hidden border-2 border-[var(--ink)] bg-[var(--bg-2)]">
                  <BoardFace name={m.name} photo={m.photo} toneIndex={i} />
                </div>
                <h3 className="kh-display mt-3 text-[1.04rem] leading-[1.1] font-bold tracking-[-0.015em] sm:text-[1.3rem]">
                  {m.name}
                </h3>
                <p className="kh-kicker mt-1.5 text-[0.6rem] text-[var(--coral-ink)] sm:text-[0.66rem]">
                  {roleLabel(m.role)}
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------- projects --- */

function ProjectSpread({ project: p, index }) {
  const flip = index % 2 === 1;
  const gallery = p.gallery || [];
  return (
    <article className="group grid gap-8 lg:grid-cols-12 lg:items-center lg:gap-12">
      <figure className={`lg:col-span-7 ${flip ? 'lg:order-2' : ''}`}>
        <div className="relative">
          <div
            aria-hidden="true"
            className={`absolute inset-0 translate-x-3 translate-y-3 border-2 border-[var(--ink)] ${
              index % 2 === 1 ? 'bg-[var(--lilac)]' : 'bg-[var(--marigold)]'
            }`}
          />
          <div className="kh-arch relative overflow-hidden border-2 border-[var(--ink)] bg-[var(--bg-2)]">
            <img
              src={p.img}
              alt={p.imgAlt || p.title}
              loading={index === 0 ? 'eager' : 'lazy'}
              decoding="async"
              className="aspect-[4/3] w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.025]"
            />
          </div>
        </div>
        <figcaption className="kh-kicker mt-6 flex flex-wrap items-center justify-between gap-2 text-[var(--muted)]">
          <span className="flex items-center gap-2 text-[var(--ink)]">
            <span className="text-[var(--coral-ink)]">{String(index + 1).padStart(2, '0')}</span>
            {p.category}
          </span>
          <span>{p.place.split(',')[0]}</span>
        </figcaption>
      </figure>

      <div className={`lg:col-span-5 ${flip ? 'lg:order-1' : ''}`}>
        <p className="kh-kicker flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[var(--muted)]">
          <span className="inline-flex items-center gap-1.5 text-[var(--ink)]">
            <CalendarDays aria-hidden="true" className="size-3.5 text-[var(--coral-ink)]" strokeWidth={2.25} />
            {p.date}
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-start gap-1.5 text-[0.78rem] leading-snug font-medium tracking-normal normal-case">
            <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[var(--coral-ink)]" strokeWidth={2.25} />
            {p.place}
          </span>
        </p>

        <h3 className="kh-display mt-4 text-[clamp(1.9rem,3.2vw,2.9rem)] leading-[1.02] font-extrabold tracking-[-0.025em]">
          {p.title}
        </h3>
        <p className="mt-4 text-[1.02rem] leading-relaxed font-semibold text-[var(--ink)]">{p.tag}</p>
        <p className="mt-3 text-[15px] leading-relaxed text-[var(--muted)]">{p.body}</p>

        {gallery.length > 0 && (
          <div className="mt-7 grid grid-cols-2 gap-3">
            {gallery.map((g) => (
              <figure key={g.src} className="overflow-hidden border-2 border-[var(--ink)] bg-[var(--bg-2)]">
                <img
                  src={g.src}
                  alt={g.alt}
                  loading="lazy"
                  decoding="async"
                  className="aspect-[4/3] w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                />
              </figure>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

function Projects() {
  return (
    <section id="projects" className="w-full scroll-mt-24 py-16 sm:py-24">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <SectionHead
          index="02"
          label="The first four"
          title="Four projects that gave the club its footing."
          sub="Records logged in the club’s first months — from Maghe Sankranti at Nisaya Sewa Sadan to a communication masterclass in Baneshwar."
        />
        <div className="mt-14 space-y-20 sm:mt-16 sm:space-y-28">
          {PROJECTS.map((p, i) => (
            <ProjectSpread key={p.title} project={p} index={i} />
          ))}
        </div>
        <p className="kh-kicker mt-16 border-t border-[var(--line)] pt-5 text-[var(--muted)]">
          Supported by the Rotary Club of Kathmandu Height · Chartered 06 Jan 2026
        </p>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- about --- */

function About({ vision, goals }) {
  const goalList = goals && goals.length ? goals : GOALS;
  return (
    <section id="about" className="w-full scroll-mt-24 border-t-2 border-[var(--ink)] py-16 sm:py-24">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <SectionHead
          index="03"
          label="The brief"
          title="The newest club in Zone 7, with a head start."
          sub="Chartered 6 January 2026 and sponsored by the Rotary Club of Kathmandu Height — twenty-three active members and a founding plan."
        />

        <div className="mt-12 grid gap-12 lg:grid-cols-[1.02fr_0.98fr] lg:gap-16">
          <div>
            <figure className="relative border-l-2 border-[var(--coral)] pl-6 sm:pl-9">
              <Quote aria-hidden="true" className="absolute -top-3 -left-2 size-9 text-[var(--coral)]" strokeWidth={2} />
              <blockquote className="kh-display text-[clamp(1.9rem,3.6vw,3.25rem)] leading-[1.06] font-bold tracking-[-0.03em]">
                “{vision}”
              </blockquote>
              <figcaption className="kh-kicker mt-5 text-[var(--muted)]">Our vision · The Rising Club</figcaption>
            </figure>

            <div className="mt-10 border-t-2 border-[var(--ink)] pt-6">
              <p className="kh-kicker text-[var(--coral-ink)]">The club file</p>
              <p className="mt-3 max-w-[58ch] text-[15px] leading-relaxed text-[var(--muted)]">{CLUB.about}</p>
            </div>
          </div>

          <div>
            <div className="border-2 border-[var(--ink)] bg-[var(--bg-2)] p-6 sm:p-8">
              <p className="kh-kicker text-[var(--coral-ink)]">{goalList.length} commitments on record</p>
              <ol className="mt-5">
                {goalList.map((g, i) => {
                  const title = typeof g === 'string' ? g : g.t;
                  const rawStatus = typeof g === 'string' ? '' : String(g.s || '');
                  const status = (GOAL_LABEL[rawStatus.toLowerCase()] || rawStatus).trim();
                  return (
                    <li
                      key={`${title}-${i}`}
                      className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-[var(--line)] py-4 first:border-t-0 first:pt-0"
                    >
                      <span className="kh-kicker w-6 shrink-0 text-[var(--coral-ink)]">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <span className="kh-display min-w-0 flex-1 text-[1.05rem] leading-snug font-bold sm:text-[1.16rem]">
                        {title}
                      </span>
                      {status && (
                        <span className="kh-kicker text-[0.58rem] text-[var(--muted)] sm:text-[0.62rem]">{status}</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>

            <dl className="mt-8 grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {FACTS.map((f) => (
                <div key={f.k} className="border-b border-[var(--line)] pb-3.5">
                  <dt className="kh-kicker text-[var(--coral-ink)]">{f.k}</dt>
                  <dd className="mt-1.5 text-[15px] leading-snug font-semibold">{f.v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- invite --- */

function Invite() {
  return (
    <section id="join" className="w-full scroll-mt-24 border-t-2 border-[var(--ink)] pb-16 sm:pb-24">
      <div className="mx-auto max-w-[1200px] px-5 pt-16 sm:px-8 sm:pt-24">
        <div className="kh-invite relative overflow-hidden border-2 border-[var(--ink)] px-6 py-12 sm:px-12 sm:py-16 lg:px-16 lg:py-20">
          <SunArcs
            className="pointer-events-none absolute -right-20 -bottom-10 hidden w-[500px] sm:block"
            tone="ink"
          />
          <div className="relative max-w-[780px]">
            <p className="kh-kicker">The invitation · Everyone is welcome</p>
            <h2 className="kh-display mt-5 text-[clamp(2.8rem,6.4vw,5.7rem)] leading-[0.9] font-extrabold tracking-[-0.04em]">
              Every Saturday, 10:00.
              <br />
              Baneshwar.
            </h2>
            <p className="mt-6 max-w-[50ch] text-lg leading-relaxed font-medium">
              Show up at New Summit College, Basuki Marg — meet the founding members, learn something new, and help
              grow the newest club in Zone 7.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a href={CLUB.igUrl} target="_blank" rel="noreferrer" className="kh-btn-plum">
                <AtSign aria-hidden="true" className="size-4" strokeWidth={2.25} /> @{CLUB.ig}
              </a>
              <a href={`mailto:${CLUB.emails[0]}`} className="kh-btn-outline-plum">
                <Mail aria-hidden="true" className="size-4" strokeWidth={2.25} /> Write to the club
              </a>
            </div>
            <p className="mt-7 flex items-start gap-2 text-sm font-semibold">
              <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={2.25} />
              {CLUB.venue}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- footer --- */

function Footer() {
  return (
    <footer className="kh-footer border-t-2 border-[var(--ink)]">
      <div className="mx-auto max-w-[1200px] px-5 py-14 sm:px-8">
        <div className="flex flex-col gap-10 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <img
                src={CLUB.logo}
                alt={`${CLUB.name} logo`}
                loading="lazy"
                className="h-12 w-12 rounded-full border-2 border-[var(--footer-line)] bg-white object-contain p-1"
              />
              <p className="kh-display text-2xl leading-tight font-extrabold">{CLUB.name}</p>
            </div>
            <p className="kh-kicker mt-4 text-[var(--footer-mut)]">
              {CLUB.meeting} · {CLUB.venue}
            </p>
          </div>
          <div className="flex flex-col gap-3 text-sm font-semibold sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6">
            <a href={CLUB.igUrl} target="_blank" rel="noreferrer" className="kh-link inline-flex items-center gap-1.5">
              @{CLUB.ig} <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </a>
            <a href={`mailto:${CLUB.emails[0]}`} className="kh-link">
              {CLUB.emails[0]}
            </a>
            <a
              href="/kathmanduheight/official"
              className="kh-link inline-flex items-center gap-1.5 text-[var(--marigold)]"
            >
              Official club page <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </a>
          </div>
        </div>
        <div className="mt-10 flex flex-wrap justify-between gap-2 border-t border-[var(--footer-line)] pt-5">
          <p className="kh-kicker text-[var(--footer-mut)]">
            Rotaract Club of Kathmandu Height · Zone VII · District 3292
          </p>
          <p className="kh-kicker text-[var(--footer-mut)]">The Rising Club — 2026/27</p>
        </div>
      </div>
    </footer>
  );
}

/* ------------------------------------------------------------------ app --- */

function App() {
  const profile = useLiveProfile();
  const vision = profile?.vision || CLUB.vision;
  const board = profile && Array.isArray(profile.board) && profile.board.length ? profile.board : BOARD;
  const goals = profile && Array.isArray(profile.goals) && profile.goals.length ? profile.goals : GOALS;

  return (
    <div className="min-h-screen bg-[var(--bg)] font-sans text-[var(--ink)] antialiased">
      <main id="main">
        <Hero />
        <StatsBand />
        <Board board={board} />
        <Projects />
        <About vision={vision} goals={goals} />
        <Invite />
      </main>
      <Footer />
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <SpeedInsights />
  </StrictMode>
);

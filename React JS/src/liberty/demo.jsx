import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  AtSign,
  CalendarDays,
  Mail,
  MapPin
} from 'lucide-react';
import { CLUB, PEOPLE, PROJECTS, STATS, GOALS, FACTS } from './data';
import useLiveProfile, { useLiveProjects } from '../lib/useLiveProfile';
import './demo.css';

/* --------------------------------------------------------------- data ------ */

/* Portal designations arrive verbatim ("N/A" for members without a chair).
   Those become "Club Member" and the board sorts by office, not alphabetically. */
const ROLE_ORDER = [
  'president',
  'immediate past president',
  'vice president',
  'secretary',
  'joint secretary',
  'treasurer',
  'joint treasurer',
  'club advisor',
  'sergeant-at-arms',
  'learning facilitator',
  'young leaders contact',
  'membership chair',
  'service chair',
  'service project chair',
  'international service chair',
  'professional development chair',
  'public image chair',
  'the rotary foundation chair',
  'club administrative'
];

function roleLabel(role) {
  const value = String(role || '').trim();
  return !value || value.toLowerCase() === 'n/a' ? 'Club Member' : value;
}

function roleRank(role) {
  const index = ROLE_ORDER.indexOf(roleLabel(role).toLowerCase());
  return index === -1 ? ROLE_ORDER.length : index;
}

function sortBoard(entries) {
  return [...entries].sort(
    (a, b) =>
      roleRank(a.role) - roleRank(b.role) || String(a.name || '').localeCompare(String(b.name || ''))
  );
}

function initialsOf(name = '') {
  const parts = String(name)
    .replace(/^Rtr\.\s*/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return parts.slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function fmtDate(iso) {
  const [year, month, day] = String(iso || '').slice(0, 10).split('-');
  const label = MONTHS[Number(month) - 1];
  return label ? `${day} ${label} ${year}` : String(iso || '');
}

/* This Rotary year's covers are committed to the repo (the same bytes the
   portal serves); anything newer still resolves through its live cover URL. */
const LOCAL_COVERS = {
  'd3292-62399': '/media/liberty/ry2627/62399.jpg',
  'd3292-62396': '/media/liberty/ry2627/62396.jpg',
  'd3292-62405': '/media/liberty/ry2627/62405.jpg',
  'd3292-62404': '/media/liberty/ry2627/62404.jpg',
  'd3292-62391': '/media/liberty/ry2627/62391.jpg',
  'd3292-62402': '/media/liberty/ry2627/62402.jpg',
  'd3292-62406': '/media/liberty/ry2627/62406.jpg',
  'd3292-62403': '/media/liberty/ry2627/62403.jpg'
};

function coverFor(project) {
  const match = /d3292-(\d+)/.exec(project.id || '');
  const local = match && LOCAL_COVERS[`d3292-${match[1]}`];
  return local || project.cover || project.img;
}

/* "On the cover" rotates through this Rotary year's zonal-meeting group
   photos only — led by the 2nd Zonal Meeting at Liberty College itself.
   Images are committed copies in media/liberty/zonal (plus the PS Meet group
   already in ry2627); the project grid keeps each report's own cover. */
const COVER_SLIDES = [
  { src: '/media/liberty/zonal/zonal-meeting-2.jpg', title: '2nd Zonal Meeting', date: '2026-09-05' },
  { src: '/media/liberty/zonal/zonal-meeting-1.jpg', title: '1st Zonal Meeting', date: '2026-08-08' },
  { src: '/media/liberty/zonal/zonal-meeting-3.jpg', title: '3rd Zonal Meeting', date: '2026-10-03' },
  { src: '/media/liberty/ry2627/62406-group.jpg', title: '1st PS Meet, Pokhara', date: '2026-11-28' },
  { src: '/media/liberty/zonal/zonal-ps-meet-sukedhara.jpg', title: '1st PS Meet, Pokhara', date: '2026-11-28' }
];

/* ------------------------------------------------------------- shared ------ */

function Kicker({ children, className = '' }) {
  return <p className={`lib-kicker text-[var(--muted)] ${className}`}>{children}</p>;
}

function SectionHead({ index, label, title, sub }) {
  return (
    <div className="flex flex-col gap-6 border-t border-[var(--ink)] pt-6 md:flex-row md:items-end md:justify-between">
      <div>
        <p className="lib-kicker flex items-center gap-3 text-[var(--red)]">
          <span>{index}</span>
          <span aria-hidden="true" className="h-px w-6 bg-current" />
          <span>{label}</span>
        </p>
        <h2 className="lib-display mt-4 max-w-[16ch] text-[clamp(2.4rem,5vw,4.5rem)] leading-[0.95] font-bold tracking-[-0.03em]">
          {title}
        </h2>
      </div>
      {sub && <p className="max-w-[36ch] text-base leading-relaxed text-[var(--muted)] md:pb-1 md:text-right">{sub}</p>}
    </div>
  );
}

function Portrait({ name, photo, className = '' }) {
  if (photo) {
    return (
      <img
        src={photo}
        alt={name}
        loading="lazy"
        decoding="async"
        className={`h-full w-full object-cover object-[center_20%] transition-transform duration-700 ease-out group-hover:scale-[1.035] ${className}`}
      />
    );
  }
  return (
    <div
      role="img"
      aria-label={name || 'Board member'}
      className={`flex h-full w-full items-center justify-center bg-[var(--paper-2)] ${className}`}
    >
      <span className="lib-display text-5xl leading-none font-bold text-[var(--red)] sm:text-6xl lg:text-7xl">
        {initialsOf(name)}
      </span>
    </div>
  );
}

/* ---------------------------------------------------------------- hero ----- */

function Hero({ active }) {
  const countLabel = active ? `${active} names` : 'The crew';
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const total = COVER_SLIDES.length;
  useEffect(() => {
    if(paused || total < 2) return;
    if(window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setIdx(i => (i + 1) % total), 4500);
    return () => clearInterval(t);
  }, [paused, total]);
  const go = (n) => setIdx(((n % total) + total) % total);
  const slide = COVER_SLIDES[idx] || COVER_SLIDES[0];
  return (
    <header className="relative overflow-hidden">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-[var(--line)] py-4">
          <p className="lib-kicker">The Empowerment Issue · RY 2026–27</p>
          <p className="lib-kicker">Vol. 14 · Est. 2012</p>
        </div>

        <div className="grid items-end gap-12 py-10 sm:py-14 lg:grid-cols-[1.12fr_0.88fr] lg:gap-14 lg:py-20">
          <div>
            <div className="flex items-center gap-3">
              <img
                src={CLUB.logo}
                alt=""
                aria-hidden="true"
                className="h-11 w-11 rounded-full border border-[var(--line)] bg-white object-contain p-1"
              />
              <p className="lib-display text-lg font-medium">
                Rotaract Club of <span className="font-bold">Liberty College</span>
              </p>
            </div>

            <h1 className="lib-display mt-8 text-[clamp(3.3rem,9vw,7.4rem)] leading-[0.87] font-black tracking-[-0.045em]">
              Empower
              <br />
              to <em className="font-medium text-[var(--red)]">Impact.</em>
            </h1>

            <p className="mt-8 max-w-[47ch] text-lg leading-relaxed text-[var(--muted)] sm:text-xl">
              Chartered on 1 May 2012 in Buddha Nagar. Fourteen years of Tuesdays, {CLUB.events} logged projects
              and one simple brief:{' '}
              <span className="font-semibold text-[var(--ink)]">empower people, then let them loose on the city.</span>
            </p>

            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2">
              <span className="lib-kicker text-[var(--ink)]">Every Tuesday · 12:00 PM</span>
              <span className="lib-kicker text-[var(--ink)]">Liberty College, Buddha Nagar</span>
            </div>

            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <a href="#projects" className="lib-btn">
                Read the issue <ArrowDown className="size-4" strokeWidth={2.25} />
              </a>
              <a href="#board" className="lib-btn-outline">
                Meet the {countLabel} <ArrowRight className="size-4" strokeWidth={2.25} />
              </a>
            </div>
          </div>

          <figure
            className="relative"
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
          >
            <div className="relative aspect-[4/5] w-full overflow-hidden border border-[var(--line)] bg-[var(--paper-2)]">
              {COVER_SLIDES.map((s, i) => (
                <img
                  key={s.src}
                  src={s.src}
                  alt={i === idx ? s.title : ""}
                  aria-hidden={i !== idx}
                  loading={i === 0 ? "eager" : "lazy"}
                  decoding="async"
                  className={`lib-cover-img absolute inset-0 h-full w-full object-cover ${i === idx ? "opacity-100" : "pointer-events-none opacity-0"}`}
                />
              ))}
              <span className="lib-kicker absolute top-4 left-4 bg-[var(--paper)] px-3 py-1.5 text-[var(--ink)]">
                On the cover
              </span>
              <span
                aria-hidden="true"
                className="lib-kicker absolute -right-9 bottom-10 rotate-[-90deg] origin-bottom-right text-[var(--paper)] mix-blend-difference"
              >
                {fmtDate(slide.date)}
              </span>
            </div>
            <figcaption className="mt-3 flex items-start justify-between gap-4 border-t border-[var(--line)] pt-3">
              <span className="lib-display text-base leading-snug font-semibold">{slide.title}</span>
              <span className="lib-kicker shrink-0 pt-0.5 text-[var(--muted)]">{fmtDate(slide.date)}</span>
            </figcaption>
            <div className="mt-3 flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5" aria-label="Cover photos">
                {COVER_SLIDES.map((s, i) => (
                  <button
                    key={s.src}
                    type="button"
                    className={`lib-cover-dot${i === idx ? " active" : ""}`}
                    onClick={() => go(i)}
                    aria-label={`Show cover photo ${i + 1} of ${total}: ${s.title}`}
                    aria-current={i === idx}
                  />
                ))}
              </div>
              <div className="flex gap-2">
                <button type="button" className="lib-cover-nav" onClick={() => go(idx - 1)} aria-label="Previous cover photo">‹</button>
                <button type="button" className="lib-cover-nav" onClick={() => go(idx + 1)} aria-label="Next cover photo">›</button>
              </div>
            </div>
            <div
              aria-hidden="true"
              className="lib-kicker absolute -left-3 top-20 hidden -rotate-6 border-2 border-[var(--red)] bg-[var(--paper)] px-3 py-2 text-[var(--red)] sm:block"
            >
              Est. 01 May 2012
            </div>
          </figure>
        </div>
      </div>
    </header>
  );
}

/* --------------------------------------------------------------- stats ----- */

function StatsBand() {
  return (
    <section aria-label="Club in numbers" className="lib-band">
      <div className="lib-stats-grid mx-auto grid max-w-[1200px] grid-cols-2 px-5 sm:px-8 md:grid-cols-4">
        {STATS.map((s) => (
          <div key={s.label} className="px-1 py-8 sm:px-5 sm:py-11">
            <p className="lib-display text-[clamp(2.6rem,4.6vw,4.2rem)] leading-none font-bold tracking-[-0.03em]">
              {s.value}
            </p>
            <p className="lib-kicker mt-3 text-[color-mix(in_srgb,var(--paper)_70%,transparent)]">{s.label}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ projects ----- */

function ProjectCard({ project, index, big = false }) {
  const place = project.location || project.place;
  return (
    <article className="group">
      <div className="overflow-hidden border border-[var(--line)] bg-[var(--paper-2)]">
        <img
          src={coverFor(project)}
          alt={project.title}
          loading={big ? 'eager' : 'lazy'}
          decoding="async"
          className={`${big ? 'aspect-[16/10]' : 'aspect-[4/3]'} w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.035]`}
        />
      </div>
      <div className="mt-4 flex items-center gap-3">
        <span className="lib-kicker text-[var(--red)]">{String(index + 1).padStart(2, '0')}</span>
        <span aria-hidden="true" className="h-px w-5 bg-[var(--line)]" />
        <span className="lib-kicker text-[var(--muted)]">{project.category || 'Project'}</span>
      </div>
      <h3
        className={`lib-display mt-2 leading-[1.08] font-bold tracking-[-0.02em] ${
          big ? 'text-3xl sm:text-[2.5rem]' : 'text-[1.55rem] sm:text-[1.7rem]'
        }`}
      >
        {project.title}
      </h3>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5">
          <CalendarDays aria-hidden="true" className="size-3.5 text-[var(--red)]" strokeWidth={2} />
          {fmtDate(project.date)}
        </span>
        {place && (
          <span className="inline-flex items-center gap-1.5">
            <MapPin aria-hidden="true" className="size-3.5 text-[var(--red)]" strokeWidth={2} />
            {place}
          </span>
        )}
      </div>
    </article>
  );
}

function Projects({ projects }) {
  const list = projects && projects.length ? projects : PROJECTS;
  const lead = list.slice(0, 2);
  const rest = list.slice(2);
  return (
    <section id="projects" className="w-full scroll-mt-6 py-16 sm:py-24">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <SectionHead
          index="01"
          label="The year so far"
          title={`${list.length} dispatches from this year.`}
          sub="Every mission the club has logged so far this Rotary year — real dates, real venues, and the actual cover from each report."
        />
        <div className="mt-12 grid gap-x-6 gap-y-12 md:grid-cols-2 lg:gap-x-8">
          {lead.map((p, i) => (
            <ProjectCard key={p.id || p.title} project={p} index={i} big />
          ))}
        </div>
        {rest.length > 0 && (
          <div className="mt-12 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-8">
            {rest.map((p, i) => (
              <ProjectCard key={p.id || p.title} project={p} index={i + lead.length} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- board ----- */

function BoardSection({ board }) {
  const live = !!(board && board.length);
  const sorted = live ? sortBoard(board) : null;
  const president = sorted ? sorted[0] : null;
  const officers = sorted ? sorted.slice(1) : [];

  return (
    <section id="board" className="w-full scroll-mt-6 border-t border-[var(--line)] py-16 sm:py-24">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <SectionHead
          index="02"
          label="The people"
          title={live ? `${sorted.length} names, one crew.` : 'The people are the magazine.'}
          sub={`From the president’s seat to every chair — the ${CLUB.short} team that plans, funds and delivers every issue.`}
        />

        {!live && (
          <>
            <p className="mt-10 max-w-[58ch] text-base leading-relaxed text-[var(--muted)]">
              The 2026–27 roster loads live from the district record. If it doesn’t appear, the club’s officers
              can publish it from the Club Admin panel.
            </p>
            <div className="mt-8 grid grid-cols-2 gap-x-3 gap-y-8 sm:gap-x-5 lg:grid-cols-4">
              {PEOPLE.map((p, i) => (
                <article key={p.role} className="group">
                  <div className="flex aspect-[4/5] items-center justify-center border border-dashed border-[var(--line)] bg-[var(--paper-2)]">
                    <span className="lib-display text-5xl font-bold text-[var(--muted)] sm:text-6xl">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <h3 className="lib-display mt-3 text-[1.15rem] leading-tight font-bold">{p.role}</h3>
                  <p className="lib-kicker mt-1 text-[var(--muted)]">Roster loading</p>
                </article>
              ))}
            </div>
          </>
        )}

        {live && (
          <>
            <article className="group mt-12 grid overflow-hidden border border-[var(--line)] lg:grid-cols-[1.02fr_0.98fr]">
              <div className="relative aspect-[4/5] w-full overflow-hidden bg-[var(--paper-2)] lg:aspect-auto lg:min-h-[640px]">
                <Portrait name={president.name} photo={president.photo} />
              </div>
              <div className="lib-band-red flex flex-col justify-end p-7 sm:p-12 lg:p-14">
                <p className="lib-kicker opacity-80">President · RY 2026–27</p>
                <h3 className="lib-display mt-4 text-[clamp(2.6rem,5vw,4.8rem)] leading-[0.92] font-bold tracking-[-0.035em]">
                  {president.name}
                </h3>
                <p className="mt-5 max-w-[34ch] text-base leading-relaxed opacity-90 sm:text-lg">
                  Leading {CLUB.short} — one Tuesday at midday, one issue at a time.
                </p>
              </div>
            </article>

            {officers.length > 0 && (
              <div className="mt-10 grid grid-cols-2 gap-x-3 gap-y-8 sm:mt-12 sm:gap-x-5 sm:gap-y-10 lg:grid-cols-3">
                {officers.map((m) => (
                  <article key={`${m.name}-${m.role}`} className="group">
                    <div className="aspect-[4/5] w-full overflow-hidden border border-[var(--line)] bg-[var(--paper-2)]">
                      <Portrait name={m.name} photo={m.photo} />
                    </div>
                    <h3 className="lib-display mt-3 text-[1.15rem] leading-[1.12] font-bold tracking-[-0.01em] sm:text-[1.35rem]">
                      {m.name}
                    </h3>
                    <p className="lib-kicker mt-1.5 text-[var(--red)]">{roleLabel(m.role)}</p>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- about ----- */

function About({ vision, goals }) {
  const goalList = goals && goals.length ? goals : GOALS;
  return (
    <section id="about" className="w-full scroll-mt-6 border-t border-[var(--line)] py-16 sm:py-24">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <SectionHead
          index="03"
          label="The brief"
          title="Built in Buddha Nagar, 2012."
          sub="One college, one sponsor, one twin club — and a seven-point plan that keeps the club pointed outward."
        />

        <div className="mt-12 grid gap-12 lg:grid-cols-[1.08fr_0.92fr] lg:gap-16">
          <figure className="relative border-l-2 border-[var(--red)] pl-6 sm:pl-10">
            <span
              aria-hidden="true"
              className="lib-display absolute -top-12 -left-2 text-[10rem] leading-none font-bold text-[var(--red)] opacity-15 select-none"
            >
              &ldquo;
            </span>
            <blockquote className="lib-display relative text-[clamp(1.75rem,3vw,2.75rem)] leading-[1.16] font-medium tracking-[-0.02em] italic">
              {vision}
            </blockquote>
            <figcaption className="lib-kicker mt-6 text-[var(--muted)]">Our vision · Empower to Impact</figcaption>
          </figure>

          <div>
            <p className="lib-kicker text-[var(--red)]">{goalList.length} active goals</p>
            <ol className="mt-4 border-t border-[var(--line)]">
              {goalList.map((g, i) => (
                <li
                  key={g.t || g}
                  className="grid grid-cols-[2.25rem_1fr] gap-3 border-b border-[var(--line)] py-4"
                >
                  <span className="lib-kicker pt-1 text-[var(--red)]">{String(i + 1).padStart(2, '0')}</span>
                  <span className="text-[15px] leading-snug font-medium">{g.t || g}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="mt-14 grid gap-10 border-t border-[var(--ink)] pt-8 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
          <div>
            <p className="lib-kicker text-[var(--red)]">The file</p>
            <p className="mt-4 max-w-[54ch] text-base leading-relaxed text-[var(--muted)]">{CLUB.about}</p>
          </div>
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {FACTS.map((f) => (
              <div key={f.k} className="border-b border-[var(--line)] pb-4">
                <dt className="lib-kicker text-[var(--muted)]">{f.k}</dt>
                <dd className="mt-1.5 text-[15px] leading-snug font-medium">{f.v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- cta ----- */

function Cta() {
  return (
    <section id="join" className="lib-band-red w-full scroll-mt-6">
      <div className="mx-auto grid max-w-[1200px] gap-10 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[1.2fr_0.8fr] lg:items-end">
        <div>
          <p className="lib-kicker opacity-80">The invitation</p>
          <h2 className="lib-display mt-5 text-[clamp(2.8rem,6.4vw,5.8rem)] leading-[0.9] font-bold tracking-[-0.04em]">
            Tuesdays, 12:00.
            <br />
            Buddha Nagar.
          </h2>
          <p className="mt-6 max-w-[42ch] text-lg leading-relaxed opacity-90">
            {CLUB.meetingLine} — Liberty College, Buddha Nagar, Kathmandu-10. New hands are welcome any week.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row lg:flex-col lg:items-end">
          <a
            href={CLUB.igUrl}
            target="_blank"
            rel="noreferrer"
            className="lib-btn-onred w-full sm:w-auto"
          >
            <AtSign aria-hidden="true" className="size-4" strokeWidth={2.25} /> @{CLUB.ig}
          </a>
          <a href={`mailto:${CLUB.emails[0]}`} className="lib-btn-onred-outline w-full sm:w-auto">
            <Mail aria-hidden="true" className="size-4" strokeWidth={2.25} /> Write to the club
          </a>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------- footer ----- */

function Footer() {
  return (
    <footer className="w-full">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-8 px-5 py-12 sm:px-8 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <img
              src={CLUB.logo}
              alt={`${CLUB.name} logo`}
              loading="lazy"
              className="h-12 w-12 rounded-full border border-[var(--line)] bg-white object-contain p-1"
            />
            <p className="lib-display text-xl leading-tight font-bold">{CLUB.name}</p>
          </div>
          <p className="lib-kicker mt-3 text-[var(--muted)]">
            {CLUB.meeting} · {CLUB.venue}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm font-medium">
          <a href={CLUB.igUrl} target="_blank" rel="noreferrer" className="lib-link inline-flex items-center gap-1">
            @{CLUB.ig} <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
          <a href={`mailto:${CLUB.emails[0]}`} className="lib-link">
            {CLUB.emails[0]}
          </a>
          <a href="/liberty/official" className="lib-link inline-flex items-center gap-1 text-[var(--red)]">
            Official club page <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
        </div>
      </div>
      <div className="border-t border-[var(--line)]">
        <div className="mx-auto flex max-w-[1200px] flex-wrap justify-between gap-2 px-5 py-4 sm:px-8">
          <p className="lib-kicker text-[var(--muted)]">Rotaract Club of Liberty College · Zone VII · District 3292</p>
          <p className="lib-kicker text-[var(--muted)]">The Empowerment Issue — 2026/27</p>
        </div>
      </div>
    </footer>
  );
}

/* ---------------------------------------------------------------- app ------ */

function App() {
  const profile = useLiveProfile('liberty');
  const liveProjects = useLiveProjects('liberty');
  const vision = profile?.vision || CLUB.vision;
  const board = profile && Array.isArray(profile.board) && profile.board.length ? profile.board : null;
  const goals = profile && Array.isArray(profile.goals) && profile.goals.length ? profile.goals : GOALS;
  const projects = liveProjects && liveProjects.length ? liveProjects : PROJECTS;
  const active = board ? board.length : null;

  return (
    <div className="min-h-screen bg-[var(--paper)] font-sans text-[var(--ink)] antialiased">
      <main id="main">
        <Hero active={active} />
        <StatsBand />
        <Projects projects={projects} />
        <BoardSection board={board} />
        <About vision={vision} goals={goals} />
        <Cta />
      </main>
      <Footer />
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);

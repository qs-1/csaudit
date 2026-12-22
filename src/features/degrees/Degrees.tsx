import { ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, Circle, Clock3 } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ScreenHeader } from '@/app/Shell';
import type { YearBundle } from '@/data/compose';
import { asset, catalogFor, MAJORS, majorOf, pdfPage, YEARS } from '@/data/registry';
import { accepts, buildPath, level, slotHint, type Catalog, type Line, type PoolGroup, type Result } from '@/engine';
import { PrereqMap } from '@/features/path/CourseMap';
import { Ruler } from '@/features/path/Ruler';
import { courseInfo, rulerTerms } from '@/features/path/usePath';
import { useIsMobile } from '@/lib/hooks';
import { go, useParam } from '@/lib/route';
import { blockStyle, familyOf } from '@/lib/families';
import { cn, num, plural } from '@/lib/utils';
import { useBundle, useModel, type Model } from '@/state/model';
import { actions, useStore } from '@/state/store';
import { Button } from '@/ui/button';
import { Card, CardHead, Code, Empty } from '@/ui/card';
import { Segmented, Select } from '@/ui/controls';
import { complete, fitOf, useFits, useMinors, type Fit, type MinorFit } from './useDegrees';

type Tab = 'majors' | 'minors';

/**
 * Every major and minor in a catalog, measured against the transcript: what switching or adding one would take. Works
 * without a transcript too, as a plain guide to what each degree asks for.
 */
export function Degrees() {
  const m = useModel();
  const param = useParam();
  const mobile = useIsMobile();
  const chosen = useStore((s) => s.programId);
  const [year, setYear] = useState<string | null>(null);
  const minorParam = param.startsWith('minor.') ? param.slice(6) : null;
  const [tab, setTab] = useState<Tab>(minorParam ? 'minors' : 'majors');
  useEffect(() => { if (param) setTab(minorParam ? 'minors' : 'majors'); }, [param, minorParam]);
  // Another degree starts at its top, not wherever the last one was scrolled to.
  const last = useRef(param);
  useLayoutEffect(() => { if (last.current !== param) { last.current = param; window.scrollTo(0, 0); } }, [param]);
  const newest = YEARS[YEARS.length - 1]!;
  const shownYear = year ?? (m && (!m.bare || chosen) ? m.year : newest);
  const { bundle, failed } = useBundle(shownYear);
  const rows = m?.transcript.rows ?? [];
  const own = m && (!m.bare || chosen) ? m.catalog : null;
  const fits = useFits(rows, bundle, own);
  const minors = useMinors(rows, bundle, own);
  if (!m) return null;

  const fit = !minorParam && (param ? fits.find((f) => f.id === param) : mobile || tab === 'minors' ? undefined : fits[0]);
  const minor = minorParam ? minors.find((n) => n.id === minorParam) : mobile || tab === 'majors' || param ? undefined : minors[0];
  const detail = fit ? <MajorDetail key={fit.catalog.id} m={m} fit={fit} bundle={bundle!} own={own} /> : minor ? <MinorDetail key={minor.id} m={m} n={minor} bundle={bundle!} /> : null;

  if (mobile && param) {
    return (
      <>
        <button type="button" onClick={() => go('degrees')} className="-ml-1.5 mt-5 inline-flex h-10 items-center gap-0.5 text-base text-fg-2"><ChevronLeft className="size-5" strokeWidth={1.5} />Degrees</button>
        <div className="pt-2">{detail ?? <Missing failed={failed} loading={!bundle && !failed} param={param} year={shownYear} />}</div>
      </>
    );
  }

  const list = (
    <Card className="pb-2 max-lg:overflow-hidden">
      <div className="z-10 flex items-center justify-between gap-3 rounded-t-card bg-surface px-5 pb-3 pt-5 lg:sticky lg:top-0">
        <Segmented<Tab> label="Show" value={tab} onChange={(t) => { setTab(t); if (param) go('degrees'); }} options={[{ value: 'majors', label: 'Majors' }, { value: 'minors', label: 'Minors' }]} />
        <Select label="Catalog year" value={shownYear} onChange={setYear} className="h-9" options={[...YEARS].reverse().map((y) => ({ value: y, label: y.replace('-', '/') }))} />
      </div>
      {!bundle ? <p className="px-5 py-12 text-center text-sm text-fg-3">{failed ? 'The catalog didn\'t load. Check your connection and reload.' : 'Loading the catalog'}</p> : tab === 'majors' ? (
        <ul>{fits.map((f) => <MajorRow key={f.id} f={f} on={fit === f && !mobile} bare={!rows.length} />)}</ul>
      ) : (
        <ul>{minors.map((n) => <MinorRow key={n.id} n={n} on={minor === n && !mobile} bare={!rows.length} />)}</ul>
      )}
    </Card>
  );

  return (
    <>
      <ScreenHeader eyebrow={rows.length ? 'Measured against your transcript' : 'What each degree asks for'} title="Degrees" />
      <div className="grid items-start gap-5 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)]">
        <div data-list className="lg:no-scrollbar lg:sticky lg:top-6 lg:max-h-[calc(100dvh-48px)] lg:overflow-y-auto lg:rounded-card">{list}</div>
        {mobile ? null : <div className="min-w-0">{detail ?? (bundle && param ? <Missing param={param} year={shownYear} /> : null)}</div>}
      </div>
    </>
  );
}

function Missing({ param, year, failed, loading }: { param: string; year: string; failed?: boolean; loading?: boolean }) {
  const name = MAJORS.find((x) => x.id === param)?.program;
  if (loading) return null;
  return <Card><Empty title={failed ? 'The catalog didn\'t load' : `Not in the ${year.replace('-', '/')} catalog`}>{failed ? 'Check your connection and reload.' : name ? `${name} is offered in another year. Change the catalog year on the list.` : 'Pick a degree from the list.'}</Empty></Card>;
}

/* ---------- The list ---------- */

const ROW = 'flex w-full flex-col px-5 py-3 text-left transition-colors hover:bg-surface-2/60';

/** Brings the open row into the list's own view when it was opened from elsewhere. Never moves the page. */
function useInView(on: boolean) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const el = ref.current, box = el?.closest<HTMLElement>('[data-list]');
    if (!on || !el || !box || box.scrollHeight <= box.clientHeight) return;
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += a.top - b.top - (b.height - a.height) / 2;
  }, [on]);
  return ref;
}

function MajorRow({ f, on, bare }: { f: Fit; on: boolean; bare: boolean }) {
  const ref = useInView(on);
  const r = f.result;
  const total = Math.max(r.target, r.earned + r.ipCredits + r.need) || 1;
  // What the credits already earned are worth here: everything except what is still to take.
  const counts = total - r.need;
  return (
    <li>
      <a ref={ref} href={`#/degrees/${f.id}`} aria-current={on ? 'true' : undefined} className={cn(ROW, on && 'bg-surface-2')}>
        <span className="flex w-full items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-base">{f.catalog.program}</span>
          <span className="tnum shrink-0 text-sm text-fg-2">{bare ? `${f.catalog.totalCredits} cr` : r.need ? `${r.need} cr left` : complete(r) ? 'Complete' : 'Internship left'}</span>
        </span>
        {bare ? null : (
          <>
            <span className="mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-fg/[0.08]" aria-hidden>
              <span className="block h-full rounded-full bg-done" style={{ width: `${(counts / total) * 100}%`, opacity: f.mine ? 1 : 0.55 }} />
            </span>
            <span className="mt-1.5 text-xs text-fg-3">{f.mine ? 'Your major' : plural(f.semesters, 'semester')}{f.mine && f.semesters ? ` · ${plural(f.semesters, 'semester')}` : ''}</span>
          </>
        )}
      </a>
    </li>
  );
}

function MinorRow({ n, on, bare }: { n: MinorFit; on: boolean; bare: boolean }) {
  const followed = useStore((s) => s.minors.includes(n.id));
  const ref = useInView(on);
  return (
    <li>
      <a ref={ref} href={`#/degrees/minor.${n.id}`} aria-current={on ? 'true' : undefined} className={cn(ROW, on && 'bg-surface-2')}>
        <span className="flex w-full items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-base">{n.label}</span>
          <span className="tnum shrink-0 text-sm text-fg-2">{bare ? `${n.total} cr` : n.left ? `${n.left} cr left` : 'Complete'}</span>
        </span>
        {bare ? null : (
          <>
            <span className="mt-2 flex h-1.5 w-full gap-[3px]" aria-hidden>
              {n.have ? <span className="rounded-full bg-done" style={{ flex: n.have }} /> : null}
              {n.doing ? <span className="rounded-full bg-doing" style={{ flex: n.doing }} /> : null}
              {n.left ? <span className="rounded-full bg-fg/[0.08]" style={{ flex: n.left }} /> : null}
            </span>
            {followed ? <span className="mt-1.5 text-xs text-fg-3">On your overview</span> : null}
          </>
        )}
      </a>
    </li>
  );
}

/* ---------- One major ---------- */

const Figure = ({ value, label }: { value: ReactNode; label: string }) => (
  <div>
    <p className="tnum text-[26px] font-medium leading-none tracking-[-0.02em]">{value}</p>
    <p className="mt-2 text-sm text-fg-3">{label}</p>
  </div>
);

function MajorDetail({ m, fit: base, bundle, own }: { m: Model; fit: Fit; bundle: YearBundle; own: Catalog | null }) {
  const [variant, setVariant] = useState(base.catalog.variant?.id ?? '');
  const entry = MAJORS.find((x) => x.id === base.id)?.years[bundle.year];
  const rows = m.transcript.rows;
  const has = rows.length > 0;
  const fit = useMemo(() => {
    if (!entry?.variants || variant === (base.catalog.variant?.id ?? '')) return base;
    const c = catalogFor(`${base.id}${variant ? `.${variant}` : ''}-${bundle.year}`, bundle);
    return c ? fitOf(rows, c, bundle, own ? majorOf(own) : null) : base;
  }, [variant, base, entry, bundle, rows, own]);
  const { catalog: cat, result: r } = fit;
  const mine = own?.id === cat.id;

  // Courses already taken that would only count as free electives here.
  const spare = r.extra.filter((e) => e.state === 'done' && level(e.code) > 0);
  const over = r.earned + r.ipCredits + r.need - r.target;

  const use = () => {
    const { programId, assumptions, path } = useStore.getState();
    actions.setProgram(cat.id);
    toast(`${cat.degree ?? cat.program} is your major now`, { action: { label: 'Undo', onClick: () => useStore.setState({ programId, assumptions, path }) } });
  };

  return (
    <div className="flex flex-col gap-5 md:gap-6">
      <Card className="px-5 pb-6 pt-6 md:px-8 md:pb-7 md:pt-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <h2 className="display text-[24px] leading-tight md:text-[28px]">{cat.degree ?? `BS ${cat.program}`}</h2>
            <p className="mt-1.5 text-md text-fg-2">
              {!has ? `${cat.totalCredits} credits over ${cat.policy.minRegularSemesters} semesters.`
                : mine ? r.verdict.detail
                : !complete(r) ? `Switching would leave ${r.need} credits, about ${plural(fit.semesters, 'semester')}.` : 'Your courses already cover this degree.'}
            </p>
          </div>
          {mine ? null : <Button size="lg" className="hidden shrink-0 md:inline-flex" onClick={use}>Use as my major</Button>}
        </div>
        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-6 border-t border-line pt-6 md:grid-cols-4">
          {has ? (
            <>
              <Figure value={r.need} label="Credits left" />
              <Figure value={fit.semesters} label="Semesters" />
              <Figure value={r.stats.matt ? num(r.stats.mgpa) : '–'} label={`Major GPA, min ${num(cat.minMajorCgpa)}`} />
              <Figure value={over > 0 ? over : 0} label={`Credits over ${r.target}`} />
            </>
          ) : (
            <>
              <Figure value={cat.totalCredits} label="Credits" />
              <Figure value={cat.groups.filter((g) => g.kind === 'all' && g.id !== 'ge').reduce((a, g) => a + (g.kind === 'all' ? g.courses.length : 0), 0)} label="Named major courses" />
              <Figure value={cat.upper.min} label={`Courses at ${cat.upper.level}+`} />
              <Figure value={num(cat.minMajorCgpa)} label="Major GPA minimum" />
            </>
          )}
        </div>
        {entry?.variants?.length ? (
          <div className="mt-6 flex items-center justify-between gap-4 border-t border-line pt-5">
            <span className="text-base">Specialization</span>
            <Select
              label="Specialization"
              className="max-w-[60%]"
              value={variant}
              onChange={setVariant}
              options={[{ value: '', label: entry.plain ? 'None' : 'Not chosen yet' }, ...entry.variants.map((v) => ({ value: v.id, label: v.label }))]}
            />
          </div>
        ) : null}
        {mine ? null : (
          <button type="button" onClick={use} className="mt-6 flex h-11 w-full items-center justify-between rounded-inner bg-surface-2 pl-4 pr-3 text-base font-medium transition-colors active:bg-surface-3 md:hidden">
            Use as my major<ChevronRight className="size-4 text-fg-3" strokeWidth={1.75} />
          </button>
        )}
      </Card>

      {has && !mine ? <Carry r={r} spare={spare.map((e) => e.code)} over={over} /> : null}

      <Requirements cat={cat} r={r} bundle={bundle} has={has} />

      {has ? null : <Suggested cat={cat} r={r} bundle={bundle} />}

      <Card className="px-5 pb-6 pt-6 md:px-6">
        <h2 className="display text-[19px] leading-7 md:text-[21px]">What opens what</h2>
        <PrereqMap result={r} plain={!has} className="mt-1" />
      </Card>

      <Source cat={cat} />
    </div>
  );
}

/** What the credits already earned would be worth in this degree, as one bar. */
function Carry({ r, spare, over }: { r: Result; spare: string[]; over: number }) {
  const have = r.earned + r.ipCredits;
  const sum = (f: (group: string) => boolean) => r.lines.filter((l) => (l.state === 'done' || l.state === 'ip') && f(l.group)).reduce((a, l) => a + l.credits, 0);
  const ge = sum((g) => familyOf(g) === 'ge');
  const major = sum((g) => familyOf(g) !== 'ge');
  const lost = Math.min(Math.max(0, over), Math.max(0, have - ge - major));
  const parts: { label: string; n: number; style?: CSSProperties }[] = [
    { label: 'Major', n: major, style: blockStyle('core', true) },
    { label: 'General education', n: ge, style: blockStyle('ge', true) },
    { label: 'Free electives', n: Math.max(0, have - ge - major - lost), style: { background: 'rgb(var(--fg) / 0.3)' } },
    { label: 'More than it needs', n: lost },
  ].filter((p) => p.n > 0);
  if (!have) return null;
  return (
    <Card className="pb-6">
      <CardHead title={`Where your ${have} credits would go`} />
      <div className="mt-5 px-5 md:px-6">
        <div className="flex h-9 gap-1" aria-hidden>
          {parts.map((p) => <span key={p.label} className={cn('min-w-1 rounded-[8px]', !p.style && 'bg-fg/[0.08]')} style={{ flex: p.n, ...p.style }} />)}
        </div>
        <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 md:flex md:gap-x-9">
          {parts.map((p) => (
            <li key={p.label} className="min-w-0">
              <span className="tnum block text-lg font-medium leading-none">{p.n}</span>
              <span className="mt-1.5 flex items-center gap-1.5 text-sm text-fg-3"><span aria-hidden className={cn('size-2.5 shrink-0 rounded-[3px]', !p.style && 'bg-fg/[0.12]')} style={p.style} />{p.label}</span>
            </li>
          ))}
        </ul>
        {spare.length ? (
          <details className="group mt-5 border-t border-line pt-4 text-sm">
            <summary className="flex cursor-pointer list-none items-center gap-1 text-fg-2 transition-colors hover:text-fg [&::-webkit-details-marker]:hidden">
              {plural(spare.length, 'course')} outside its requirements<ChevronDown className="size-4 text-fg-3 transition-transform duration-200 group-open:rotate-180" strokeWidth={1.5} />
            </summary>
            <p className="num mt-2 leading-6 text-fg-3">{spare.join(', ')}</p>
          </details>
        ) : null}
      </div>
    </Card>
  );
}

/** Eight semesters from nothing, for someone still choosing a degree. */
function Suggested({ cat, r, bundle }: { cat: Catalog; r: Result; bundle: YearBundle }) {
  const mobile = useIsMobile();
  const terms = useMemo(() => rulerTerms([], r, buildPath(r, cat, { course: courseInfo(bundle), start: `${cat.admits[0]} Fall` })), [cat, r, bundle]);
  return (
    <Card className="pb-5">
      <CardHead title={`${terms.length} semesters`} sub="One way through that keeps prerequisites in order" />
      <div className="mt-5 px-5 md:px-6"><Ruler terms={terms} unit={mobile ? 13 : 14} /></div>
    </Card>
  );
}

function Requirements({ cat, r, bundle, has }: { cat: Catalog; r: Result; bundle: YearBundle; has: boolean }) {
  const groups = cat.groups.map((g) => ({ g, lines: r.lines.filter((l) => l.group === g.id) })).filter((x) => x.lines.length);
  return (
    <Card className="pb-5">
      <CardHead title="Requirements" sub={has ? 'Ticked where your transcript already covers it' : undefined} />
      <div className="mt-3 grid min-w-0 grid-cols-1 gap-x-12 md:px-6 xl:grid-cols-2">
        {groups.map(({ g, lines }) => (
          <section key={g.id} className="min-w-0 pt-5">
            <h3 className="flex items-baseline justify-between gap-3 border-b border-line px-5 pb-2 text-sm text-fg-3 md:px-0">
              <span className="truncate">{g.label}</span>
              <span className="num shrink-0 text-xs">{g.kind === 'pool' && g.creditsNeed !== undefined ? `${g.creditsNeed} cr` : g.kind === 'pool' ? `${g.need} × ${g.credits} cr` : `${g.courses.reduce((a, c) => a + c.credits, 0)} cr`}</span>
            </h3>
            {g.kind === 'all'
              ? <ul className="pt-1">{lines.map((l) => <Row key={l.key} l={l} has={has} />)}</ul>
              : <Pool g={g} lines={lines} bundle={bundle} has={has} cat={cat} />}
          </section>
        ))}
      </div>
      {r.free > 0 && !has ? <p className="px-5 pt-5 text-sm text-fg-3 md:px-6">Plus {r.free} credits of free electives, any course.</p> : null}
      {cat.also?.length || cat.remarks?.length ? (
        <ul className="mx-5 mt-5 flex flex-col gap-1.5 border-t border-line pt-4 text-sm text-fg-2 md:mx-6">
          {r.also.map((a) => <li key={a.label}>{a.label}: {has ? `${a.withIp} of ${a.need}` : a.need}{a.unit === 'credits' ? ' credits' : ''}</li>)}
          {cat.remarks?.map((t) => <li key={t}>{t}</li>)}
        </ul>
      ) : null}
    </Card>
  );
}

function StateIcon({ l }: { l: Line }) {
  const c = 'size-4 shrink-0';
  if (l.state === 'done' || l.state === 'exempt') return <Check className={cn(c, 'text-fg-2')} strokeWidth={1.75} aria-label="Done" />;
  if (l.state === 'ip') return <Clock3 className={cn(c, 'text-doing-ink')} strokeWidth={1.5} aria-label="In progress" />;
  return <Circle className={cn(c, 'text-fg/25')} strokeWidth={1.5} aria-label="Left" />;
}

function Row({ l, has }: { l: Line; has: boolean }) {
  const code = [l.code, ...(l.alts ?? [])].join(' / ');
  return (
    <li className="flex items-center gap-3 px-5 py-2 md:px-0">
      {has ? <StateIcon l={l} /> : null}
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-base', has && l.state === 'missing' && 'text-fg')}>{l.title || l.code}</span>
        <span className="num mt-0.5 block truncate text-xs text-fg-3">{l.title ? code : ''}{l.state === 'covered' || (l.evidence && l.credits === 0) ? ` · ${l.evidence}` : ''}</span>
      </span>
      <span className="num shrink-0 text-sm text-fg-3">{l.state === 'done' && l.grade ? l.grade : l.credits || ''}</span>
    </li>
  );
}

/** An elective group: what already fills it, how much is open, and on request every course that would do. */
function Pool({ g, lines, bundle, has, cat }: { g: PoolGroup; lines: Line[]; bundle: YearBundle; has: boolean; cat: Catalog }) {
  const [open, setOpen] = useState(false);
  const filled = lines.filter((l) => !l.slot);
  const left = lines.filter((l) => l.slot);
  const options = useMemo(() => {
    const fixed = new Set(cat.groups.flatMap((x) => (x.kind === 'all' ? x.courses.flatMap((c) => [c.code, ...(c.alts ?? []), ...(c.alt ? [c.alt] : [])]) : [])));
    return Object.entries(bundle.courses).filter(([c]) => accepts(g, c) && (g.shared || !fixed.has(c))).map(([code, c]) => ({ code, title: c.t.replace(/^[\s:]+/, ''), credits: c.cr })).sort((a, b) => a.code.localeCompare(b.code));
  }, [g, bundle, cat]);
  return (
    <>
      <ul className="pt-1">{filled.map((l) => <Row key={l.key} l={l} has={has} />)}</ul>
      {left.length ? (
        <p className="flex items-center gap-3 px-5 py-2 text-base text-fg-2 md:px-0">
          {has ? <Circle className="size-4 shrink-0 text-fg/25" strokeWidth={1.5} aria-hidden /> : null}
          <span className="min-w-0 flex-1">{plural(left.length, g.slotLabel.toLowerCase().replace(/^./, (c) => c.toUpperCase()), `${g.slotLabel}s`)}<span className="mt-0.5 block text-xs text-fg-3">{slotHint(g)}</span></span>
          <span className="num text-sm text-fg-3">{left.reduce((a, l) => a + l.credits, 0)}</span>
        </p>
      ) : null}
      {options.length ? (
        <>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-10 items-center gap-1 px-5 text-sm text-fg-3 transition-colors hover:text-fg md:px-0">
            {open ? 'Hide courses' : `Show the ${options.length} courses that count`}
            <ChevronDown className={cn('size-4 transition-transform duration-200', open && 'rotate-180')} strokeWidth={1.5} />
          </button>
          {open ? (
            <ul className="max-h-[320px] overflow-y-auto overscroll-contain px-5 pb-2 md:px-0">
              {options.map((o) => (
                <li key={o.code} className="flex items-baseline gap-3 py-1.5 text-sm">
                  <Code className="w-[76px] shrink-0">{o.code}</Code>
                  <span className="min-w-0 flex-1 truncate text-fg-2">{o.title}</span>
                  <span className="num text-fg-3">{o.credits ?? ''}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function Source({ cat }: { cat: Catalog }) {
  const doc = cat.links?.find((l) => l.kind === 'catalogue') ?? { href: cat.source };
  const href = `${asset(doc.href)}${cat.page ? `#page=${pdfPage(cat.id.slice(-7), cat.page)}` : ''}`;
  return (
    <p className="px-1 text-sm text-fg-3">
      From FCCU's {cat.catalogYear} Bachelor's Catalog.{' '}
      <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-fg-2 underline decoration-line underline-offset-4 hover:text-fg">
        {cat.page ? `Read page ${cat.page}` : 'Open it'}<ArrowUpRight className="size-3.5" strokeWidth={1.5} />
      </a>
    </p>
  );
}

/* ---------- One minor ---------- */

function MinorDetail({ m, n, bundle }: { m: Model; n: MinorFit; bundle: YearBundle }) {
  const followed = useStore((s) => s.minors.includes(n.id));
  const has = m.transcript.rows.length > 0;
  const next = n.result.missing.filter((l) => !l.slot && (m.sections[l.code]?.length || l.alts?.some((a) => m.sections[a]?.length)));
  return (
    <div className="flex flex-col gap-5 md:gap-6">
      <Card className="px-5 pb-6 pt-6 md:px-8 md:pb-7 md:pt-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <h2 className="display text-[24px] leading-tight md:text-[28px]">Minor in {n.label}</h2>
            <p className="mt-1.5 text-md text-fg-2">
              {has ? (n.left ? `${n.left} more credits. ${n.have + n.doing ? `${n.have + n.doing} already count.` : 'Nothing you have taken counts yet.'}` : 'Your courses already cover it.') : `${n.total} credits, on top of any major.`}
            </p>
          </div>
          {has && !m.bare && (followed || bundle.year === m.year) ? <Button size="lg" className="shrink-0" aria-pressed={followed} onClick={() => actions.toggleMinor(n.id)}>{followed ? 'Remove from overview' : 'Follow on overview'}</Button> : null}
        </div>
        {has && next.length ? (
          <p className="mt-5 border-t border-line pt-4 text-sm text-fg-2">Offered in {m.termEntry.label}: {next.map((l) => l.code).join(', ')}</p>
        ) : null}
      </Card>
      <Requirements cat={n.catalog} r={n.result} bundle={bundle} has={has} />
      <Source cat={n.catalog} />
    </div>
  );
}

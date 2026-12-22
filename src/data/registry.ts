import type { Catalog, Row, Term } from '@/engine';
import { codesOf, dept, sortTerms, termYear } from '@/engine';
import { composeMajor, programId, splitId, type CourseData, type MajorDef, type VariantDef, type YearBundle } from './compose';
import { GE } from './ge';
import MAJOR_INDEX from './majors-index.json';
import cs202324 from './programs/cs-2023-24.json';
import cs202425 from './programs/cs-2024-25.json';
import cs202526 from './programs/cs-2025-26.json';
import cs202627 from './programs/cs-2026-27.json';
import credits from './credits.json';

/**
 * Everything batch- or term-specific is listed here. Computer Science has a hand-checked checklist per batch in
 * ./programs; every other major is composed from ./majors (see compose.ts) and loaded a catalog year at a time.
 * Adding a batch: drop its checklist into ./programs and add it to PROGRAMS. Course titles, credits and
 * prerequisites come from that year's catalog, extracted into ./courses (scripts/extract-courses.mjs);
 * the tests check every program against it.
 * Terms: scripts/scrape.py (run on a schedule by .github/workflows/catalog.yml) writes ./terms/<id>.json, which
 * is picked up below. The newest term also refreshes ./credits.json, so credit changes reach the audit without
 * touching any checklist.
 */
export const PROGRAMS: Catalog[] = [cs202324, cs202425, cs202526, cs202627] as unknown as Catalog[];

/**
 * Current credits per course, written by scripts/convert-sections.mjs from the newest term.
 * They override the checklist for every course not on the transcript yet.
 */
export const CURRENT: { term: string; label: string; asOf: string; credits: Record<string, number> } = credits;

export interface TermEntry {
  id: string;
  key: string; // same form as transcript terms: "2027 Spring"
  label: string;
  links?: { label: string; href: string }[];
  load: () => Promise<Term>;
}

const SEASON: Record<string, [name: string, order: number]> = { SP: ['Spring', 1], SU: ['Summer', 2], FA: ['Fall', 3], WN: ['Winter', 4], WI: ['Winter', 4] };
const termFiles = import.meta.glob<{ default: unknown }>('./terms/*.json');

/** Every term in ./terms, oldest first. A file named 2027FA.json shows up as "Fall 2027". */
export const TERMS: TermEntry[] = Object.entries(termFiles)
  .map(([path, load]) => {
    const id = path.slice(path.lastIndexOf('/') + 1, -5);
    const [season, order] = SEASON[id.slice(4)] ?? [id.slice(4), 0];
    const year = id.slice(0, 4);
    return {
      id,
      key: `${year} ${season}`,
      label: `${season} ${year}`,
      order: +year * 10 + order,
      links: [{ label: 'Overload petition', href: 'docs/credit-overload-petition.html' }],
      load: () => load().then((m) => m.default as Term),
    };
  })
  .sort((a, b) => a.order - b.order)
  .map(({ order: _, ...t }) => t);

export const programById = (id: string | null | undefined) => PROGRAMS.find((p) => p.id === id);

/* ---------- Every other major, a catalog year at a time ---------- */

export interface MajorEntry { id: string; program: string; short: string; years: Record<string, { degree: string; plain?: boolean; variants?: { id: string; label: string }[] }> }
export const MAJORS: MajorEntry[] = [
  { id: 'cs', program: 'Computer Science', short: 'CS', years: Object.fromEntries(PROGRAMS.map((p) => [p.id.slice(3), { degree: 'BS Computer Science' }])) },
  ...(MAJOR_INDEX as unknown as MajorEntry[]),
].sort((a, b) => a.program.localeCompare(b.program));
export const YEARS = PROGRAMS.map((p) => p.id.slice(3)); // oldest first

const majorFiles = import.meta.glob<{ default: unknown }>('./years/*.json');
const courseFiles = import.meta.glob<{ default: unknown }>('./courses/*.json');
const bundles = new Map<string, YearBundle>();
const loading = new Map<string, Promise<YearBundle>>();

export const bundleNow = (year: string) => bundles.get(year) ?? null;
export function loadBundle(year: string): Promise<YearBundle> {
  let p = loading.get(year);
  if (!p) {
    p = Promise.all([majorFiles[`./years/${year}.json`]!(), courseFiles[`./courses/${year}.json`]!()]).then(([m, c]) => {
      const b = { year, majors: m.default as MajorDef[], courses: c.default as CourseData };
      bundles.set(year, b);
      return b;
    });
    p.catch(() => loading.delete(year));
    loading.set(year, p);
  }
  return p;
}

const composed = new WeakMap<YearBundle, Map<string, Catalog>>();
/** The checklist for an id like "chem-2026-27". CS needs no bundle; the rest are composed from it once. */
export function catalogFor(id: string | null | undefined, b: YearBundle | null): Catalog | undefined {
  const cs = programById(id);
  if (cs) return cs;
  const x = id ? splitId(id) : null;
  if (!x || !b || b.year !== x.year) return undefined;
  const cache = composed.get(b) ?? new Map<string, Catalog>();
  composed.set(b, cache);
  let cat = cache.get(id!);
  if (!cat) {
    const m = b.majors.find((y) => y.id === x.major && !y.minorOnly);
    if (!m) return undefined;
    cat = composeMajor(b, m, x.variant);
    cache.set(id!, cat);
  }
  return cat;
}

/** The major part of an id, and the same major in another year if that catalog has it. */
export const majorOf = (c: Catalog) => c.major ?? 'cs';
export function inYear(id: string, year: string): string | null {
  const x = id.startsWith('cs-') ? { major: 'cs' } as { major: string; variant?: string } : splitId(id);
  const y = x && MAJORS.find((m) => m.id === x.major)?.years[year];
  if (!x || !y) return null;
  return programId(x.major, year, y.variants?.some((v) => v.id === x.variant) ? x.variant : undefined);
}

/** The catalog year of the first term on the transcript, else the closest earlier one, else the oldest. */
export function yearFor(rows: Row[]): string {
  return detectProgram(rows).id.slice(3);
}

export interface Detected {
  catalog: Catalog;
  /** False when the transcript doesn't settle it: too few major courses yet, or two majors that share theirs. */
  sure: boolean;
}

/**
 * Works out the major from the courses taken: the one with most of its core on the transcript, then with most courses in
 * its departments. Computer Science wins ties, as the app's first audience.
 */
export function detectMajor(rows: Row[], b: YearBundle): Detected {
  const cs = PROGRAMS.find((p) => p.id === `cs-${b.year}`)!;
  const taken = new Set(rows.filter((r) => r.code && !r.rep).map((r) => r.code));
  const everyone = new Set(GE[b.year]!.fixed.flatMap(codesOf));
  // Pharmacy lists its general education among its own courses; those say nothing about a major.
  const coreOf = (c: Catalog) => c.groups.flatMap((g) => (g.kind === 'all' && g.id !== 'ge' ? g.courses.filter((x) => !codesOf(x).some((y) => everyone.has(y))) : []));
  const score = (c: Catalog) => {
    const hits = coreOf(c).filter((x) => codesOf(x).some((y) => taken.has(y))).length;
    return hits * 3 + [...taken].filter((x) => c.majorDepts.includes(dept(x)) && !c.majorExclude.includes(x)).length;
  };
  const list = [cs, ...b.majors.filter((m) => !m.minorOnly).map((m) => catalogFor(programId(m.id, b.year), b)!)]
    .map((catalog) => ({ catalog, n: score(catalog) }))
    .sort((x, y) => y.n - x.n);
  const [first, second] = [list[0]!, list[1]];
  const def = b.majors.find((m) => m.id === first.catalog.major);
  let catalog = first.catalog;
  // A specialization counts as chosen once its own courses show up clearly more than any other's.
  if (def?.variants?.length) {
    const its = (x: VariantDef) => new Set([...(x.core ?? []), ...(x.electives ?? []).flatMap((p) => p.courses ?? [])].map((c) => (typeof c === 'string' ? c : c.code)));
    const v = def.variants.map((x) => ({ id: x.id, n: [...its(x)].filter((c) => c.split('/').some((y) => taken.has(y.trim()))).length })).sort((x, y) => y.n - x.n);
    if (v[0]!.n >= 2 && v[0]!.n > (v[1]?.n ?? 0)) catalog = catalogFor(programId(def.id, b.year, v[0]!.id), b) ?? catalog;
  }
  // Majors that share a department or much of their core (Psychology and Applied Psychology, Microbiology and
  // Biotechnology) look alike for years, so a close one of those has to be asked about.
  const its = new Set(coreOf(first.catalog).flatMap(codesOf));
  const sibling = list.find((x) => x !== first && (x.catalog.majorDepts.some((d) => first.catalog.majorDepts.includes(d)) || coreOf(x.catalog).filter((y) => codesOf(y).some((z) => its.has(z))).length >= 4));
  return { catalog, sure: first.n >= 8 && first.n >= (second?.n ?? 0) * 1.25 && first.n >= (sibling?.n ?? 0) * 1.6 };
}

/** The CS checklist whose entry year matches the first term on the transcript. */
export function detectProgram(rows: Row[]): Catalog {
  const terms = sortTerms([...new Set(rows.map((r) => r.term).filter(Boolean))]);
  const first = terms[0];
  if (first) {
    const y = termYear(first);
    const match = PROGRAMS.find((p) => p.admits.includes(y));
    if (match) return match;
    // No checklist for that year: the closest earlier one, else the earliest.
    const earlier = PROGRAMS.filter((p) => Math.min(...p.admits) < y);
    if (earlier.length) return earlier[earlier.length - 1]!;
  }
  return PROGRAMS[0]!;
}

/** The term to plan by default: the one right after the transcript, else the latest available. */
export function defaultTerm(nextTerm: string): TermEntry {
  return TERMS.find((t) => t.key === nextTerm) ?? TERMS[TERMS.length - 1]!;
}

export const asset = (href: string) => `${import.meta.env.BASE_URL}${href}`;

// Where the PDF drifts from its printed page numbers: from page N on, the PDF is this many pages ahead.
// The 2023/24 catalog has an unnumbered divider before each department; the others only have a cover.
const DRIFT: Record<string, [from: number, ahead: number][]> = {
  '2023-24': [[1, 1], [39, 2], [52, 3], [58, 4], [67, 5], [76, 6], [82, 7], [98, 8], [107, 9], [110, 10], [118, 11], [121, 12], [126, 13], [133, 14], [140, 15], [149, 16], [153, 17], [160, 18], [166, 19], [172, 20], [183, 21], [196, 22], [208, 23], [215, 24], [218, 25]],
};
/** The PDF page that shows a printed page. */
export const pdfPage = (year: string, printed: number) =>
  printed + ((DRIFT[year] ?? []).filter(([from]) => printed >= from).pop()?.[1] ?? 1);

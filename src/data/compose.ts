import type { Also, CatCourse, Catalog, Group, PoolGroup } from '@/engine/types';
import { codesOf } from '@/engine/audit';
import { GE, geGroup } from './ge';

/** The shape of ./majors/*.json, explained in ./majors/README.md. */
export type CourseRef = string | { code: string; credits?: number; title?: string };
export interface PoolDef { id: string; label: string; slot: string; credits?: number; need?: number; each?: number; depts?: string[]; courses?: CourseRef[]; minLevel?: number }
export interface AlsoDef { label: string; need?: number; credits?: number; depts?: string[]; courses?: CourseRef[]; minLevel?: number }
interface Requirements { core?: CourseRef[]; electives?: PoolDef[]; also?: AlsoDef[] }
export interface VariantDef extends Requirements { id: string; label: string; notes?: string[] }
export interface MinorDef extends Requirements { id: string; label: string; page: number; minGpa?: number; notes?: string[]; known?: string[] }
export interface YearDef extends Requirements {
  degree: string; page: number; total: number; minMajor: number;
  variants?: VariantDef[]; plain?: boolean; ownGe?: boolean;
  ge?: { drop?: string[]; add?: CourseRef[]; allow?: Record<string, string[]> };
  policy?: { minRegularSemesters?: number; tenureYears?: number; regularLoad?: number; maxLoad?: number };
  notes?: string[]; known?: string[]; minors?: MinorDef[];
}
/** One major as one year's catalog has it. */
export interface MajorDef extends YearDef { id: string; program: string; short: string; depts: string[]; minorOnly?: boolean }
export type CourseData = Record<string, { t: string; cr?: number; pre?: string[][]; lab?: boolean }>;
export interface YearBundle { year: string; majors: MajorDef[]; courses: CourseData }

/** Batch numbers run one a year: Batch 30 entered in Fall 2026. */
export const entryYear = (year: string) => parseInt(year, 10);
export const batchOf = (year: string) => entryYear(year) - 1996;
export const catalogYear = (year: string) => year.replace('-', '/');

/** "chem-2026-27", "busn.finance-2026-27". */
export const programId = (major: string, year: string, variant?: string) => `${major}${variant ? `.${variant}` : ''}-${year}`;
export function splitId(id: string): { major: string; variant?: string; year: string } | null {
  const m = /^([a-z0-9]+)(?:\.([a-z0-9-]+?))?-(\d{4}-\d{2})$/.exec(id);
  return m ? { major: m[1]!, ...(m[2] ? { variant: m[2] } : {}), year: m[3]! } : null;
}

const codes = (r: CourseRef) => (typeof r === 'string' ? r : r.code).split('/').map((c) => c.trim());
const tidy = (t: string) => t.replace(/^[\s:.-]+/, '').trim(); // some catalog headings keep a stray colon

function course(ref: CourseRef, data: CourseData, self: Set<string>): CatCourse {
  const all = codes(ref);
  const found = all.map((c) => data[c]).filter((x) => x !== undefined);
  const info = found.find((x) => x.cr !== undefined) ?? found[0];
  const pre = (found.find((x) => x.pre?.length)?.pre ?? [])
    .map((any) => any.filter((c) => !all.includes(c)))
    .filter((any) => any.length)
    // A course can't wait for one that isn't described anywhere: a code from an older catalog.
    .map((any) => any.filter((c) => data[c] || self.has(c)))
    .filter((any) => any.length);
  return {
    code: all[0]!, title: (typeof ref === 'object' ? ref.title : undefined) ?? tidy(info?.t ?? all[0]!),
    credits: (typeof ref === 'object' ? ref.credits : undefined) ?? info?.cr ?? 3,
    ...(pre.length ? { prereq: [...new Set(pre.map((any) => any.join('/')))] } : {}),
    ...(all.length > 1 ? { alts: all.slice(1) } : {}),
  };
}

const pool = (p: PoolDef, prefix = ''): PoolGroup => ({
  id: prefix + p.id, label: p.label, kind: 'pool', slotLabel: p.slot,
  need: p.need ?? Math.max(1, Math.floor((p.credits ?? 0) / 3)), credits: p.each ?? 3,
  ...(p.credits !== undefined ? { creditsNeed: p.credits } : {}),
  depts: p.depts ?? [...new Set((p.courses ?? []).flatMap(codes).map((c) => c.split(' ')[0]!))],
  ...(p.courses?.length ? { courses: p.courses.flatMap(codes) } : {}),
  ...(p.minLevel ? { minLevel: p.minLevel } : {}),
});
const also = (a: AlsoDef): Also => ({ ...a, courses: a.courses?.length ? a.courses.flatMap(codes) : undefined });

/** Drops loops ("A needs B, B needs A"), which a catalog misprint can create and nothing could ever satisfy. */
function untangle(list: CatCourse[]) {
  const by = new Map(list.map((c) => [c.code, c]));
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (by.get(from)?.prereq ?? []).some((p) => !p.includes('/') && reaches(p, to, seen));
  };
  for (const c of list) if (c.prereq) {
    c.prereq = c.prereq.filter((p) => !p.split('/').every((x) => reaches(x, c.code)));
    if (!c.prereq.length) delete c.prereq;
  }
  return list;
}

// Credit overload petition (Fall 2026): up to 20 credits in a regular term, or 21 with a lab course.
const POLICY = { regularLoad: 17, maxLoad: 21, maxLoadNeedsLab: true, minRegularSemesters: 8, tenureYears: 6 };

/** A major's checklist for one catalog year, in the shape the audit reads. */
export function composeMajor(b: YearBundle, m: MajorDef, variantId?: string): Catalog {
  const ge = GE[b.year]!;
  const variant = m.variants?.find((v) => v.id === variantId);
  const self = new Set([...(m.core ?? []), ...(variant?.core ?? [])].flatMap(codes));
  const core = untangle([...(m.core ?? []), ...(variant?.core ?? [])].map((c) => course(c, b.courses, self)));
  const claimed = new Set(core.flatMap((c) => [c.code, ...(c.alts ?? [])]));

  const electives = (variant?.electives ?? m.electives ?? []).map((p) => pool(p));
  // Every student ends up in a specialization, but this one hasn't picked: any specialization's courses count.
  if (!variant && m.variants?.length && !m.plain) {
    const sizes = m.variants.map((v) => (v.core ?? []).reduce((a, c) => a + course(c, b.courses, self).credits, 0));
    const options = [...new Set(m.variants.flatMap((v) => (v.core ?? []).flatMap(codes)))];
    if (options.length && Math.min(...sizes) > 0) electives.unshift(pool({ id: 'spec', label: 'Specialization', slot: 'Specialization course', credits: Math.min(...sizes), courses: options }));
    if (!m.electives?.length) {
      const lists = m.variants.map((v) => v.electives ?? []);
      const size = (ps: PoolDef[]) => ps.reduce((a, p) => a + (p.credits ?? (p.need ?? 0) * (p.each ?? 3)), 0);
      // Specializations that differ by what may be chosen: anything from any of the lists, up to the smallest total.
      if (lists.every((ps) => ps.length && ps.every((p) => p.courses?.length))) {
        electives.push(pool({ id: 'elec', label: `${m.program} electives`, slot: `${m.short} elective`, credits: Math.min(...lists.map(size)), courses: [...new Set(lists.flatMap((ps) => ps.flatMap((p) => p.courses!.flatMap(codes))))] }));
      } else electives.push(...lists[0]!.map((p) => pool(p)));
    }
  }

  // From 2026/27 general education has to come from outside the major.
  const outside = !ge.pools.some((p) => p.shared);
  const gone = new Set(m.ge?.drop ?? []);
  const added = (m.ge?.add ?? []).map((c) => course(c, b.courses, self));
  const fixed = m.ownGe ? [] : [...ge.fixed.filter((c) => !gone.has(c.code)), ...added]
    .filter((c) => !claimed.has(c.code) && !(c.alt && claimed.has(c.alt)));
  const gePools = m.ownGe ? [] : ge.pools.filter((p) => !gone.has(p.id))
    .map((p) => (outside ? { ...p, depts: p.depts.filter((d) => !m.depts.includes(d)) } : p))
    .map((p) => (m.ge?.allow?.[p.id] ? { ...p, plus: [...(p.plus ?? []), ...m.ge.allow[p.id]!] } : p))
    .filter((p) => p.depts.length);

  const groups: Group[] = [
    { id: 'core', label: variant ? `Core and ${variant.label}` : 'Core', kind: 'all', courses: core },
    ...electives,
    ...(fixed.length ? [geGroup(fixed)] : []),
    ...gePools,
  ];
  const year = entryYear(b.year);
  const major = new Set(electives.flatMap((p) => p.courses ?? []));
  return {
    id: programId(m.id, b.year, variant?.id),
    major: m.id,
    ...(variant ? { variant: { id: variant.id, label: variant.label } } : {}),
    institution: 'FCCU', program: m.program, short: m.short, degree: m.degree,
    batch: batchOf(b.year), admits: [year], catalogYear: catalogYear(b.year),
    label: `${m.short} · Batch ${batchOf(b.year)}`,
    verified: '2026-12-22', source: `docs/catalogue-${b.year}.pdf`,
    links: [{ kind: 'catalogue', label: 'Course catalogue', note: catalogYear(b.year), href: `docs/catalogue-${b.year}.pdf` }],
    page: m.page,
    totalCredits: m.total, premedExtra: 0, minCgpa: 2, minMajorCgpa: m.minMajor,
    upper: { level: 300, min: 12 },
    policy: { ...POLICY, ...m.policy, exemptionReplacement: gePools.some((p) => p.id === 'hum') ? 'hum' : '' },
    majorDepts: m.depts,
    majorInclude: [...new Set([...claimed, ...major])].filter((c) => !m.depts.includes(c.split(' ')[0]!)),
    majorExclude: fixed.flatMap(codesOf).filter((c) => m.depts.includes(c.split(' ')[0]!)),
    poolExclude: [], labCodes: [],
    exemptible: ['UNIV 100', 'URDU 101'].filter((c) => fixed.some((x) => x.code === c)),
    groups, deficiency: [],
    also: [...(m.also ?? []), ...(variant?.also ?? [])].map(also),
    remarks: [...(m.notes ?? []), ...(variant?.notes ?? []), ...(m.known ?? [])],
  };
}

/** A minor as a small checklist of its own. Its courses may also count for the major and for general education. */
export function composeMinor(b: YearBundle, m: MajorDef, n: MinorDef): Catalog {
  const self = new Set((n.core ?? []).flatMap(codes));
  const core = untangle((n.core ?? []).map((c) => course(c, b.courses, self)));
  const electives = (n.electives ?? []).map((p) => pool(p));
  const groups: Group[] = [...(core.length ? [{ id: 'core', label: 'Core', kind: 'all' as const, courses: core }] : []), ...electives];
  const total = core.reduce((a, c) => a + c.credits, 0) + electives.reduce((a, p) => a + (p.creditsNeed ?? p.need * p.credits), 0);
  return {
    id: `${n.id}-${b.year}`, major: m.id, institution: 'FCCU', program: n.label, short: n.label, degree: `Minor in ${n.label}`,
    batch: batchOf(b.year), admits: [entryYear(b.year)], catalogYear: catalogYear(b.year), label: n.label,
    verified: '2026-12-22', source: `docs/catalogue-${b.year}.pdf`, page: n.page,
    totalCredits: total, premedExtra: 0, minCgpa: 0, minMajorCgpa: n.minGpa ?? 2, upper: { level: 300, min: 0 },
    policy: { ...POLICY, exemptionReplacement: '' },
    majorDepts: [], majorInclude: groups.flatMap((g) => (g.kind === 'all' ? g.courses.flatMap((c) => [c.code, ...(c.alts ?? [])]) : g.courses ?? [])),
    majorExclude: [], poolExclude: [], labCodes: [], exemptible: [], groups, deficiency: [],
    also: (n.also ?? []).map(also), remarks: [...(n.notes ?? []), ...(n.known ?? [])],
  };
}

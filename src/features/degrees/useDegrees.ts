import { useMemo } from 'react';
import { audit, buildPath, DEFAULT_ASSUMPTIONS, type Assumptions, type Catalog, type Result, type Row } from '@/engine';
import { composeMinor, programId, type MajorDef, type MinorDef, type YearBundle } from '@/data/compose';
import { catalogFor, CURRENT, majorOf, PROGRAMS } from '@/data/registry';
import { courseInfo } from '@/features/path/usePath';
import { memoLast } from '@/lib/utils';
import { useStore } from '@/state/store';

const optsFor = memoLast((b: YearBundle | null) => ({ termCredits: CURRENT.credits, courseCredits: Object.fromEntries(Object.entries(b?.courses ?? {}).flatMap(([c, x]) => (x.cr !== undefined ? [[c, x.cr]] : []))) }));

/** Nothing left, not even an internship that carries no credit. */
export const complete = (r: Result) => r.need === 0 && !r.missing.length;

export interface Fit { id: string; catalog: Catalog; result: Result; semesters: number; mine: boolean }

/** Semesters still to go, from the same path the Path screen draws. */
const semestersLeft = (r: Result, c: Catalog, b: YearBundle | null, load?: number | null) =>
  (complete(r) ? 0 : buildPath(r, c, { load, course: courseInfo(b), start: `${c.admits[0]} Fall` }).terms.length);


/** One transcript against one checklist. The student's own assumptions only apply to their own major. */
export function fitOf(rows: Row[], catalog: Catalog, b: YearBundle | null, mine: string | null, own?: { assumptions: Assumptions; load: number | null }): Fit {
  const result = audit({ rows }, catalog, own?.assumptions ?? DEFAULT_ASSUMPTIONS, optsFor(b));
  return { id: majorOf(catalog), catalog, result, semesters: semestersLeft(result, catalog, b, own?.load), mine: majorOf(catalog) === mine };
}

/** Every major of the year, fewest credits left first; the student's own on top. Without a transcript, by name. */
export function useFits(rows: Row[], b: YearBundle | null, own: Catalog | null): Fit[] {
  const assumptions = useStore((s) => s.assumptions);
  const load = useStore((s) => s.path.load);
  return useMemo(() => {
    if (!b) return [];
    const mine = own ? majorOf(own) : null;
    const cs = PROGRAMS.find((p) => p.id === `cs-${b.year}`);
    const all = [...(cs ? [cs] : []), ...b.majors.filter((m) => !m.minorOnly).map((m) => catalogFor(programId(m.id, b.year), b)!)]
      .map((c) => (own && majorOf(c) === mine && own.catalogYear === c.catalogYear ? own : c));
    const fits = all.map((c) => fitOf(rows, c, b, mine, c === own ? { assumptions, load } : undefined));
    return fits.sort((x, y) => Number(y.mine) - Number(x.mine) || (rows.length ? x.result.need - y.result.need : 0) || x.catalog.program.localeCompare(y.catalog.program));
  }, [rows, b, own, assumptions, load]);
}

export interface MinorFit { id: string; label: string; major: MajorDef; def: MinorDef; catalog: Catalog; result: Result; have: number; doing: number; total: number; left: number }

export function minorFit(rows: Row[], b: YearBundle, m: MajorDef, n: MinorDef): MinorFit {
  const catalog = composeMinor(b, m, n);
  const result = audit({ rows }, catalog, DEFAULT_ASSUMPTIONS, optsFor(b));
  const sum = (s: string) => result.lines.filter((l) => l.state === s).reduce((a, l) => a + l.credits, 0);
  const have = sum('done'), doing = sum('ip'), left = result.reqCredits;
  return { id: n.id, label: n.label, major: m, def: n, catalog, result, have, doing, total: have + doing + left, left };
}

/** Every minor of the year, closest to done first. A minor in the student's own department is no use to them. */
export function useMinors(rows: Row[], b: YearBundle | null, own: Catalog | null): MinorFit[] {
  return useMemo(() => (b ? b.majors.flatMap((m) => (own && majorOf(own) === m.id ? [] : (m.minors ?? []).map((n) => minorFit(rows, b, m, n))))
    .sort((x, y) => (rows.length ? x.left - y.left || y.have - x.have : 0) || x.label.localeCompare(y.label)) : []), [rows, b, own]);
}

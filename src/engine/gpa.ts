import { sortTerms } from './terms';
import type { Catalog, Result, Row, Stats } from './types';

export const GP: Record<string, number> = {
  A: 4, 'A-': 3.7, 'B+': 3.3, B: 3, 'B-': 2.7, 'C+': 2.3, C: 2, 'C-': 1.7, 'D+': 1.3, D: 1, F: 0,
};
export const GRADES = Object.keys(GP);
/** FCCU only allows retaking a course graded C- or lower. */
export const canRetake = (grade: string) => grade in GP && GP[grade]! <= GP['C-']!;
/** Grades that carry no earned credit. */
export const NO_CREDIT = new Set(['F', 'W', 'NP', 'I']);
const dept = (code: string) => code.split(' ')[0]!;

export function isMajor(code: string, cat: Catalog): boolean {
  if (cat.majorExclude.includes(code)) return false;
  return cat.majorDepts.includes(dept(code)) || !!cat.majorInclude?.includes(code);
}

export function stats(rows: Row[], cat: Catalog): Stats {
  const live = rows.filter((r) => !r.rep && !r.ip);
  const att = live.reduce((a, r) => a + r.att, 0);
  const qp = live.reduce((a, r) => a + r.pts, 0);
  const mj = live.filter((r) => isMajor(r.code, cat));
  const matt = mj.reduce((a, r) => a + r.att, 0);
  const mqp = mj.reduce((a, r) => a + r.pts, 0);
  return { att, qp, cgpa: att ? qp / att : 0, matt, mqp, mgpa: matt ? mqp / matt : 0 };
}

export interface TermPoint { term: string; gpa: number; cgpa: number; credits: number; att: number }

/**
 * Term GPA and the CGPA as it stood after each term. A replaced attempt counts until the
 * attempt that replaces it is graded, the way the transcript itself would have read at the time.
 */
export function termSeries(rows: Row[]): TermPoint[] {
  const graded = rows.filter((r) => !r.ip && r.code && r.grade in GP);
  const out: TermPoint[] = [];
  const live: Row[] = [];
  for (const term of sortTerms([...new Set(graded.map((r) => r.term))])) {
    const these = graded.filter((r) => r.term === term);
    for (const r of these) {
      const old = live.findIndex((o) => o.code === r.code && o.rep);
      if (old >= 0) live.splice(old, 1);
      live.push(r);
    }
    const tAtt = these.reduce((a, r) => a + r.att, 0);
    const tPts = these.reduce((a, r) => a + r.pts, 0);
    const cAtt = live.reduce((a, r) => a + r.att, 0);
    const cPts = live.reduce((a, r) => a + r.pts, 0);
    if (!tAtt) continue;
    out.push({ term, gpa: tPts / tAtt, cgpa: cAtt ? cPts / cAtt : 0, credits: these.reduce((a, r) => a + r.ern, 0), att: tAtt });
  }
  return out;
}

/**
 * Grades an in-progress retake will replace. Until the new grade is in they still count, so a target has to
 * take them out and grade the course again.
 */
export function replacedByIp(rows: Row[]): { att: number; pts: number; codes: string[] } {
  const ip = new Set(rows.filter((r) => r.ip && !r.rep && r.code).map((r) => r.code));
  const old = rows.filter((r) => !r.ip && !r.rep && ip.has(r.code) && r.grade in GP && r.att > 0);
  return { att: old.reduce((a, r) => a + r.att, 0), pts: old.reduce((a, r) => a + r.pts, 0), codes: old.map((r) => r.code) };
}

/** `ipTerm` is set when a retake of this attempt is already registered (the term it is in): picking a grade then says how it will go, and adds no load. */
export interface RetakeOption { code: string; title: string; grade: string; att: number; pts: number; major: boolean; term: string; ipTerm?: string }

/** Attempts graded C- or lower, which FCCU allows retaking as often as needed. A course already being retaken stays, marked with `ipTerm`. */
export function retakeOptions(rows: Row[], cat: Catalog): RetakeOption[] {
  const retaking = new Map(rows.filter((r) => r.ip).map((r) => [r.code, r.term] as const));
  return rows
    .filter((r) => !r.rep && !r.ip && canRetake(r.grade) && r.att > 0)
    .map((r) => ({ code: r.code, title: r.title, grade: r.grade, att: r.att, pts: r.pts, major: isMajor(r.code, cat), term: r.term, ...(retaking.has(r.code) ? { ipTerm: retaking.get(r.code)! } : {}) }))
    .sort((a, b) => GP[a.grade]! - GP[b.grade]! || b.att - a.att);
}

export interface RetakeEffect { cgpa: number; mgpa: number; loadCredits: number; qp: number; mqp: number }

/** Applies chosen retake grades. Load rises by the retaken credits (not for a retake already registered); the old attempt is replaced. */
export function applyRetakes(s: Stats, opts: RetakeOption[], picks: Record<string, string | undefined>): RetakeEffect {
  let qp = s.qp, mqp = s.mqp, load = 0;
  for (const o of opts) {
    const g = picks[o.code];
    if (!g || !(g in GP)) continue;
    const d = GP[g]! * o.att - o.pts;
    qp += d;
    if (o.major) mqp += d;
    if (!o.ipTerm) load += o.att; // a registered retake is already in the load
  }
  return { qp, mqp, cgpa: s.att ? qp / s.att : 0, mgpa: s.matt ? mqp / s.matt : 0, loadCredits: load };
}

export function letterFor(avg: number): string {
  for (const g of ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D'] as const) if (avg >= GP[g]! - 1e-9) return g;
  return 'F';
}

/** The lowest straight grade that on its own averages at least `avg`, so "B+ or better" really does get you there. */
/** "B+ or better", or for an average between A- and A, which no single grade gives. */
export function gradeHint(avg: number): string {
  if (avg >= 4 - 1e-9) return "Straight A's";
  if (avg > GP['A-']! + 1e-9) return 'Between A- and A';
  return `${letterToReach(avg)} or better`;
}

export function letterToReach(avg: number): string {
  for (const g of ['F', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A'] as const) if (GP[g]! >= avg - 1e-9) return g;
  return 'A';
}

export interface Solve {
  target: number; credits: number; required: number; reachable: boolean; maxPossible: number; minPossible: number; letter: string; already: boolean;
}

/**
 * The average grade point needed on `credits` still to be graded to finish on `target`.
 * `qp` and `att` are the current quality points and attempted credits.
 */
export function solveTarget(qp: number, att: number, credits: number, target: number): Solve {
  const total = att + credits;
  const maxPossible = total ? (qp + 4 * credits) / total : 0;
  const minPossible = total ? qp / total : 0;
  if (credits <= 0) {
    const cur = att ? qp / att : 0;
    return { target, credits, required: cur, reachable: cur >= target, maxPossible: cur, minPossible: cur, letter: letterFor(cur), already: cur >= target - 1e-9 };
  }
  const required = (target * total - qp) / credits;
  return {
    target, credits, required: Math.max(0, required), reachable: required <= 4 + 1e-9, maxPossible, minPossible,
    letter: letterToReach(Math.max(0, required)), already: required <= 0,
  };
}

/** A course being taken now or already registered for, with its credits and term. `old` is the grade it replaces when it's a retake. */
export interface TermCourse { code: string; title: string; credits: number; major: boolean; term: string; old?: { grade: string; att: number; pts: number } }

/**
 * The courses in progress, from the audit's own lists (so credits match the checklist), each with the graded
 * attempt it replaces when it's a retake.
 */
export function termCourses(rows: Row[], r: Pick<Result, 'lines' | 'extra' | 'retakes'>, cat: Catalog): TermCourse[] {
  const out = new Map<string, TermCourse>();
  const add = (code: string, title: string, credits: number) => {
    if (!code || out.has(code)) return;
    const old = rows.find((x) => x.code === code && !x.ip && !x.rep && x.grade in GP && x.att > 0);
    const term = rows.find((x) => x.code === code && x.ip)?.term ?? '';
    out.set(code, { code, title, credits, major: isMajor(code, cat), term, ...(old ? { old: { grade: old.grade, att: old.att, pts: old.pts } } : {}) });
  };
  for (const l of r.lines) if (l.state === 'ip') add(l.code, l.title, l.credits);
  for (const e of r.extra) if (e.state === 'ip') add(e.code, e.title, e.credits);
  for (const x of r.retakes) add(x.code, x.title, x.credits);
  return [...out.values()].sort((a, b) => a.code.localeCompare(b.code));
}

/** A course whose grade is already posted in a term that still has courses in progress. Its grade can't be picked. */
export interface PostedCourse { code: string; title: string; credits: number; major: boolean; term: string; grade: string; pts: number; retake: boolean }

/** The posted grades of `term`. With the courses in progress they make up the whole term. W, I, P and NP are listed but don't count. */
export function postedCourses(rows: Row[], term: string, cat: Catalog): PostedCourse[] {
  return rows
    .filter((r) => r.term === term && r.code && !r.ip)
    .map((r) => ({
      code: r.code, title: r.title, credits: r.att || r.ern, major: isMajor(r.code, cat), term, grade: r.grade, pts: r.pts,
      retake: rows.some((o) => o.code === r.code && o.rep && o.term !== term),
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Whether a posted grade is part of the term GPA. */
export const inTermGpa = (c: Pick<PostedCourse, 'grade' | 'credits'>) => c.grade in GP && c.credits > 0;

/** `picked` counts the picks alone. `credits` and `termGpa` cover the picks and the term's posted grades. */
export interface TermProjection { picked: number; credits: number; termGpa: number; cgpa: number; mgpa: number; att: number; qp: number; matt: number; mqp: number }

/**
 * The CGPA if the picked grades come true. A course without a pick leaves things as they are (a retake keeps its old grade).
 * `posted` are the term's grades already in: they count in the term GPA only, because `s` holds them already.
 */
export function projectTerm(s: Stats, courses: TermCourse[], picks: Record<string, string | undefined>, posted: PostedCourse[] = []): TermProjection {
  let qp = s.qp, att = s.att, mqp = s.mqp, matt = s.matt, tqp = 0, tcr = 0, picked = 0;
  for (const c of posted) if (inTermGpa(c)) { tqp += c.pts; tcr += c.credits; }
  for (const c of courses) {
    const g = picks[c.code];
    if (!g || !(g in GP) || c.credits <= 0) continue;
    picked++;
    const dq = GP[g]! * c.credits - (c.old?.pts ?? 0);
    const da = c.credits - (c.old?.att ?? 0);
    qp += dq; att += da;
    if (c.major) { mqp += dq; matt += da; }
    tqp += GP[g]! * c.credits; tcr += c.credits;
  }
  return { picked, credits: tcr, termGpa: tcr ? tqp / tcr : 0, cgpa: att ? qp / att : 0, mgpa: matt ? mqp / matt : 0, att, qp, matt, mqp };
}

export interface TermStep extends TermProjection { term: string; courses: TermCourse[]; posted: PostedCourse[] }

/**
 * The courses grouped by term, oldest first, each with its own term GPA and the CGPA after it. A transcript can hold
 * two terms in progress (the current one and the next, once registered), and each term's CGPA counts the picks before it.
 * `posted` gives the grades already in for a term, as grades come in one course at a time.
 */
export function projectTerms(s: Stats, courses: TermCourse[], picks: Record<string, string | undefined>, posted: (term: string) => PostedCourse[] = () => []): TermStep[] {
  const terms = sortTerms([...new Set(courses.map((c) => c.term))]);
  const out: TermStep[] = [];
  let base = s;
  for (const term of terms) {
    const these = courses.filter((c) => c.term === term);
    const graded = posted(term);
    const p = projectTerm(base, these, picks, graded);
    out.push({ ...p, term, courses: these, posted: graded });
    base = { att: p.att, qp: p.qp, cgpa: p.cgpa, matt: p.matt, mqp: p.mqp, mgpa: p.mgpa };
  }
  return out;
}

/**
 * The CGPA line: terms as graded, then the terms with picks. A term graded in part is in `series` with the posted grades
 * alone, so its own picks take its place there. `partial` is that term: its term GPA isn't final yet.
 */
export function projectSeries(series: TermPoint[], steps: TermStep[]): { real: TermPoint[]; ghosts: TermPoint[]; partial?: string } {
  const last = series[series.length - 1]?.term;
  const open = steps.find((x) => x.term === last && x.courses.some((c) => c.credits > 0));
  const real = open?.picked ? series.slice(0, -1) : series;
  const ghosts = steps
    .filter((x) => x.picked && !real.some((p) => p.term === x.term))
    .map((x) => ({ term: x.term, gpa: x.termGpa, cgpa: x.cgpa, credits: x.credits, att: x.credits }));
  return { real, ghosts, ...(open ? { partial: open.term } : {}) };
}

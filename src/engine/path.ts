import { level } from './audit';
import { isRegular, nextRegular, termOrder } from './terms';
import type { Catalog, Line, Result } from './types';

/** One thing still to take, placed in a term. */
export interface PathItem {
  key: string;
  code: string; // course code, or what the slot is called
  title: string;
  credits: number;
  group: string;
  /** Not one course yet: an elective to choose. */
  slot: boolean;
  /** Not on the checklist, but a course on it needs it. Taken out of the free electives. */
  support: boolean;
  /** Every code that counts as this course. */
  codes: string[];
  /** Prerequisites not finished yet, each met by any one of its codes. */
  needs: string[][];
}
export interface PathTerm { term: string; items: PathItem[]; credits: number }
export interface PathIssue { key: string; term: string; text: string }
export interface Path {
  terms: PathTerm[];
  /** Credits a term aims for. */
  load: number;
  /** Things in the way of the plan as it stands, from courses moved by hand. */
  issues: PathIssue[];
}
export interface PathOptions {
  /** Most credits in a term. Absent: spread evenly over the semesters the degree still needs. */
  load?: number | null;
  /** Items moved by hand: key -> term. */
  pins?: Record<string, string>;
  /** Term to start from when the transcript has none. */
  start?: string;
  /** Title, credits and prerequisites of courses outside the checklist. */
  course?: (code: string) => { title: string; credits: number; pre: string[][] } | undefined;
  /** Whether a course has sections in `openTerm`. Nothing is placed in that term that isn't offered. */
  offered?: (code: string) => boolean;
  openTerm?: string;
}

const CAPSTONE = 490; // capstones and internships close the degree
const MAX_TERMS = 16;

/** The semester of the degree (1 to 8) a course of this level is meant for. */
const meantFor = (i: PathItem) => {
  if (i.slot || i.support) return i.group === 'free' ? 5 : 3;
  const l = level(i.code);
  return l >= CAPSTONE ? 7 : l >= 400 ? 6 : l >= 300 ? 5 : l >= 200 ? 3 : 1;
};

/** What is still to take, as items: named courses, electives to choose, and free electives in courses of three credits. */
export function pathItems(r: Result, o: PathOptions = {}): PathItem[] {
  const inProgress = new Set(r.lines.filter((l) => l.state === 'done' || l.state === 'ip' || l.state === 'exempt').flatMap((l) => [l.code, ...(l.alts ?? [])]));
  for (const e of r.extra) inProgress.add(e.code);
  const unmet = (l: Line) => l.prereq.filter((p) => p.state === 'missing' && !p.any.some((c) => inProgress.has(c))).map((p) => p.any);
  const out: PathItem[] = r.missing.map((l) => ({
    key: l.key, code: l.code, title: l.title, credits: l.credits, group: l.group, slot: l.slot, support: false,
    codes: l.slot ? [] : [l.code, ...(l.alts ?? [])], needs: l.slot ? [] : unmet(l),
  }));

  // A prerequisite that isn't on the checklist still has to be taken: it uses up free elective credits.
  let free = r.free;
  const known = new Set(out.flatMap((i) => i.codes));
  const queue = [...out];
  while (queue.length) {
    const i = queue.shift()!;
    for (const any of i.needs) {
      if (any.some((c) => known.has(c))) continue;
      const code = any.find((c) => o.course?.(c));
      const info = code ? o.course!(code) : undefined;
      if (!code || !info || free < info.credits) continue;
      const item: PathItem = {
        key: `support:${code}`, code, title: info.title, credits: info.credits, group: 'free', slot: false, support: true, codes: [code],
        needs: info.pre.filter((p) => !p.some((c) => inProgress.has(c))),
      };
      free -= info.credits;
      known.add(code);
      out.push(item);
      queue.push(item);
    }
  }
  // Prerequisites nobody can place (from an older catalog, or met by A levels) don't hold the plan up.
  for (const i of out) i.needs = i.needs.filter((any) => any.some((c) => known.has(c)));

  const n = free > 0 ? Math.max(1, Math.floor(free / 3)) : 0;
  for (let k = 0; k < n; k++) {
    out.push({ key: `free:${k}`, code: 'Free elective', title: '', credits: k < n - 1 ? 3 : free - 3 * (n - 1), group: 'free', slot: true, support: false, codes: [], needs: [] });
  }
  return out;
}

/** How many courses in a row still hang off each item: the longest chains have to start first. */
function chains(items: PathItem[]): Map<string, number> {
  const memo = new Map<string, number>();
  const walk = (i: PathItem, seen: Set<string>): number => {
    const hit = memo.get(i.key);
    if (hit !== undefined) return hit;
    if (seen.has(i.key)) return 0;
    seen.add(i.key);
    const after = items.filter((x) => x.needs.some((any) => any.some((c) => i.codes.includes(c))));
    const d = after.length ? 1 + Math.max(...after.map((x) => walk(x, seen))) : 0;
    seen.delete(i.key);
    memo.set(i.key, d);
    return d;
  };
  for (const i of items) walk(i, new Set());
  return memo;
}

/**
 * A term-by-term path to graduation: prerequisites first, long chains early, capstones late, loads even, and never fewer
 * regular semesters than the degree asks for. Courses moved by hand stay where they were put, and what that breaks is
 * reported, not undone. A suggestion: only the open term's sections are known.
 */
export function buildPath(r: Result, cat: Catalog, o: PathOptions = {}): Path {
  const items = pathItems(r, o);
  // After the transcript's last term, but never in one that is already over: someone who sat a term out starts in the open one.
  const open = o.openTerm && !isRegular(o.openTerm) ? nextRegular(o.openTerm) : o.openTerm ?? '';
  const start = !r.nextTerm ? o.start || '' : open && termOrder(open) > termOrder(r.nextTerm) ? open : r.nextTerm;
  if (!items.length || !start) return { terms: [], load: 0, issues: [] };
  const total = items.reduce((a, i) => a + i.credits, 0);
  const tail = chains(items);
  const depth = 1 + Math.max(0, ...tail.values());
  const floor = Math.max(1, cat.policy.minRegularSemesters - r.semesters);
  const most = Math.min(o.load ?? cat.policy.regularLoad, cat.policy.maxLoad);
  const count = Math.max(Math.ceil(total / most), depth, floor);
  const even = Math.ceil(total / count);

  const names: string[] = [start];
  while (names.length < MAX_TERMS) names.push(nextRegular(names[names.length - 1]!));
  const pins = o.pins ?? {};
  const placed = new Map<string, number>();
  for (const i of items) { const at = names.indexOf(pins[i.key] ?? ''); if (at >= 0) placed.set(i.key, at); }
  const terms: PathItem[][] = names.map((_, t) => items.filter((i) => placed.get(i.key) === t));
  const sum = (t: number) => terms[t]!.reduce((a, i) => a + i.credits, 0);
  const provider = (any: string[]) => items.filter((i) => i.codes.some((c) => any.includes(c)));
  const ready = (i: PathItem, t: number) => i.needs.every((any) => provider(any).some((p) => (placed.get(p.key) ?? Infinity) < t));
  const canOffer = (i: PathItem, t: number) => names[t] !== o.openTerm || i.slot || !o.offered || i.codes.some((c) => o.offered!(c));

  for (let t = 0; t < names.length && placed.size < items.length; t++) {
    const semester = r.semesters + t + 1;
    const last = t >= count - 1;
    // Even loads, with room for one course more when a chain can't wait.
    const aim = Math.min(most, last ? most : even + 1);
    const wait = (i: PathItem) => tail.get(i.key)! >= count - t - 1; // has to start now to finish on time
    const pick = items
      .filter((i) => !placed.has(i.key))
      .sort((a, b) => Number(wait(b)) - Number(wait(a)) || meantFor(a) - meantFor(b) || tail.get(b.key)! - tail.get(a.key)! || level(a.code) - level(b.code) || a.key.localeCompare(b.key, 'en', { numeric: true }));
    for (const i of pick) {
      if (!ready(i, t) || !canOffer(i, t)) continue;
      const load = sum(t);
      if (load + i.credits > (wait(i) || !load ? most : aim)) continue;
      // The degree asks for a number of semesters, so something is kept for each of them.
      if (load && !wait(i) && items.length - placed.size <= floor - 1 - t) continue;
      // Leave final-year courses for the final year while there is anything else to take and time to spare.
      if (!last && !wait(i) && meantFor(i) > semester + 1 && load >= 12) continue;
      placed.set(i.key, t);
      terms[t]!.push(i);
    }
  }

  const end = Math.max(0, ...placed.values());
  const issues: PathIssue[] = [];
  for (const i of items) {
    const t = placed.get(i.key);
    if (t === undefined) { issues.push({ key: i.key, term: '', text: `${i.code} doesn't fit in the next ${MAX_TERMS} semesters` }); continue; }
    for (const any of i.needs) {
      const p = provider(any)[0];
      if (p && !provider(any).some((x) => (placed.get(x.key) ?? Infinity) < t)) issues.push({ key: i.key, term: names[t]!, text: `${i.code} needs ${p.code} in an earlier term` });
    }
    if (!canOffer(i, t)) issues.push({ key: i.key, term: names[t]!, text: `${i.code} has no sections in this term` });
  }
  if (end + 1 < floor) issues.push({ key: '', term: names[end]!, text: `the degree takes at least ${cat.policy.minRegularSemesters} regular semesters` });
  const out = names.slice(0, end + 1).map((term, t) => ({ term, items: terms[t]!, credits: sum(t) }));
  for (const t of out) if (t.credits > cat.policy.maxLoad) issues.push({ key: '', term: t.term, text: `${t.credits} credits is over the ${cat.policy.maxLoad} limit` });
  return { terms: out, load: most, issues };
}

/* ---------- Prerequisite map ---------- */

export interface MapNode { code: string; title: string; credits: number; group: string; state: Line['state']; grade: string; column: number; row: number; needs: string[]; opens: string[] }
export interface CourseMap { nodes: MapNode[]; columns: number; rows: number; loose: Line[] }

/** The named courses that depend on each other, in columns: everything a course needs is to its left. */
export function courseMap(r: Pick<Result, 'lines'>): CourseMap {
  const named = r.lines.filter((l) => !l.slot && l.state !== 'covered' && (l.pool === undefined || l.prereq.length));
  const by = new Map<string, Line>();
  for (const l of named) for (const c of [l.code, ...(l.alts ?? [])]) if (!by.has(c)) by.set(c, l);
  const needs = new Map(named.map((l) => [l.code, [...new Set(l.prereq.flatMap((p) => p.any.map((c) => by.get(c)?.code).filter((c): c is string => !!c && c !== l.code).slice(0, 1)))]]));
  const opens = new Map<string, string[]>();
  for (const [c, ps] of needs) for (const p of ps) opens.set(p, [...(opens.get(p) ?? []), c]);

  const col = new Map<string, number>();
  const depth = (c: string, seen: Set<string>): number => {
    if (col.has(c)) return col.get(c)!;
    if (seen.has(c)) return 0;
    seen.add(c);
    const d = Math.max(-1, ...(needs.get(c) ?? []).map((p) => depth(p, seen))) + 1;
    seen.delete(c);
    col.set(c, d);
    return d;
  };
  const linked = named.filter((l) => needs.get(l.code)!.length || opens.has(l.code));
  linked.forEach((l) => depth(l.code, new Set()));
  const columns = linked.length ? Math.max(...linked.map((l) => col.get(l.code)!)) + 1 : 0;

  // Order each column by where its neighbours sit, a few passes each way, so lines cross less.
  const cols = Array.from({ length: columns }, (_, i) => linked.filter((l) => col.get(l.code) === i).map((l) => l.code).sort());
  const pos = new Map<string, number>();
  const index = () => cols.forEach((c) => c.forEach((x, i) => pos.set(x, (i + 0.5) / c.length)));
  index();
  const mean = (cs: string[]) => cs.reduce((a, c) => a + pos.get(c)!, 0) / cs.length;
  for (let pass = 0; pass < 6; pass++) {
    const near = pass % 2 ? opens : needs;
    const order = pass % 2 ? [...cols].reverse() : cols;
    for (const c of order) {
      const at = new Map(c.map((x) => [x, near.get(x)?.length ? mean(near.get(x)!) : pos.get(x)!]));
      c.sort((a, b) => at.get(a)! - at.get(b)! || a.localeCompare(b));
      c.forEach((x, i) => pos.set(x, (i + 0.5) / c.length));
    }
  }
  const nodes = linked.map((l): MapNode => ({
    code: l.code, title: l.title, credits: l.credits, group: l.group, state: l.state, grade: l.grade,
    column: col.get(l.code)!, row: cols[col.get(l.code)!]!.indexOf(l.code), needs: needs.get(l.code)!, opens: opens.get(l.code) ?? [],
  }));
  return { nodes, columns, rows: Math.max(0, ...cols.map((c) => c.length)), loose: named.filter((l) => !linked.includes(l)) };
}

/** Everything before and after a course, itself included. */
export function chainOf(map: CourseMap, code: string): Set<string> {
  const by = new Map(map.nodes.map((n) => [n.code, n]));
  const out = new Set<string>();
  const go = (c: string, dir: 'needs' | 'opens') => { for (const x of by.get(c)?.[dir] ?? []) if (!out.has(x)) { out.add(x); go(x, dir); } };
  go(code, 'needs');
  const before = new Set(out);
  out.clear();
  go(code, 'opens');
  return new Set([...before, ...out, code]);
}

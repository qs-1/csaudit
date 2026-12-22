// Synthetic, anonymised transcripts. No real student data. Shapes follow what the parser expects.
import { accepts, audit, level } from '../../src/engine/audit';
import { GP } from '../../src/engine/gpa';
import { buildPath } from '../../src/engine/path';
import { DEFAULT_ASSUMPTIONS, type Catalog, type Row } from '../../src/engine/types';

export interface Spec { term: string; code: string; title: string; grade: string | null; att: number; rep?: boolean }
export type Style = 'chrome' | 'safari' | 'firefox';

const T = (term: string, rows: [string, string, string | null, number][]): Spec[] =>
  rows.map(([code, title, grade, att]) => ({ term, code, title, grade, att }));

export const MAIN: Spec[] = [
  ...T('2023 Fall', [['COMP 102', 'Programming I', 'A', 4], ['COMP 113', 'Discrete Mathematics', 'B+', 3], ['MATH 111', 'Calculus & Analytical Geometry', 'B', 3], ['UNIV 100', 'Foundation of University Education', 'A', 3], ['WRCM 101', 'Writing and Communication I', 'A-', 3]]),
  ...T('2024 Spring', [['COMP 111', 'Programming II', 'B', 4], ['COMP 206', 'Digital Logic Design', 'B+', 3], ['STAT 115', 'Probability & Statistics', 'A-', 3], ['WRCM 102', 'Writing and Communication II', 'B', 3], ['PKST 101', 'Pakistan Studies', 'A', 2]]),
  ...T('2024 Fall', [['COMP 200', 'Data Structures & Algorithms', 'B', 4], ['CSCS 201', 'Multivariate Calculus', 'C+', 3], ['CSCS 202', 'Computational Linear Algebra', 'B', 3], ['URDU 101', 'Communicative Urdu', 'A', 3], ['ISLM 101', 'Islamic Education', 'A', 3]]),
  ...T('2025 Spring', [['COMP 213', 'Database Systems', 'B', 3], ['COMP 220', 'Software Engineering', 'A-', 3], ['COMP 300', 'Computer Organization', 'B-', 3], ['CSCS 203', 'Differential Equations', 'C', 3], ['PHIL 101', 'Intro to Philosophy', 'B', 3]]),
  ...T('2025 Fall', [['COMP 301', 'Operating Systems', 'B', 3], ['COMP 302', 'Theory of Automata', 'B', 3], ['COMP 303', 'Design & Analysis of Algorithms', 'B+', 3], ['CSCS 105', '*Basic Electronics', 'B', 4], ['PSYC 101', 'Intro to Psychology', 'A', 3]]),
  ...T('2026 Spring', [['COMP 360', 'Intro to Artificial Intelligence', 'B', 3], ['COMP 410', 'Parallel & Distributed Computing', 'B', 3], ['CSCS 320', 'Numerical Computing', 'B+', 3], ['SOCL 101', 'Intro to Sociology', 'A', 3], ['ENGL 101', 'English Literature', 'B', 3], ['COMP 451', 'Compiler Construction', 'B', 3]]),
  ...T('2026 Summer', [['COMP 331', 'Elective One', 'B', 3], ['COMP 332', 'Elective Two', 'B+', 3], ['CSCS 330', 'Elective Three', 'A-', 3], ['COMP 333', 'Elective Four', 'B', 3]]),
  ...T('2026 Fall', [['COMP 311', 'Computer Networks', null, 3], ['COMP 497A', 'Senior Project A', null, 3], ['COMP 401', 'Ethics', null, 1]]),
];

export const without = (s: Spec[], ...codes: string[]) => s.filter((r) => !codes.includes(r.code));
export const withRows = (s: Spec[], ...extra: Spec[]) => [...s, ...extra];
export const setAtt = (s: Spec[], code: string, att: number) => s.map((r) => (r.code === code ? { ...r, att } : r));

const SECTION = ['A', 'B', 'C'];
const fmt = (n: number) => n.toFixed(3);

function cells(r: Spec, i: number): string[] {
  const base = [r.code.split(' ')[0]!, r.code.split(' ')[1]!, SECTION[i % 3]!, ...r.title.split(' '), 'MWF', '9:00/9:50', 'Smith'];
  if (r.grade === null) return base;
  const ern = r.grade === 'F' ? 0 : r.att;
  return [...base, r.grade, ...(r.rep ? ['R'] : []), fmt(r.att), fmt(ern), fmt((GP[r.grade] ?? 0) * r.att)];
}

export function paste(specs: Spec[], style: Style = 'chrome'): string {
  const sep = style === 'safari' ? '\n' : style === 'firefox' ? '\u00a0' : ' ';
  const terms = [...new Set(specs.map((s) => s.term))];
  const live = specs.filter((s) => !s.rep && s.grade !== null);
  const att = live.reduce((a, r) => a + r.att, 0);
  const ern = live.reduce((a, r) => a + (r.grade === 'F' ? 0 : r.att), 0);
  const pts = live.reduce((a, r) => a + (GP[r.grade!] ?? 0) * r.att, 0);
  const out: string[] = ['Student Record', 'Name: Test Student', 'Address: 1 Example Road, Lahore', 'Phone: 0300-0000000', 'Email: student@example.invalid', ''];
  for (const t of terms) {
    out.push(`Show/Hide ${t}`);
    specs.filter((s) => s.term === t).forEach((r, i) => {
      let c = cells(r, i);
      if (style === 'firefox') c = [`${c[0]}${c[1]}`, ...c.slice(2)]; // "COMP102": code and number run together
      out.push(c.join(sep));
    });
    out.push('Term Totals 16.000 16.000 60.000 3.750');
  }
  out.push(`Undergraduate Institutional Totals 0 ${att} ${ern} ${fmt(pts)} ${fmt(att ? pts / att : 0)}`);
  return out.join('\n');
}

/** The first `n` terms of a degree, taken exactly as its suggested path has them, with a real course in every open slot. */
export function followed(cat: Catalog, courses: Record<string, { t: string; cr?: number; pre?: string[][] }>, n = Infinity): Row[] {
  const info = (c: string) => { const x = courses[c]; return x ? { title: x.t, credits: x.cr ?? 3, pre: x.pre ?? [] } : undefined; };
  const blank = audit({ rows: [] }, cat, DEFAULT_ASSUMPTIONS);
  const path = buildPath(blank, cat, { start: `${cat.admits[0]} Fall`, course: info });
  const taken = new Set(blank.lines.flatMap((l) => (l.slot ? [] : [l.code, ...(l.alts ?? [])])));
  const pools = new Map(cat.groups.flatMap((g) => (g.kind === 'pool' ? [[g.id, g] as const] : [])));
  const rows: Row[] = [];
  const take = (term: string, code: string, title: string, credits: number, lab = false) => {
    taken.add(code);
    rows.push({ term, code, title, sec: 'A', grade: 'B', ip: false, rep: false, lab, att: credits, ern: credits, pts: credits * 3 } as Row);
  };
  /** A course for an open slot: the one fewest other pools could use, so nothing else goes short. */
  const fill = (term: string, group: string, credits: number) => {
    const pool = pools.get(group);
    if (!pool) return take(term, `FREE ${300 + rows.length}`, 'Free elective', credits);
    const best = [...new Set([...(pool.courses ?? []), ...(pool.plus ?? []), ...Object.keys(courses)])]
      .filter((c) => !taken.has(c) && level(c) < 500 && accepts(pool, c) && (pool.creditsNeed !== undefined || (courses[c]?.cr ?? 3) >= credits)
        && !(pool.distinct && rows.some((r) => r.lab && r.code.split(' ')[0] === c.split(' ')[0])))
      .map((c) => ({ c, cr: courses[c]?.cr ?? 3, uses: [...pools.values()].filter((g) => accepts(g, c)).length }))
      .sort((x, y) => x.uses - y.uses || y.cr - x.cr)[0];
    if (!best) throw new Error(`${cat.id}: nothing left for ${group}`);
    take(term, best.c, courses[best.c]?.t ?? best.c, best.cr, pool.lab);
  };
  for (const t of path.terms.slice(0, n)) for (const i of t.items) {
    if (i.slot) fill(t.term, i.group, i.credits);
    else take(t.term, i.code, i.title, i.credits);
  }
  // Slots are sized at three credits; courses aren't. What that leaves open is taken in a last term.
  if (n >= path.terms.length) for (let k = 0; k < 4; k++) {
    const r = audit({ rows }, cat, DEFAULT_ASSUMPTIONS);
    if (!r.need) break;
    for (const l of r.missing) if (l.slot) fill('2035 Summer', l.group, l.credits);
    if (r.free > 0) fill('2035 Summer', 'free', r.free);
  }
  return rows;
}

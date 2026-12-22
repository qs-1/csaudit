import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { build, YEARS } from '../scripts/build-majors.mjs';
import { checkMajor } from '../scripts/check-majors.mjs';
import { composeMajor, composeMinor, programId, splitId, type CourseData, type MajorDef, type YearBundle } from '../src/data/compose';
import { detectMajor, inYear, MAJORS } from '../src/data/registry';
import { audit } from '../src/engine/audit';
import { notices } from '../src/engine/notices';
import { coverage, roleContext } from '../src/engine/plan';
import { buildPath, courseMap } from '../src/engine/path';
import { parseTranscript } from '../src/engine/parse';
import { DEFAULT_ASSUMPTIONS, type Catalog, type Row, type Section } from '../src/engine/types';
import { followed, MAIN, paste } from './fixtures/make';

const json = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const courses = Object.fromEntries(YEARS.map((y: string) => [y, json<CourseData>(`src/data/courses/${y}.json`)]));
const bundles: YearBundle[] = YEARS.map((year: string) => ({ year, majors: json<MajorDef[]>(`src/data/years/${year}.json`), courses: courses[year]! }));
const bundle = (y: string) => bundles.find((b) => b.year === y)!;
const all = bundles.flatMap((b) => b.majors.filter((m) => !m.minorOnly).flatMap((m) => [undefined, ...(m.variants ?? []).map((v) => v.id)].map((v) => [programId(m.id, b.year, v), b, m, v] as const)));
const run = (rows: Row[], cat: Catalog) => audit({ rows }, cat, DEFAULT_ASSUMPTIONS);
const row = (code: string, ern = 3, grade = 'B', term = '2026 Fall'): Row => ({ term, code, title: code, grade, ip: false, rep: false, lab: false, att: ern, ern, pts: ern * 3 }) as Row;

describe('major files', () => {
  it.each(readdirSync('src/data/majors').filter((f) => f.endsWith('.json')))('%s agrees with the course data and the totals its catalog states', (f) => {
    const out = checkMajor(json(`src/data/majors/${f}`), courses) as string[];
    expect(out.filter((x) => !/^\((info|known)\)/.test(x))).toEqual([]);
  });
  it('are built into what the app loads (npm run data:majors)', () => {
    for (const [path, text] of Object.entries(build() as Record<string, string>)) expect(readFileSync(`src/data/${path}`, 'utf8').replace(/\r\n/g, '\n') === text, path).toBe(true);
  });
  it('have ids that read back', () => {
    for (const [id, b, m, v] of all) expect(splitId(id)).toEqual({ major: m.id, year: b.year, ...(v ? { variant: v } : {}) });
    for (const m of MAJORS) for (const y of Object.keys(m.years)) expect(inYear(programId(m.id, y), y)).toBe(programId(m.id, y));
  });
});

describe('every major, year and specialization', () => {
  it.each(all)('%s can be finished by following its own path', (_, b, m, v) => {
    const cat = composeMajor(b, m, v);
    const blank = run([], cat);
    const info = (c: string) => { const x = b.courses[c]; return x ? { title: x.t, credits: x.cr ?? 3, pre: x.pre ?? [] } : undefined; };
    const path = buildPath(blank, cat, { start: `${cat.admits[0]} Fall`, course: info });
    expect(path.issues).toEqual([]);
    expect(path.terms.length).toBeGreaterThanOrEqual(cat.policy.minRegularSemesters);
    expect(path.terms.length).toBeLessThanOrEqual(cat.policy.minRegularSemesters + 2);
    for (const t of path.terms) expect(t.credits).toBeLessThanOrEqual(cat.policy.maxLoad);
    // Nothing is taken before what it needs.
    const at = new Map<string, number>();
    path.terms.forEach((t, i) => t.items.forEach((x) => x.codes.forEach((c) => at.set(c, Math.min(i, at.get(c) ?? i)))));
    path.terms.forEach((t, i) => t.items.forEach((x) => x.needs.forEach((any) => expect(any.some((c) => (at.get(c) ?? Infinity) < i), `${x.code} needs ${any}`).toBe(true))));

    const r = run(followed(cat, b.courses), cat);
    expect(r.missing.map((l) => l.key)).toEqual([]);
    expect(r.need).toBe(0);
    expect(r.earned).toBeGreaterThanOrEqual(cat.totalCredits);
  });
  it.each(all)('%s has a map without loops', (_, b, m, v) => {
    const map = courseMap(run([], composeMajor(b, m, v)));
    const col = new Map(map.nodes.map((n) => [n.code, n.column]));
    for (const n of map.nodes) for (const p of n.needs) expect(col.get(p)!, `${p} before ${n.code}`).toBeLessThan(n.column);
  });
  it('minors add up', () => {
    for (const b of bundles) for (const m of b.majors) for (const n of m.minors ?? []) {
      const cat = composeMinor(b, m, n);
      const r = run([], cat);
      expect(cat.totalCredits, `${b.year} ${n.id}`).toBeGreaterThanOrEqual(15);
      expect(r.reqCredits, `${b.year} ${n.id}`).toBe(cat.totalCredits);
    }
  });
});

describe('detection', () => {
  it('still reads the CS sample as Computer Science', () => {
    const { catalog, sure } = detectMajor(parseTranscript(paste(MAIN)).rows, bundle('2023-24'));
    expect([catalog.id, sure]).toEqual(['cs-2023-24', true]);
  });
  it.each(all.filter(([, , , v]) => !v))('knows %s from five semesters', (_, b, m) => {
    const found = detectMajor(followed(composeMajor(b, m), b.courses, 5), b);
    // Majors that share a department can't always be told apart; then it has to say so.
    if ((found.catalog.major ?? 'cs') !== m.id) expect([found.catalog.id, found.sure]).toEqual([found.catalog.id, false]);
    else expect(found.catalog.major).toBe(m.id);
  });
  it('asks when there is nothing to go on', () => {
    expect(detectMajor([row('UNIV 100'), row('ENGL 106')], bundle('2026-27')).sure).toBe(false);
  });
});

describe('general education', () => {
  it('may be filled by major courses up to 2025/26, and not from 2026/27', () => {
    const rows = [row('CHEM 250', 4), row('CHEM 261', 4)];
    const of = (y: string) => run(rows, composeMajor(bundle(y), bundle(y).majors.find((m) => m.id === 'chem')!));
    expect(of('2025-26').lines.filter((l) => l.group === 'lab').some((l) => !l.slot)).toBe(true);
    expect(of('2026-27').lines.filter((l) => l.group === 'lab').every((l) => l.slot)).toBe(true);
  });
  it('is not counted twice: writing courses never fill an English elective', () => {
    const b = bundle('2026-27');
    const r = run([row('ENGL 106'), row('ENGL 108')], composeMajor(b, b.majors.find((m) => m.id === 'engl')!));
    expect(r.lines.filter((l) => l.state === 'done').map((l) => l.group)).toEqual(['ge', 'ge']);
  });
  it('follows a department\'s own exceptions', () => {
    const b = bundle('2026-27');
    const educ = composeMajor(b, b.majors.find((m) => m.id === 'educ')!);
    expect(educ.groups.some((g) => g.id === 'hum')).toBe(false);
    expect(run([row('EDUC 130')], educ).lines.find((l) => l.code === 'EDUC 130')?.group).toBe('soc');
  });
});

describe('found in review', () => {
  const of = (id: string) => { const x = all.find((a) => a[0] === id)!; return composeMajor(x[1], x[2], x[3]); };
  const full = (id: string) => followed(of(id), bundle(splitId(id)!.year).courses);
  const taking = (code: string): Row => ({ ...row(code, 0, ''), ip: true, att: 0, pts: 0 });
  const section = (course: string, credits: number) => ({ course, sec: 'A', title: course, credits, instructor: '', cap: 30, avail: 5, enrolled: 25, meetings: [] }) as unknown as Section;

  it.each(all.filter((x) => !x[3]))('%s: early semesters are never confidently taken for another major', (id, b, m) => {
    const cat = composeMajor(b, m);
    const path = buildPath(run([], cat), cat, { start: `${cat.admits[0]} Fall` });
    const rows: Row[] = [];
    for (const t of path.terms.slice(0, 4)) {
      for (const x of t.items) if (!x.slot) rows.push(row(x.code, x.credits, 'B', t.term));
      const d = detectMajor(rows, b);
      if (d.sure) expect(splitId(d.catalog.id)!.major, `${id} after ${t.term}`).toBe(m.id);
    }
  });
  it('general education alone says nothing about the major', () => {
    const rows = ['COMP 102', 'UNIV 100', 'URDU 101', 'ISLM 101', 'PKST 101'].map((c) => row(c, 3, 'B', '2025 Fall'));
    const b = bundle('2025-26');
    const d = detectMajor(rows, b);
    expect(d.sure).toBe(false);
    expect(notices(rows, d.catalog, { raw: '', detected: true, sure: d.sure, problems: [] }).map((n) => n.kind)).toContain('major');
  });
  it.each(['chem-2023-24', 'chem-2025-26', 'chem-2026-27'])('%s: passing one more elective never adds to what is left', (id) => {
    const cat = of(id);
    const core = full(id).filter((r) => run(full(id), cat).lines.find((l) => l.code === r.code)?.group !== 'elec');
    const rows = [...core, ...['CHEM 464', 'CHEM 465', 'CHEM 473'].map((c) => row(c, 4)), ...Array.from({ length: 6 }, (_, i) => row(`HIST ${201 + i}`))];
    const before = run(rows, cat).need;
    expect(run([...rows, row('CHEM 271')], cat).need).toBeLessThanOrEqual(before);
  });
  it.each(['engl-2023-24', 'ling-2023-24'])('%s is not complete without its zero-credit internship', (id) => {
    const cat = of(id);
    const zero = cat.groups.flatMap((g) => (g.kind === 'all' ? g.courses : [])).find((c) => c.credits === 0)!;
    const r = run(full(id).filter((x) => x.code !== zero.code), cat);
    expect(r.need).toBe(0);
    expect(r.verdict.headline).toBe(`${zero.code} left`);
    expect(run(full(id), cat).verdict.status).toBe('clear');
  });
  it('the planner and the audit agree on the second science lab', () => {
    const cat = of('econ-2025-26');
    const base = full('econ-2025-26').filter((r) => !run(full('econ-2025-26'), cat).lines.some((l) => l.group === 'lab' && l.code === r.code));
    const rows = [...base, row('CHEM 150', 4)];
    const res = run(rows, cat);
    expect(res.missing.map((l) => l.key)).toContain('lab:1');
    for (const [code, cr] of [['CHEM 311', 4], ['CHEM 372', 3], ['PHYS 334', 3], ['PHYS 101', 4]] as const) {
      const by = { [code]: [section(code, cr)] };
      const says = roleContext(rows, res, cat, false, by).roleOf(code).kind === 'slot';
      const counts = !run([...rows, row(code, cr)], cat).missing.some((l) => l.key === 'lab:1');
      expect(says, code).toBe(counts);
      expect(coverage(res, by[code]!, new Set()).slots.find((x) => x.line.key === 'lab:1')!.section !== undefined, code).toBe(counts);
    }
  });
  it('a major course counts for general education under the code it was taken as', () => {
    const r = run([row('MATH 105')], of('stat-2025-26'));
    expect(r.lines.find((l) => l.key === 'gemath:0')!.state).toBe('done');
  });
  it('reads the specialization from its electives, and asks for either when none is chosen', () => {
    const rows = full('geog.physical-2026-27');
    expect(detectMajor(rows, bundle('2026-27')).catalog.id).toBe('geog.physical-2026-27');
    expect(run(rows, of('geog-2026-27')).need).toBe(0);
  });
  it('takes the credits of a course in progress from the catalog when the open term lacks it', () => {
    const r = audit({ rows: [taking('CHEM 455')] }, of('chem-2025-26'), DEFAULT_ASSUMPTIONS, { termCredits: {}, courseCredits: { 'CHEM 455': 4 } });
    expect(r.ipCredits).toBe(4);
  });
  it('keeps general education out of the major CGPA under either code', () => {
    expect(of('engl-2024-25').majorExclude).toEqual(expect.arrayContaining(['ENGL 106', 'ENGL 108']));
    expect(of('math-2026-27').majorExclude).toEqual(expect.arrayContaining(['MATH 108', 'MATH 109']));
  });
  it('lists the second of two alternatives, and counts it while in progress', () => {
    const r = run([row('PSYC 440'), taking('PSYC 465')], of('apsy-2024-25'));
    expect(r.extra.map((e) => e.code)).toContain('PSYC 465');
    expect(r.ipCredits).toBeGreaterThan(0);
  });
  it('does not question a major the student chose', () => {
    const rows = ['WRCM 101', 'UNIV 100', 'URDU 101', 'ISLM 101', 'PKST 101', 'COMP 102', 'HIST 101'].map((c) => row(c));
    const kinds = (detected: boolean) => notices(rows, of('chem-2026-27'), { raw: '', detected, sure: true, problems: [] }).map((n) => n.kind);
    expect(kinds(false)).not.toContain('scope');
    expect(kinds(true)).toContain('scope');
  });
});

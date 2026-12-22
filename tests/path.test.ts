import { describe, expect, it } from 'vitest';
import cs from '../src/data/programs/cs-2026-27.json';
import { audit } from '../src/engine/audit';
import { parseTranscript } from '../src/engine/parse';
import { buildPath, chainOf, courseMap } from '../src/engine/path';
import { DEFAULT_ASSUMPTIONS, type Catalog } from '../src/engine/types';
import catalog from '../src/data/programs/cs-2023-24.json';
import { MAIN, paste } from './fixtures/make';

const cat = cs as unknown as Catalog;
const blank = audit({ rows: [] }, cat, DEFAULT_ASSUMPTIONS);
const start = '2026 Fall';
const where = (p: ReturnType<typeof buildPath>, key: string) => p.terms.findIndex((t) => t.items.some((i) => i.key === key));

describe('path', () => {
  const p = buildPath(blank, cat, { start });
  it('places everything once, in regular semesters, within the limit', () => {
    const keys = p.terms.flatMap((t) => t.items.map((i) => i.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(p.terms.reduce((a, t) => a + t.credits, 0)).toBe(blank.need);
    expect(p.terms[0]!.term).toBe(start);
    expect(p.terms.every((t) => /Fall|Spring/.test(t.term) && t.credits <= cat.policy.maxLoad)).toBe(true);
    expect(p.terms.length).toBeGreaterThanOrEqual(cat.policy.minRegularSemesters);
    expect(p.issues).toEqual([]);
  });
  it('takes longer with a lighter load', () => {
    const light = buildPath(blank, cat, { start, load: 12 });
    expect(light.terms.length).toBeGreaterThan(p.terms.length);
    expect(Math.max(...light.terms.map((t) => t.credits))).toBeLessThanOrEqual(12);
  });
  it('keeps a moved course where it was put, and says what that breaks', () => {
    const late = p.terms.at(-1)!.term;
    const first = p.terms[0]!.items.find((i) => p.terms.some((t) => t.items.some((x) => x.needs.some((any) => any.some((c) => i.codes.includes(c))))))!;
    const moved = buildPath(blank, cat, { start, pins: { [first.key]: late } });
    expect(moved.terms.find((t) => t.term === late)!.items.some((i) => i.key === first.key)).toBe(true);
    const dependant = p.terms.flatMap((t) => t.items).find((x) => x.needs.some((any) => any.some((c) => first.codes.includes(c))))!;
    const broken = buildPath(blank, cat, { start, pins: { [first.key]: late, [dependant.key]: start } });
    expect(broken.issues.some((i) => i.key === dependant.key && i.text.includes(first.code))).toBe(true);
  });
  it('leaves out of the open term what it does not offer', () => {
    const code = p.terms[0]!.items.find((i) => !i.slot)!;
    const q = buildPath(blank, cat, { start, openTerm: start, offered: (c) => !code.codes.includes(c) });
    expect(where(q, code.key)).toBeGreaterThan(0);
  });
  it('starts after the transcript and plans only what is left', () => {
    const r = audit(parseTranscript(paste(MAIN)), catalog as unknown as Catalog, DEFAULT_ASSUMPTIONS);
    const q = buildPath(r, catalog as unknown as Catalog, {});
    expect(q.terms[0]!.term).toBe('2027 Spring');
    expect(q.terms.reduce((a, t) => a + t.credits, 0)).toBe(r.need);
    expect(q.terms.flatMap((t) => t.items).some((i) => i.code === 'COMP 497A')).toBe(false);
  });
  it('is empty when nothing is left', () => {
    expect(buildPath({ ...blank, missing: [], free: 0 }, cat, { start }).terms).toEqual([]);
  });
});

describe('path, found in review', () => {
  it('never plans a semester that is already over', () => {
    const rows = [{ term: '2025 Fall', code: 'COMP 111', title: '', grade: 'B', ip: false, rep: false, lab: false, att: 4, ern: 4, pts: 12 }] as never;
    const p = buildPath(audit({ rows }, cat, DEFAULT_ASSUMPTIONS), cat, { start: '2027 Spring', openTerm: '2027 Spring' });
    expect(p.terms[0]!.term).toBe('2027 Spring');
    const summer = buildPath(audit({ rows }, cat, DEFAULT_ASSUMPTIONS), cat, { start: '2027 Fall', openTerm: '2027 Summer' });
    expect(summer.terms[0]!.term).toBe('2027 Fall');
  });
  it('says so when too little is left to fill the shortest degree', () => {
    const almost = { ...blank, semesters: 6, missing: blank.missing.filter((l) => l.code === 'PKST 101'), free: 0, need: 3 };
    const p = buildPath(almost, cat, { start });
    expect(p.terms).toHaveLength(1);
    expect(p.issues.some((i) => i.text.includes('regular semesters'))).toBe(true);
  });
});

describe('prerequisite map', () => {
  const map = courseMap(blank);
  it('puts what a course needs to its left', () => {
    const col = new Map(map.nodes.map((n) => [n.code, n.column]));
    for (const n of map.nodes) for (const c of n.needs) expect(col.get(c)!).toBeLessThan(n.column);
  });
  it('finds the whole chain both ways', () => {
    const mid = map.nodes.find((n) => n.needs.length && n.opens.length)!;
    const chain = chainOf(map, mid.code);
    for (const c of [mid.code, ...mid.needs, ...mid.opens]) expect(chain.has(c)).toBe(true);
  });
});

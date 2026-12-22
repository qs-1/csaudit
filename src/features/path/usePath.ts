import { useMemo } from 'react';
import { buildPath, isRegular, sortTerms, termSeries, type Path, type Result, type Row } from '@/engine';
import type { YearBundle } from '@/data/compose';
import { CURRENT, TERMS } from '@/data/registry';
import type { Model } from '@/state/model';
import { useStore } from '@/state/store';

/** Title, credits and prerequisites of any course in a catalog year, for prerequisites that aren't on the checklist. */
export const courseInfo = (b: YearBundle | null) => (code: string) => {
  const c = b?.courses[code];
  return c ? { title: c.t.replace(/^[\s:]+/, ''), credits: CURRENT.credits[code] ?? c.cr ?? 3, pre: c.pre ?? [] } : undefined;
};

/** The student's own path, with what they moved. */
export function usePath(m: Model): Path {
  const saved = useStore((s) => s.path);
  return useMemo(() => buildPath(m.result, m.catalog, {
    load: saved.load, pins: saved.pins, course: courseInfo(m.bundle), start: m.termEntry.key,
    // Only the newest term's sections are published, so only there is "not offered" known.
    openTerm: m.termEntry.key,
    ...(m.term ? { offered: (c: string) => (m.sections[c]?.length ?? 0) > 0 } : {}),
  }), [m.result, m.catalog, m.bundle, m.term, m.termEntry, m.sections, saved]);
}

export interface RulerBlock {
  key: string; code: string; title: string; credits: number; group: string;
  state: 'done' | 'ip' | 'planned'; grade: string; slot: boolean; issue?: boolean;
}
export interface RulerTerm { term: string; blocks: RulerBlock[]; credits: number; gpa?: number; past: boolean; regular: boolean }

/** Every term from the first to graduation: what the transcript holds, then the path. */
export function rulerTerms(rows: Row[], r: Result, path: Path): RulerTerm[] {
  const group = new Map<string, string>();
  for (const l of r.lines) if (l.state !== 'missing' && l.state !== 'covered' && l.credits > 0 && !group.has(l.code)) {
    group.set(l.code, l.group);
    for (const a of l.alts ?? []) if (!group.has(a)) group.set(a, l.group);
  }
  const credits = new Map(r.lines.filter((l) => l.state === 'ip' && l.credits > 0).map((l) => [l.code, l.credits]));
  for (const e of r.extra) credits.set(e.code, e.credits);
  const gpa = new Map(termSeries(rows).map((p) => [p.term, p.gpa]));
  const live = rows.filter((x) => x.code && !x.rep && (x.ip || x.ern > 0));
  const terms = sortTerms([...new Set(live.map((x) => x.term))]);
  const out: RulerTerm[] = terms.map((term) => {
    const blocks = live.filter((x) => x.term === term).map((x, i): RulerBlock => ({
      key: `${term}:${x.code}:${i}`, code: x.code, title: x.title, group: group.get(x.code) ?? 'free', grade: x.grade,
      credits: x.ip ? credits.get(x.code) ?? CURRENT.credits[x.code] ?? 3 : x.ern, state: x.ip ? 'ip' : 'done', slot: false,
    }));
    return { term, blocks, credits: blocks.reduce((a, b) => a + b.credits, 0), gpa: gpa.get(term), past: !blocks.some((b) => b.state === 'ip'), regular: isRegular(term) };
  });
  const wrong = new Set(path.issues.map((i) => i.key));
  for (const t of path.terms) {
    out.push({
      term: t.term, credits: t.credits, past: false, regular: true,
      blocks: t.items.map((i) => ({ key: i.key, code: i.code, title: i.title, credits: i.credits, group: i.group, state: 'planned', grade: '', slot: i.slot, issue: wrong.has(i.key) })),
    });
  }
  return out;
}

export const lastTerm = (path: Path) => path.terms[path.terms.length - 1]?.term ?? '';
export const OPEN = TERMS[TERMS.length - 1];

import type { Catalog } from '@/engine';

/** Requirement groups gathered into a handful of families, so a degree reads in four or five colours, not nine. */
export type Family = 'core' | 'supporting' | 'elective' | 'ge' | 'free';
export const FAMILIES: Record<Family, { label: string; short: string; color: number | null }> = {
  core: { label: 'Core', short: 'Core', color: 0 },
  elective: { label: 'Major electives', short: 'Electives', color: 1 },
  supporting: { label: 'Supporting', short: 'Supporting', color: 2 },
  ge: { label: 'General education', short: 'General ed', color: 3 },
  free: { label: 'Free electives', short: 'Free', color: null },
};
const GE = new Set(['ge', 'hum', 'soc', 'lab', 'gemath', 'gecomp', 'gesci']);

export function familyOf(group: string): Family {
  if (group === 'core') return 'core';
  if (GE.has(group)) return 'ge';
  if (group === 'supporting' || group === 'deficiency') return 'supporting';
  if (group === 'free' || group === 'extra') return 'free';
  return 'elective';
}

/** Solid for what is done or registered, a tint of the same colour for what is only planned. */
export function blockStyle(f: Family, solid: boolean): React.CSSProperties {
  const c = FAMILIES[f].color;
  if (c === null) return solid ? { background: 'rgb(var(--fg) / 0.16)', color: 'rgb(var(--fg))' } : { background: 'rgb(var(--fg) / 0.06)', color: 'rgb(var(--fg-2))' };
  return solid ? { background: `rgb(var(--c${c}))`, color: `rgb(var(--c${c}-on))` } : { background: `rgb(var(--c${c}) / 0.2)`, color: 'rgb(var(--fg))' };
}

/** The families a degree actually has, in a fixed order. */
export function familiesIn(cat: Catalog, free = true): Family[] {
  const has = new Set(cat.groups.map((g) => familyOf(g.id)));
  if (free) has.add('free');
  return (Object.keys(FAMILIES) as Family[]).filter((f) => has.has(f));
}

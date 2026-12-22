// Turns src/data/majors/*.json (one file per major, all years) into what the app loads:
//   src/data/years/<year>.json  every major and minor of one catalog, loaded on demand
//   src/data/majors-index.json  names only, for the pickers
// Usage: npm run data:majors      (tests/majors.test.ts fails when these are out of date)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../src/data/', import.meta.url);
export const YEARS = ['2023-24', '2024-25', '2025-26', '2026-27'];

export function build() {
  const files = readdirSync(new URL('majors/', root)).filter((f) => f.endsWith('.json')).sort();
  const majors = files.map((f) => JSON.parse(readFileSync(new URL(`majors/${f}`, root), 'utf8')));
  const out = {};
  for (const year of YEARS) {
    out[`years/${year}.json`] = majors.filter((m) => m.years[year]).map(({ id, program, short, depts, years }) => {
      // `stated` is only there to be checked against.
      const { stated: _, ...y } = years[year];
      const minorOnly = !y.core.length && !y.electives.length && !y.variants?.length;
      return { id, program, short, depts, ...(minorOnly ? { minorOnly } : {}), ...y };
    });
  }
  out['majors-index.json'] = majors.map((m) => ({
    id: m.id, program: m.program, short: m.short,
    years: Object.fromEntries(YEARS.flatMap((year) => {
      const y = m.years[year];
      if (!y || (!y.core.length && !y.electives.length && !y.variants?.length)) return [];
      return [[year, { degree: y.degree, ...(y.plain ? { plain: true } : {}), ...(y.variants?.length ? { variants: y.variants.map((v) => ({ id: v.id, label: v.label })) } : {}) }]];
    })),
  })).filter((m) => Object.keys(m.years).length).sort((a, b) => a.program.localeCompare(b.program));
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, `${JSON.stringify(v)}\n`]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(new URL('years/', root), { recursive: true });
  for (const [path, text] of Object.entries(build())) {
    writeFileSync(new URL(path, root), text);
    console.log(`Wrote src/data/${path} (${Math.round(text.length / 1024)} KB)`);
  }
}

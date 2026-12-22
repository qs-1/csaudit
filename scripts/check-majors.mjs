// Checks src/data/majors/*.json against each year's course data and the totals the catalog itself states.
// Usage: node scripts/check-majors.mjs [id ...]      (no ids: every file)
// Exits 1 when something is wrong. The same checks run in tests/majors.test.ts.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../src/data/', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const YEARS = ['2023-24', '2024-25', '2025-26', '2026-27'];
const CODE = /^[A-Z]{4} \d{3}[A-Z]?$/;

const parts = (c) => (typeof c === 'string' ? c : c.code).split('/').map((x) => x.trim());
const extra = (o, allowed) => Object.keys(o).filter((k) => !allowed.includes(k));

export function checkMajor(m, courses) {
  const out = [];
  for (const k of ['id', 'program', 'short', 'depts', 'years']) if (!(k in m)) out.push(`missing "${k}"`);
  for (const [year, y] of Object.entries(m.years ?? {})) {
    const cat = courses[year];
    const say = (s) => out.push(`${year}: ${s}`);
    if (!cat) { say('unknown year'); continue; }
    const bad = extra(y, ['degree', 'page', 'total', 'minMajor', 'stated', 'core', 'electives', 'also', 'variants', 'plain', 'ge', 'notes', 'known', 'minors', 'policy', 'ownGe']);
    if (bad.length) say(`unexpected keys ${bad.join(', ')}`);
    for (const k of ['degree', 'page', 'total', 'minMajor', 'core', 'electives']) if (!(k in y)) say(`missing "${k}"`);

    const credit = (c, where) => {
      const codes = parts(c);
      for (const x of codes) if (!CODE.test(x)) say(`${where}: "${x}" is not a course code`);
      if (typeof c === 'object' && c.credits !== undefined) return c.credits;
      const hit = codes.map((x) => cat[x]).find((x) => x?.cr !== undefined);
      if (!codes.some((x) => cat[x])) { say(`${where}: ${codes.join('/')} is not in the ${year} course data (check the code; if the catalog really prints it, give { "code", "credits" })`); return 0; }
      if (!hit) { say(`${where}: ${codes.join('/')} has no credits in the course data, give { "code", "credits" }`); return 0; }
      return hit.cr;
    };
    const sum = (list, where) => (list ?? []).reduce((a, c) => a + credit(c, where), 0);
    const pools = (list, where) => (list ?? []).reduce((a, p) => {
      const odd = extra(p, ['id', 'label', 'slot', 'credits', 'need', 'each', 'depts', 'courses', 'minLevel']);
      if (odd.length) say(`${where} ${p.id}: unexpected keys ${odd.join(', ')}`);
      if (!p.id || !p.label || !p.slot) say(`${where}: every elective needs id, label and slot`);
      if (!p.depts?.length && !p.courses?.length) say(`${where} ${p.id}: needs depts or courses`);
      if ((p.credits === undefined) === (p.need === undefined)) say(`${where} ${p.id}: needs either credits or need`);
      if (p.need !== undefined && !p.each) say(`${where} ${p.id}: "need" needs "each"`);
      for (const c of p.courses ?? []) for (const x of parts(c)) {
        if (!CODE.test(x)) say(`${where} ${p.id}: "${x}" is not a course code`);
      }
      const gone = (p.courses ?? []).filter((c) => !parts(c).some((x) => cat[x]));
      if (gone.length) out.push(`(info) ${year}: ${where} ${p.id}: not in the course data: ${gone.map((c) => parts(c).join('/')).join(', ')}`);
      return a + (p.credits ?? p.need * p.each);
    }, 0);
    const known = (y.known ?? []).length > 0;
    const cmp = (what, have, want) => { if (want !== undefined && have !== want) (known ? out.push(`(known) ${year}: ${what} ${have}, catalog states ${want}`) : say(`${what} ${have}, catalog states ${want}`)); };
    const dup = (list, where) => { const s = new Set(); for (const c of list ?? []) { const k = parts(c)[0]; if (s.has(k)) say(`${where}: ${k} is listed twice`); s.add(k); } };

    dup(y.core, 'core');
    const core = sum(y.core, 'core');
    const elec = pools(y.electives, 'electives');
    const st = y.stated ?? {};
    if (!(y.variants ?? []).length || y.plain) {
      cmp('core credits add up to', core, st.core);
      cmp('elective credits add up to', elec, st.elective);
      cmp('major credits add up to', core + elec, st.major);
    }
    for (const v of y.variants ?? []) {
      const odd = extra(v, ['id', 'label', 'stated', 'core', 'electives', 'also', 'notes']);
      if (odd.length) say(`variant ${v.id}: unexpected keys ${odd.join(', ')}`);
      const vc = core + sum(v.core, `variant ${v.id}`);
      dup([...y.core, ...(v.core ?? [])], `variant ${v.id}`);
      const ve = v.electives ? pools(v.electives, `variant ${v.id}`) : elec;
      cmp(`variant ${v.id}: core credits add up to`, vc, v.stated?.core);
      cmp(`variant ${v.id}: elective credits add up to`, ve, v.stated?.elective);
      cmp(`variant ${v.id}: major credits add up to`, vc + ve, v.stated?.major);
    }
    for (const n of y.minors ?? []) {
      const odd = extra(n, ['id', 'label', 'page', 'stated', 'minGpa', 'core', 'electives', 'also', 'notes', 'known', 'depts']);
      if (odd.length) say(`minor ${n.id}: unexpected keys ${odd.join(', ')}`);
      if (!n.id || !n.label || !n.page) say('every minor needs id, label and page');
      dup(n.core, `minor ${n.id}`);
      const nc = sum(n.core, `minor ${n.id}`);
      const ne = pools(n.electives, `minor ${n.id}`);
      const total = n.stated?.major;
      if (total !== undefined && nc + ne !== total) (n.known?.length ? out.push(`(known) ${year}: minor ${n.id} adds up to ${nc + ne}, catalog states ${total}`) : say(`minor ${n.id} adds up to ${nc + ne}, catalog states ${total}`));
    }
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const courses = Object.fromEntries(YEARS.map((y) => [y, json(`courses/${y}.json`)]));
  const only = process.argv.slice(2);
  const files = readdirSync(new URL('majors/', root)).filter((f) => f.endsWith('.json') && (!only.length || only.includes(f.slice(0, -5))));
  let bad = 0;
  for (const f of files) {
    const res = checkMajor(json(`majors/${f}`), courses);
    const errors = res.filter((l) => !/^\((info|known)\)/.test(l));
    bad += errors.length;
    console.log(`${errors.length ? 'FAIL' : 'ok  '} ${f}`);
    for (const l of res) console.log(`     ${l}`);
  }
  if (!files.length) console.log('No files');
  process.exit(bad ? 1 : 0);
}

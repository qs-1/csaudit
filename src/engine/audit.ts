import { NO_CREDIT, stats } from './gpa';
import { isRegular, nextRegular, sortTerms, termLabel, termYear } from './terms';
import { zoneFor } from './zone';
import type { Assumptions, CatCourse, Catalog, Line, OpenTerm, PoolGroup, Result, Row, Verdict } from './types';

export interface AuditOptions {
  /**
   * Current credits per course, from the newest scraped sections. They replace the checklist's credits for
   * every course not passed yet. Passed courses keep the credits the transcript gives them.
   */
  termCredits?: Record<string, number>;
  /** Credits per course in the student's catalog, for a course in progress that the newest term doesn't offer. */
  courseCredits?: Record<string, number>;
  /** The newest term with published sections ("2027 Spring"): registration for it is still open. */
  openTerm?: string;
  /** Courses that count as a lab in the newest term's sections (they meet in a lab), whatever their credits. */
  labs?: string[];
}

export interface CreditChange { code: string; title: string; from: number; to: number; note?: string }

/**
 * Checklist courses whose current credits differ from what the checklist says. Covers three places:
 * required courses, their alternates, and pool courses that no longer give the credits the slot asks for
 * (a 4-credit science lab that is now 3).
 */
export function creditChanges(cat: Catalog, current: Record<string, number>): CreditChange[] {
  const out: CreditChange[] = [];
  for (const g of cat.groups) {
    if (g.kind === 'all') {
      for (const c of g.courses) {
        const now = current[c.code];
        if (now !== undefined && now !== c.credits) out.push({ code: c.code, title: c.title, from: c.credits, to: now });
        // An alternative that replaced a course no longer offered isn't a credit change of the original.
        const alt = c.alt ? current[c.alt] : undefined;
        if (c.alt && alt !== undefined && alt !== c.credits) out.push({ code: c.alt, title: `Alternative to ${c.code}`, from: c.credits, to: alt });
      }
    } else {
      for (const [code, title] of Object.entries(g.eligible ?? {})) {
        const now = current[code];
        if (now !== undefined && now < g.credits) out.push({ code, title, from: g.credits, to: now, note: `${g.label} asks for ${g.credits} credits on this checklist` });
      }
    }
  }
  return out;
}

export const dept = (c: string) => c.split(' ')[0]!;
export const level = (c: string) => parseInt(c.split(' ')[1] ?? '0', 10);
const DEFAULT_COURSE_CREDITS = 3;

/** Every code that satisfies a named course: its own, then the accepted ones. */
export const codesOf = (c: Pick<CatCourse, 'code' | 'alt' | 'alts'>): string[] => [c.code, ...(c.alt ? [c.alt] : []), ...(c.alts ?? [])];

/** Whether a course may fill a pool's slot. */
export function accepts(g: Pick<PoolGroup, 'depts' | 'courses' | 'plus' | 'minLevel'>, code: string): boolean {
  if (g.plus?.includes(code)) return true;
  if (g.courses?.length ? !g.courses.includes(code) : !g.depts.includes(dept(code))) return false;
  return !g.minLevel || level(code) >= g.minLevel;
}

/**
 * Whether a course fills an open slot of a pool. Beyond `accepts`, the general education labs up to 2025/26 want a lab
 * course, and two of them from different departments: `used` holds those already counted.
 */
export function fitsOpen(g: PoolGroup, c: { code: string; credits?: number; lab?: boolean }, used?: Set<string>): boolean {
  if (!accepts(g, c.code)) return false;
  if (!g.shared) return true;
  if (g.lab && !(c.lab || (c.credits ?? 4) >= 4 || level(c.code) < 200)) return false;
  return !g.distinct || !used?.has(dept(c.code));
}

/** What fits a slot: a list of departments, or a test. */
type Fits = string[] | ((code: string) => boolean);

/** Maximum bipartite matching (Kuhn). Returns, for each slot, the index of its candidate or -1. */
export function matchSlots(slots: Fits[], cands: string[]): number[] {
  const fits = (s: Fits, c: string) => (typeof s === 'function' ? s(c) : s.includes(dept(c)));
  const owner: number[] = cands.map(() => -1);
  const tryFor = (s: number, seen: boolean[]): boolean => {
    for (let c = 0; c < cands.length; c++) {
      if (seen[c] || !fits(slots[s]!, cands[c]!)) continue;
      seen[c] = true;
      if (owner[c] === -1 || tryFor(owner[c]!, seen)) { owner[c] = s; return true; }
    }
    return false;
  };
  slots.forEach((_, s) => tryFor(s, cands.map(() => false)));
  const out = slots.map(() => -1);
  owner.forEach((s, c) => { if (s >= 0) out[s] = c; });
  return out;
}

/** Every code a fixed requirement claims, including alternates. These never fill a pool slot. */
export function fixedCodes(cat: Catalog, premed = false): Set<string> {
  const out = new Set<string>(cat.poolExclude);
  for (const g of cat.groups) if (g.kind === 'all') for (const c of g.courses) for (const x of codesOf(c)) out.add(x);
  if (premed) for (const c of cat.deficiency) out.add(c.code);
  return out;
}

/** What may fill a slot, in a few words: "BIOL · CHEM", "PSYC, 300 and above", or the listed codes. */
export function slotHint(g: PoolGroup): string {
  const above = g.minLevel ? `, ${g.minLevel} and above` : '';
  if (!g.courses?.length) return g.depts.join(' · ') + above;
  const depts = [...new Set(g.courses.map(dept))];
  return g.courses.length <= 4 ? g.courses.join(' · ') : `${depts.length > 3 ? `${depts.slice(0, 3).join(' · ')} and others` : depts.join(' · ')}, ${g.courses.length} to choose from`;
}

export function audit(tr: { rows: Row[] }, cat: Catalog, as: Assumptions, opts: AuditOptions = {}): Result {
  const rows = tr.rows.filter((r) => !r.rep && r.code);
  // Some internships carry no credit but still have to be passed.
  const nothing = new Set(cat.groups.flatMap((g) => (g.kind === 'all' ? g.courses.filter((c) => c.credits === 0).flatMap(codesOf) : [])));
  const done: Record<string, Row> = {};
  const ip: Record<string, Row> = {};
  for (const r of rows) {
    if (r.ip) ip[r.code] = r;
    else if (r.ern > 0 || (nothing.has(r.code) && r.grade && !NO_CREDIT.has(r.grade))) done[r.code] = r;
  }
  const tc = opts.termCredits ?? {};
  const crOf = (c: string, other = DEFAULT_COURSE_CREDITS) => tc[c] ?? opts.courseCredits?.[c] ?? other;
  // A retake in progress of a passed course adds nothing new: the new grade replaces the old one.
  const retakes = Object.keys(ip).filter((c) => done[c]).map((c) => ({
    code: c, title: ip[c]!.title, term: ip[c]!.term, replaces: done[c]!.grade, credits: tc[c] ?? done[c]!.ern,
  }));
  for (const r of retakes) delete ip[r.code];
  const retaking = new Map(retakes.map((r) => [r.code, r]));
  const labSet = new Set([...cat.labCodes, ...rows.filter((r) => r.lab).map((r) => r.code), ...(opts.labs ?? [])]);
  const exempt = new Set(as.exempt.filter((c) => cat.exemptible.includes(c)));
  const fixed = fixedCodes(cat, as.premed);

  const retakeNote = (c: string) => {
    const r = retaking.get(c);
    return r ? `Retaking in ${termLabel(r.term)}, +0 cr` : '';
  };

  const lines: Line[] = [];
  // A prerequisite is also met by whatever its own requirement accepts instead (WRCM 101, taken as ENGL 106).
  const same = new Map<string, string[]>();
  for (const g of cat.groups) if (g.kind === 'all') for (const c of g.courses) { const all = codesOf(c); if (all.length > 1) for (const x of all) same.set(x, all); }
  const prereqOf = (p: string): Line['prereq'][number] => {
    const any = p.split('/');
    const all = [...new Set(any.flatMap((c) => same.get(c) ?? [c]))];
    const met = all.find((c) => done[c]) ?? all.find((c) => ip[c]);
    return { code: met ?? any.join(' or '), state: met ? (done[met] ? 'done' : 'ip') : 'missing', any: all };
  };

  const claimed = new Set<string>();
  /** The code on the transcript that filled a line, when it isn't the line's own. */
  const via = new Map<string, string>();
  const named = new Set(cat.groups.flatMap((g) => (g.kind === 'all' ? g.courses.map((c) => c.code) : [])));
  const fixedLine = (c: CatCourse, group: string): Line => {
    const all = codesOf(c);
    const base = {
      key: `${group}:${c.code}`, group, code: c.code, title: c.title, slot: false,
      prereq: (c.prereq ?? []).map(prereqOf), lab: labSet.has(c.code),
      ...(all.length > 1 ? { alts: all.slice(1) } : {}),
    };
    // A code shared by two requirements (MBIO 313 is printed for two courses) ticks one of them, its own first.
    const open = (x: string) => !claimed.has(x) && (x === c.code || !named.has(x));
    const dCode = all.find((x) => done[x] && open(x));
    const pCode = all.find((x) => ip[x] && open(x));
    const mine = dCode ?? pCode;
    if (mine) { claimed.add(mine); via.set(base.key, mine); }
    const viaAlt = dCode && dCode !== c.code ? dCode : undefined;
    // Credits today: the course itself, else the alternative that is offered in its place.
    const t = tc[c.code] ?? all.slice(1).map((x) => tc[x]).find((x) => x !== undefined);
    const changed = t !== undefined && t !== c.credits ? `${c.credits} cr in the ${cat.catalogYear} checklist` : '';
    const d = dCode ? done[dCode] : undefined;
    const p = !d && pCode ? ip[pCode] : undefined;
    if (d) {
      const now = tc[d.code];
      const taken = now !== undefined && now !== d.ern ? `Counted at ${d.ern} cr, ${now} cr now` : '';
      return { ...base, credits: d.ern, state: 'done', grade: d.grade, term: d.term, basis: 'transcript', readiness: 'ready',
        evidence: [viaAlt ? `Taken as ${viaAlt}` : '', taken, retakeNote(d.code)].filter(Boolean).join(' · ') };
    }
    if (p) {
      // In-progress rows carry no credits on the transcript yet.
      return { ...base, credits: tc[p.code] ?? c.credits, state: 'ip', grade: '', term: p.term, basis: 'transcript', readiness: 'ready',
        evidence: [p.code !== c.code ? `Taking as ${p.code}` : '', changed].filter(Boolean).join(' · ') };
    }
    if (exempt.has(c.code)) {
      return { ...base, credits: 0, state: 'exempt', grade: '', term: '', basis: 'assumption', readiness: 'ready', evidence: 'Exempt' };
    }
    return { ...base, credits: t ?? c.credits, state: 'missing', grade: '', term: '', basis: t !== undefined ? 'term' : 'catalog',
      readiness: 'ready', evidence: changed };
  };

  let exemptExtra = 0;
  for (const g of cat.groups) {
    if (g.kind !== 'all') continue;
    for (const c of g.courses) {
      const l = fixedLine(c, g.id);
      if (l.state === 'exempt') exemptExtra++;
      lines.push(l);
    }
  }
  if (as.premed) for (const c of cat.deficiency) lines.push(fixedLine(c, 'deficiency'));

  // Pools: every pool slot competes for the same taken courses, matched so one course fills one slot.
  const pools = cat.groups.filter((g): g is PoolGroup => g.kind === 'pool');
  const own = pools.filter((g) => !g.shared);
  const taken = [...Object.keys(done), ...Object.keys(ip)].filter((c) => !fixed.has(c));
  taken.sort((a, b) => (done[a] ? 0 : 1) - (done[b] ? 0 : 1) || a.localeCompare(b));
  const worth = (c: string) => (done[c] ? done[c]!.ern : crOf(c));
  // A pool counted in credits has no fixed number of slots: grow or shrink it until its courses just reach the total.
  const count = new Map(own.map((g) => [g.id, g.creditsNeed !== undefined ? Math.ceil(g.creditsNeed / DEFAULT_COURSE_CREDITS)
    : g.need + (g.id === cat.policy.exemptionReplacement ? exemptExtra : 0)]));
  let filled = new Map<string, string[]>();
  // A size that once came up short is never gone back to, or courses of 3 and 4 credits could make it swing for ever.
  const atLeast = new Map<string, number>();
  for (let round = 0; round < 40; round++) {
    const slots = own.flatMap((g) => Array.from({ length: count.get(g.id)! }, () => g));
    const m = matchSlots(slots.map((g) => (c: string) => accepts(g, c)), taken);
    filled = new Map(own.map((g) => [g.id, []]));
    slots.forEach((g, i) => { if (m[i]! >= 0) filled.get(g.id)!.push(taken[m[i]!]!); });
    let changed = false;
    for (const g of own) {
      if (g.creditsNeed === undefined) continue;
      const got = filled.get(g.id)!;
      const sum = got.reduce((a, c) => a + worth(c), 0);
      const n = count.get(g.id)!;
      if (got.length > Math.max(1, atLeast.get(g.id) ?? 1) && sum - Math.min(...got.map(worth)) >= g.creditsNeed) { count.set(g.id, got.length - 1); changed = true; }
      else if (sum < g.creditsNeed && got.length === n && taken.length > n) { count.set(g.id, n + 1); atLeast.set(g.id, n + 1); changed = true; }
    }
    if (!changed) break;
  }
  const used = new Set<string>();
  const takenLine = (g: PoolGroup, n: number, code: string): Line => {
    const d = done[code];
    const r = (d ?? ip[code])!;
    return { key: `${g.id}:${n}`, group: g.id, prereq: [], readiness: 'ready', depts: g.depts, pool: g, code, title: r.title, slot: false, lab: !!g.lab || r.lab,
      credits: d ? d.ern : crOf(code, g.credits), state: d ? 'done' : 'ip', grade: d ? d.grade : '', term: r.term,
      basis: 'transcript', evidence: [d && tc[code] !== undefined && tc[code] !== d.ern ? `Counted at ${d.ern} cr, ${tc[code]} cr now` : '', d ? retakeNote(code) : ''].filter(Boolean).join(' · ') };
  };
  const openLine = (g: PoolGroup, n: number, credits: number): Line => ({
    key: `${g.id}:${n}`, group: g.id, prereq: [], readiness: 'ready', depts: g.depts, pool: g, code: g.slotLabel, title: '', slot: true, lab: !!g.lab,
    credits, state: 'missing', grade: '', term: '', basis: 'catalog', evidence: slotHint(g),
  });
  for (const g of own) {
    const got = filled.get(g.id)!;
    got.forEach((code, n) => { used.add(code); lines.push(takenLine(g, n, code)); });
    if (g.creditsNeed === undefined) {
      for (let n = got.length; n < count.get(g.id)!; n++) lines.push(openLine(g, n, g.credits));
    } else {
      const rest = g.creditsNeed - got.reduce((a, c) => a + worth(c), 0);
      const n = rest > 0 ? Math.max(1, Math.floor(rest / DEFAULT_COURSE_CREDITS)) : 0;
      for (let i = 0; i < n; i++) lines.push(openLine(g, got.length + i, i < n - 1 ? DEFAULT_COURSE_CREDITS : rest - DEFAULT_COURSE_CREDITS * (n - 1)));
    }
  }

  // Shared pools are filled by the rest of the degree first: a major course counts here too, at no extra credits.
  // Only what nothing else covers is left to take.
  const shared = pools.filter((g) => g.shared);
  if (shared.length) {
    type Cand = { rank: number; code: string; from: Line | null; test: (g: PoolGroup) => boolean };
    const cands: Cand[] = [];
    for (const l of lines) {
      if (l.group === 'ge' || l.group === 'deficiency' || l.state === 'exempt') continue;
      const rank = l.state === 'done' ? 0 : l.state === 'ip' ? 2 : 4;
      if (l.slot) {
        // An elective still to choose covers a slot only if anything that could fill it would.
        const p = l.pool!;
        const options = p.courses?.length ? p.courses : null;
        cands.push({ rank: 5, code: l.code, from: l, test: (g) => !g.lab && (options ? options.every((c) => accepts(g, c)) : p.depts.every((d) => g.depts.includes(d) && !g.courses?.length)) });
      } else {
        // The code it was taken under decides: MATH 105 is a mathematics course even where the major calls it STAT 102.
        const code = via.get(l.key) ?? l.code;
        cands.push({ rank, code, from: l, test: (g) => fitsOpen(g, { code, lab: l.lab, credits: l.credits }) });
      }
    }
    for (const c of taken) if (!used.has(c)) {
      const r = (done[c] ?? ip[c])!;
      cands.push({ rank: done[c] ? 1 : 3, code: c, from: null, test: (g) => fitsOpen(g, { code: c, lab: r.lab || labSet.has(c), credits: worth(c) }) });
    }
    cands.sort((a, b) => a.rank - b.rank);
    const slots = shared.flatMap((g) => Array.from({ length: g.need + (g.id === cat.policy.exemptionReplacement ? exemptExtra : 0) }, (_, n) => ({ g, n })));
    // For "two different departments", only the best course of each department stands.
    const best = new Map<string, Cand>();
    for (const g of shared) if (g.distinct) for (const c of cands) if (!(c.from?.slot) && c.test(g)) { const k = `${g.id} ${dept(c.code)}`; if (!best.has(k)) best.set(k, c); }
    const ok = (g: PoolGroup, c: Cand) => c.test(g) && (!g.distinct || c.from?.slot || best.get(`${g.id} ${dept(c.code)}`) === c);
    // Narrow slots first, so a broad one doesn't take the only course a narrow one could use.
    const order = slots.map((s, i) => ({ i, n: cands.filter((c) => ok(s.g, c)).length })).sort((a, b) => a.n - b.n).map((x) => x.i);
    const m = matchSlots(order.map((i) => (k: string) => ok(slots[i]!.g, cands[+k]!)), cands.map((_, k) => String(k)));
    const at = new Map(order.map((i, j) => [i, m[j]!]));
    slots.forEach(({ g, n }, i) => {
      const c = at.get(i)! >= 0 ? cands[at.get(i)!] : undefined;
      if (!c) { lines.push(openLine(g, n, g.credits)); return; }
      if (!c.from) { used.add(c.code); lines.push(takenLine(g, n, c.code)); return; }
      const l = c.from;
      const where = cat.groups.find((x) => x.id === l.group)?.label ?? 'your major';
      lines.push({ key: `${g.id}:${n}`, group: g.id, prereq: [], readiness: 'ready', depts: g.depts, pool: g, code: l.slot ? l.code : c.code, title: l.title, slot: false, lab: l.lab,
        credits: 0, state: l.state === 'missing' ? 'covered' : l.state, grade: l.grade, term: l.term, basis: l.basis, evidence: `Also counts for ${where.charAt(0).toLowerCase()}${where.slice(1)}` });
    });
  }

  // The second of two alternatives (Counseling and Clinical Psychology) fills nothing, but it was taken.
  const spare = [...Object.keys(done), ...Object.keys(ip)].filter((c) => fixed.has(c) && !claimed.has(c));
  const extra = [...taken.filter((c) => !used.has(c)), ...spare].map((c) => {
    const d = done[c];
    const r = (d ?? ip[c])!;
    return { code: c, title: r.title, state: (d ? 'done' : 'ip') as 'done' | 'ip', grade: d?.grade ?? '', term: r.term,
      credits: d ? d.ern : crOf(c) };
  });

  for (const l of lines) {
    if (l.state !== 'missing') continue;
    l.readiness = l.prereq.some((p) => p.state === 'missing') ? 'blocked' : l.prereq.some((p) => p.state === 'ip') ? 'wait' : 'ready';
  }

  // Matches the transcript's own earned total, so repeatable courses taken twice both count.
  const earned = rows.filter((r) => !r.ip).reduce((a, r) => a + r.ern, 0);
  const ipCredits = lines.filter((l) => l.state === 'ip').reduce((a, l) => a + l.credits, 0)
    + extra.filter((e) => e.state === 'ip').reduce((a, e) => a + e.credits, 0);
  const missing = lines.filter((l) => l.state === 'missing');
  const reqCredits = missing.reduce((a, l) => a + l.credits, 0);
  const target = (as.totalCredits ?? cat.totalCredits) + (as.premed ? cat.premedExtra : 0);
  const free = Math.max(0, target - earned - ipCredits - reqCredits);
  const need = reqCredits + free;

  const codesWithIp = [...Object.keys(done), ...Object.keys(ip)];
  const upper = {
    done: Object.keys(done).filter((c) => level(c) >= cat.upper.level).length,
    withIp: codesWithIp.filter((c) => level(c) >= cat.upper.level).length,
    min: cat.upper.min,
  };
  const also = (cat.also ?? []).map((a) => {
    const fits = (c: string) => accepts({ depts: a.depts ?? [], courses: a.courses, minLevel: a.minLevel }, c);
    const tally = (cs: string[]) => cs.filter(fits).reduce((n, c) => n + (a.credits !== undefined ? worth(c) : 1), 0);
    return { label: a.label, done: tally(Object.keys(done)), withIp: tally(codesWithIp), need: a.credits ?? a.need ?? 1, unit: (a.credits !== undefined ? 'credits' : 'courses') as 'credits' | 'courses' };
  });
  const tr0 = cat.tracks?.find((t) => t.id === as.track);
  const track = tr0 ? {
    label: tr0.label, need: tr0.need,
    done: tr0.courses.filter((c) => done[c]).length,
    withIp: tr0.courses.filter((c) => done[c] || ip[c]).length,
  } : null;

  const allTerms = sortTerms([...new Set(rows.map((r) => r.term).filter(Boolean))]);
  const reg = allTerms.filter(isRegular);
  const lastReg = reg[reg.length - 1] ?? '';
  const firstYear = allTerms.length ? termYear(allTerms[0]!) : 0;

  // Registered in a term that is still open for registration: what is left might be added to it.
  let open: OpenTerm | null = null;
  const openRows = opts.openTerm && opts.openTerm === allTerms[allTerms.length - 1]
    ? tr.rows.filter((r) => r.ip && !r.rep && r.code && r.term === opts.openTerm) : [];
  if (openRows.length) {
    const p = cat.policy;
    const load = openRows.reduce((a, r) => a + (tc[r.code] ?? (done[r.code]?.ern || crOf(r.code))), 0);
    // A course filling the science lab slot is a lab course, at 4 credits or at 3.
    const labLines = new Set(lines.filter((l) => l.lab && !l.slot).map((l) => l.code));
    const lab = openRows.some((r) => labSet.has(r.code) || labLines.has(r.code)) || missing.some((l) => l.lab);
    const total = load + need;
    const zone = zoneFor(total, p, lab);
    const inOpen = new Set(openRows.map((r) => r.code));
    // A course can't be taken alongside its own prerequisite.
    const waits = missing.find((l) => !l.slot && l.prereq.some((x) => x.state === 'missing' || inOpen.has(x.code)));
    const why = need === 0 ? ''
      : zone === 'over' ? `${load} registered + ${need} left is ${total} credits, over the ${p.maxLoad} limit`
      : zone === 'lab' ? `${total} credits is only allowed with a lab course`
      : waits ? `${waits.code} needs ${waits.prereq.filter((x) => x.state === 'missing' || inOpen.has(x.code)).map((x) => x.code).join(' and ')} first`
      : reg.length < p.minRegularSemesters ? `that would be ${reg.length} regular semesters, the minimum is ${p.minRegularSemesters}`
      : '';
    open = { term: opts.openTerm!, load, lab, total, fits: need > 0 && !why, why };
    // Over the load only because of retakes, which add no credits: dropping them would make room.
    const dropping = retakes.filter((x) => x.term === opts.openTerm);
    if (need > 0 && (zone === 'over' || zone === 'lab') && !waits && reg.length >= p.minRegularSemesters && dropping.length) {
      const alt = total - dropping.reduce((a, x) => a + x.credits, 0);
      if (zoneFor(alt, p, lab) !== 'over' && zoneFor(alt, p, lab) !== 'lab') open.swap = { codes: dropping.map((x) => x.code), total: alt };
    }
  }

  const partial: Omit<Result, 'verdict'> = {
    lines, extra, earned, ipCredits, target, reqCredits, free, need, retakes, open,
    stats: stats(tr.rows, cat), upper, also, track, semesters: reg.length,
    currentTerm: allTerms[allTerms.length - 1] ?? '',
    nextTerm: nextRegular(lastReg), firstYear, missing,
    inProgress: Object.values(ip).map((r) => ({ code: r.code, title: r.title })),
  };
  return { ...partial, verdict: decide(partial, cat) };
}

const f2 = (n: number) => n.toFixed(2);

/** Longest run of still-missing courses that each need the one before. */
function chainDepth(missing: Line[]): number {
  const byCode = new Map(missing.filter((l) => !l.slot).flatMap((l) => [l.code, ...(l.alts ?? [])].map((c) => [c, l] as const)));
  const memo = new Map<string, number>();
  const depth = (code: string, seen: Set<string>): number => {
    if (memo.has(code)) return memo.get(code)!;
    const l = byCode.get(code);
    if (!l || seen.has(code)) return 0;
    seen.add(code);
    // Any one of the alternatives will do, so the shortest way through counts.
    const d = 1 + Math.max(0, ...l.prereq.filter((p) => p.state === 'missing').map((p) => {
      const ways = p.any.filter((c) => byCode.has(c)).map((c) => depth(c, seen));
      return ways.length ? Math.min(...ways) : 0;
    }));
    seen.delete(code);
    memo.set(code, d);
    return d;
  };
  return Math.max(missing.length ? 1 : 0, ...[...byCode.keys()].map((c) => depth(c, new Set())));
}

/** "PKST 101", "PKST 101 and 2 free elective credits", or a credit count when the list would be long. */
function leftList(r: Omit<Result, 'verdict'>): string {
  const items = r.missing.map((l) => l.code);
  if (r.free > 0) items.push(`${r.free} free elective credit${r.free === 1 ? '' : 's'}`);
  if (items.length > 3) return `${r.need} more credits`;
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] ?? '';
}

function decide(r: Omit<Result, 'verdict'>, cat: Catalog): Verdict {
  const p = cat.policy;
  const notes: string[] = [];
  const next = termLabel(r.nextTerm);
  const lowCgpa = r.stats.att > 0 && r.stats.cgpa < cat.minCgpa;
  const lowMajor = r.stats.matt > 0 && r.stats.mgpa < cat.minMajorCgpa;

  if (lowCgpa) notes.push(`CGPA ${f2(r.stats.cgpa)} is below the required ${f2(cat.minCgpa)}`);
  if (lowMajor) notes.push(`Major CGPA ${f2(r.stats.mgpa)} is below the required ${f2(cat.minMajorCgpa)}`);
  // Upper-level courses come late by design; the count only matters once two semesters or less are left.
  if (r.upper.withIp < r.upper.min && r.need <= 2 * p.regularLoad) notes.push(`${r.upper.withIp} of ${r.upper.min} required ${cat.upper.level}+ level courses`);
  for (const a of r.also) if (a.withIp < a.need && r.need <= 2 * p.regularLoad) notes.push(`${a.withIp} of ${a.need} ${a.unit === 'credits' ? 'credits: ' : ''}${a.label}`);
  if (r.track && r.track.withIp < r.track.need) notes.push(`${r.track.withIp} of ${r.track.need} ${r.track.label} electives`);
  if (r.firstYear && r.nextTerm && termYear(r.nextTerm) - r.firstYear >= p.tenureYears) notes.push(`Near the ${p.tenureYears}-year degree limit`);
  // Not problems, just how the numbers came out. The easy one to miss: a retake fills a timetable slot but not the credit count.
  const facts: string[] = [];
  for (const x of r.retakes) facts.push(`${x.code} in ${termLabel(x.term)} is a retake: it replaces the ${x.replaces} and adds no credits`);

  if (r.need === 0 && r.missing.length) {
    return { status: 'final', headline: `${r.missing.map((l) => l.code).join(' and ')} left`, detail: 'It carries no credits, but the degree needs it.', notes, facts };
  }
  if (r.need === 0) {
    return r.ipCredits > 0
      ? { status: 'clear', headline: 'Nothing left to register', detail: 'Every requirement is done or in progress.', notes, facts }
      : { status: 'clear', headline: 'Requirements complete', detail: 'Every requirement on the checklist is done.', notes, facts };
  }

  // Registered in a term that's still open: what's left may still go into it.
  if (r.open && !lowCgpa && !lowMajor) {
    const o = r.open;
    const label = termLabel(o.term);
    if (o.fits) {
      const petition = o.total > p.regularLoad ? `, with an overload petition for ${o.total} credits` : '';
      return { status: 'final', headline: `${r.need} credits to graduate`, detail: `Add ${leftList(r)} to ${label} and it can be your last semester${petition}.`, notes, facts };
    }
    if (o.swap) {
      const what = `${o.swap.codes.join(' and ')} retake${o.swap.codes.length > 1 ? 's' : ''}`;
      return {
        status: 'final', headline: `${r.need} credits to graduate`,
        detail: `${termLabel(r.nextTerm)} can be your last semester. Or ${label}, if you swap the ${what} for ${leftList(r)}.`,
        notes, facts: [...facts, `${label} with everything: ${o.why}`],
      };
    }
    facts.push(`Can't all go into ${label}: ${o.why}`);
  }

  // Prerequisite chains set a floor: each link needs its own semester.
  if (r.need > p.maxLoad) {
    const work = Math.max(Math.ceil(r.need / p.regularLoad), chainDepth(r.missing));
    // A degree also has a shortest length, however few credits are left.
    const floor = p.minRegularSemesters - r.semesters;
    const terms = Math.max(work, floor);
    return {
      status: 'progress',
      headline: `${r.need} credits left`,
      detail: `At least ${terms} more semester${terms === 1 ? '' : 's'}${floor > work ? `, as the degree takes ${p.minRegularSemesters}` : ` at ${p.regularLoad} credits each`}.`,
      notes, facts,
    };
  }

  const stuck = r.missing.find((l) => !l.slot && l.readiness === 'blocked');
  if (stuck) {
    const pre = stuck.prereq.filter((x) => x.state === 'missing').map((x) => x.code).join(' and ');
    return { status: 'blocked', headline: `${stuck.code} needs ${pre} first`, detail: `A course and its prerequisite can't be taken in the same semester, so ${next} can't be the last.`, notes, facts };
  }
  const termsAfter = r.semesters + 1;
  if (termsAfter < p.minRegularSemesters) {
    return { status: 'blocked', headline: `${r.need} credits left`, detail: `Finishing in ${next} would be ${termsAfter} regular semesters. The minimum is ${p.minRegularSemesters}.`, notes, facts };
  }
  if (lowCgpa || lowMajor) {
    return { status: 'blocked', headline: `${r.need} credits to graduate`, detail: `${lowCgpa ? 'CGPA' : 'Major CGPA'} has to reach ${f2(lowCgpa ? cat.minCgpa : cat.minMajorCgpa)} to graduate.`, notes, facts };
  }
  const needsLab = r.missing.some((l) => l.lab);
  if (r.need > p.regularLoad && r.need === p.maxLoad && p.maxLoadNeedsLab && !needsLab) {
    notes.push(`${p.maxLoad} credits is only allowed with a lab course`);
  }
  return {
    status: 'final',
    headline: `${r.need} credits to graduate`,
    detail: r.need > p.regularLoad ? `${next} can be your last semester with an overload petition.` : `${next} can be your last semester.`,
    notes, facts,
  };
}

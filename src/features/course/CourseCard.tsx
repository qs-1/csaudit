import { ChevronRight } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { chainOf, courseMap, hasSeats, nextRegular, termLabel, type Line, type PoolGroup, type Row } from '@/engine';
import { DaySquares, hasSeatCounts, roleTag, timeLines } from '@/features/planner/CourseSearch';
import { courseInfo, usePath } from '@/features/path/usePath';
import { go } from '@/lib/route';
import { cn, plural } from '@/lib/utils';
import type { Model } from '@/state/model';
import { actions } from '@/state/store';
import { ui, useUI } from '@/state/ui';
import { Button } from '@/ui/button';
import { Code } from '@/ui/card';
import { Select } from '@/ui/controls';
import { Sheet } from '@/ui/sheet';

/** The attempt that counts: a pass, else the one under way, else the latest. */
const attempt = (rows: Row[], codes: string[]) => {
  const mine = rows.filter((r) => codes.includes(r.code) && !r.rep);
  return mine.find((r) => r.ern > 0) ?? mine.find((r) => r.ip) ?? mine[mine.length - 1];
};

/**
 * One course, wherever it was clicked: what it is, what it needs and opens, when it's planned, and its sections next
 * term. `useUI.course` holds a course code, or the key of an elective slot on the path.
 */
export function CourseCard({ m }: { m: Model }) {
  const id = useUI((s) => s.course);
  const slot = id?.includes(':') ? id : null;
  const line = m.result.lines.find((l) => l.key === id || l.code === id || l.alts?.includes(id ?? ''));
  const title = id ? (slot ? line?.code ?? 'Free elective' : id) : '';
  // Going from one course to the next inside the sheet starts at the top, with the keyboard still in it.
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  useLayoutEffect(() => {
    const body = box.current?.parentElement;
    if (id && last.current && body) { body.scrollTop = 0; body.focus({ preventScroll: true }); }
    last.current = id;
  }, [id]);
  return (
    <Sheet open={id !== null} onOpenChange={(o) => { if (!o) ui.course(null); }} title={title} hideTitle>
      <div ref={box}>{id === null ? null : slot ? <Slot m={m} id={slot} line={line} /> : <Course m={m} code={id} line={line} />}</div>
    </Sheet>
  );
}

function MoveTo({ m, itemKey }: { m: Model; itemKey: string }) {
  const path = usePath(m);
  const at = path.terms.find((t) => t.items.some((i) => i.key === itemKey));
  if (!at) return null;
  return (
    <div className="mt-5 flex items-center justify-between gap-4 border-y border-line py-3">
      <span className="text-sm text-fg-2">Planned for</span>
      <Select
        label="Planned for"
        value={at.term}
        onChange={(term) => actions.movePath(itemKey, term)}
        options={[
          ...path.terms.map((t) => ({ value: t.term, label: termLabel(t.term), detail: `${t.credits} credits` })),
          // One further than the path goes, for putting something off.
          ...[nextRegular(path.terms[path.terms.length - 1]!.term)].map((t) => ({ value: t, label: termLabel(t), detail: 'One more semester' })),
        ]}
      />
    </div>
  );
}

function Slot({ m, id, line }: { m: Model; id: string; line?: Line }) {
  const pool: PoolGroup | undefined = line?.pool;
  const group = line?.group ?? 'free';
  const path = usePath(m);
  const item = path.terms.flatMap((t) => t.items).find((i) => i.key === id);
  const offered = Object.keys(m.sections).filter((c) => { const r = m.roles.roleOf(c); return pool ? r.kind === 'slot' && m.roles.fills(c, pool) : r.kind === 'free'; });
  const seats = hasSeatCounts(m.term?.sections ?? []);
  // Ones with a seat first, in course order.
  if (seats) offered.sort((a, b) => Number(m.sections[b]!.some(hasSeats)) - Number(m.sections[a]!.some(hasSeats)) || a.localeCompare(b));
  return (
    <div>
      <p className="pr-10 text-sm text-fg-3">{line?.credits ?? item?.credits ?? 3} credits to choose</p>
      <h2 className="display mt-1 pr-10 text-[24px] leading-tight">{line?.code ?? 'Free elective'}</h2>
      <p className="mt-2 text-md text-fg-2">{pool ? line!.evidence : 'Any course you haven\'t taken.'}</p>
      {m.bare ? null : <MoveTo m={m} itemKey={id} />}
      {m.term ? (
        <div className="mt-6">
          <p className="text-sm text-fg-3">{plural(offered.length, 'course')} in {m.termEntry.label} would count</p>
          {/* A few to look at; the planner has them all, with their times. */}
          {offered.length ? (
            <ul className="mt-1">
              {offered.slice(0, 7).map((c) => {
                const open = !seats || m.sections[c]!.some(hasSeats);
                return (
                  <li key={c}>
                    <button type="button" onClick={() => ui.course(c)} className="-mx-2 flex min-h-11 w-[calc(100%+16px)] items-center gap-3 rounded-lg px-2 text-left transition-colors hover:bg-surface-2">
                      <Code className="w-[84px] shrink-0">{c}</Code>
                      <span className="min-w-0 flex-1 truncate text-sm text-fg-2">{m.sections[c]![0]!.title}</span>
                      {open ? null : <span className="shrink-0 text-xs text-fg-3">Full</span>}
                      <ChevronRight className="size-4 shrink-0 text-fg-3" strokeWidth={1.5} />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {offered.length ? <Button variant="primary" size="lg" className="mt-3 w-full" onClick={() => { ui.course(null); ui.intent({ group }); go('planner'); }}>{offered.length > 7 ? `See all ${offered.length} in the planner` : 'See them in the planner'}</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

function Course({ m, code, line }: { m: Model; code: string; line?: Line }) {
  const map = useMemo(() => courseMap(m.result), [m.result]);
  const path = usePath(m);
  const info = courseInfo(m.bundle)(code);
  const node = map.nodes.find((n) => n.code === (line?.code ?? code));
  const all = line ? [line.code, ...(line.alts ?? [])] : [code];
  const row = attempt(m.transcript.rows, [code]) ?? (line && line.state !== 'missing' ? attempt(m.transcript.rows, all) : undefined);
  const sections = m.sections[code] ?? line?.alts?.map((a) => m.sections[a]).find(Boolean) ?? [];
  const item = path.terms.flatMap((t) => t.items).find((i) => i.codes.includes(code));
  const title = line?.title ?? info?.title ?? sections[0]?.title ?? '';
  const seats = hasSeatCounts(m.term?.sections ?? []);
  const after = node ? chainOf(map, node.code) : null;
  const later = after ? node!.opens.length : 0;
  const needs = line ? line.prereq.map((p) => ({ code: p.code, met: p.state === 'done', ip: p.state === 'ip', open: p.any[0]! })) : (info?.pre ?? []).map((any) => {
    const r = attempt(m.transcript.rows, any);
    return { code: r?.code ?? any.join(' or '), met: !!r && !r.ip && r.ern > 0, ip: !!r?.ip, open: any[0]! };
  });
  const as = row && row.code !== code ? ` as ${row.code}` : '';
  const others = all.filter((c) => c !== code);
  const state = row ? (row.ip ? `In progress${as}, ${termLabel(row.term)}` : `${row.ern > 0 || line?.state === 'done' ? 'Passed' : 'Taken'}${as}${row.grade ? ` with ${row.grade}` : ''}, ${termLabel(row.term)}`) : null;

  return (
    <div>
      <p className="pr-10 text-sm text-fg-3"><Code className="text-fg-2">{code}</Code><span className="mx-1.5">·</span>{line?.credits || info?.credits || sections[0]?.credits || 3} credits</p>
      <h2 className="display mt-1 pr-10 text-[24px] leading-tight">{title}</h2>
      <p className="mt-2 text-md text-fg-2">{state ?? (m.bare ? '' : roleTag(m.roles.roleOf(code)).text)}</p>
      {others.length ? <p className="mt-1 text-sm text-fg-3">Also met by {others.join(' or ')}</p> : null}
      {item && !m.bare ? <MoveTo m={m} itemKey={item.key} /> : null}

      {needs.length ? (
        <section className="mt-6">
          <h3 className="text-sm text-fg-3">Needs first</h3>
          <ul className="mt-1">
            {needs.map((n) => (
              <li key={n.code}>
                <button type="button" onClick={() => ui.course(n.met || n.ip ? n.code : n.open)} className="-mx-2 flex min-h-11 w-[calc(100%+16px)] items-center justify-between gap-3 rounded-lg px-2 text-left transition-colors hover:bg-surface-2">
                  <Code>{n.code}</Code>
                  <span className={cn('text-sm', n.met || n.ip ? 'text-fg-3' : 'text-bad')}>{n.met ? 'Done' : n.ip ? 'In progress' : 'Not taken'}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {node && later ? (
        <section className="mt-6">
          <h3 className="text-sm text-fg-3">Opens</h3>
          <ul className="mt-1">
            {node.opens.map((c) => (
              <li key={c}>
                <button type="button" onClick={() => ui.course(c)} className="-mx-2 flex min-h-11 w-[calc(100%+16px)] items-center gap-3 rounded-lg px-2 text-left transition-colors hover:bg-surface-2">
                  <Code className="w-[84px] shrink-0">{c}</Code>
                  <span className="min-w-0 flex-1 truncate text-sm text-fg-2">{map.nodes.find((n) => n.code === c)?.title}</span>
                  <ChevronRight className="size-4 shrink-0 text-fg-3" strokeWidth={1.5} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {m.term ? (
        <section className="mt-6">
          <h3 className="text-sm text-fg-3">{sections.length ? `${plural(sections.length, 'section')} in ${m.termEntry.label}` : `Not offered in ${m.termEntry.label}`}</h3>
          {sections.length ? (
            <>
              <ul className="mt-2 divide-y divide-line">
                {sections.slice(0, 4).map((s) => (
                  <li key={s.sec} className="flex items-start gap-3 py-3">
                    <span className="num w-5 shrink-0 text-sm font-medium">{s.sec}</span>
                    <span className="min-w-0 flex-1">
                      <DaySquares s={s} />
                      {timeLines(s).map((l) => <span key={l} className="num mt-1.5 block whitespace-pre text-xs text-fg-2">{l}</span>)}
                    </span>
                    <span className="shrink-0 text-right text-xs text-fg-3">
                      <span className="block max-w-[140px] truncate">{s.instructor || 'Staff'}</span>
                      {seats ? <span className={cn('num mt-1 block', !hasSeats(s) && 'text-bad')}>{hasSeats(s) ? `${s.avail}/${s.cap}` : 'Full'}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
              <Button variant="primary" size="lg" className="mt-4 w-full" onClick={() => { const c = sections[0]!.course; ui.course(null); ui.intent({ course: c }); go('planner'); }}>Pick a section</Button>
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

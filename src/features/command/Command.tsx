import fuzzysort from 'fuzzysort';
import { Bell, CalendarRange, FileText, GraduationCap, LayoutGrid, Moon, Printer, Route as RouteIcon, Search, Settings2, SlidersHorizontal, TrendingUp, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { level } from '@/engine';
import { courseInfo } from '@/features/path/usePath';
import { printSummary } from '@/features/print/Print';
import { MAJORS } from '@/data/registry';
import { go } from '@/lib/route';
import { cn } from '@/lib/utils';
import type { Model } from '@/state/model';
import { actions } from '@/state/store';
import { ui, useUI } from '@/state/ui';
import { Sheet } from '@/ui/sheet';

interface Item { id: string; label: string; code?: string; hint?: string; icon?: LucideIcon; run: () => void; key: string; group: 'Go to' | 'Do' | 'Courses' | 'Degrees' }

/** Ctrl K: any screen, course, degree or setting, by typing a bit of its name. */
export function Command({ m }: { m: Model }) {
  const open = useUI((s) => s.command);
  return (
    <Sheet open={open} onOpenChange={ui.command} title="Search" hideTitle side="center" wide tall autoFocus above className="flex flex-col !p-0">
      {open ? <Menu m={m} /> : <div className="h-[420px]" />}
    </Sheet>
  );
}

function Menu({ m }: { m: Model }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = setTimeout(() => input.current?.focus(), 30); return () => clearTimeout(t); }, []);

  const items = useMemo((): Item[] => {
    const nav = (label: string, icon: LucideIcon, route: Parameters<typeof go>[0], words = ''): Item => ({ id: `go:${route}`, label, icon, group: 'Go to', key: `${label} ${words}`, run: () => go(route) });
    const act = (label: string, icon: LucideIcon, run: () => void, words = ''): Item => ({ id: `do:${label}`, label, icon, group: 'Do', key: `${label} ${words}`, run });
    const info = courseInfo(m.bundle);
    const lines = new Map(m.result.lines.map((l) => [l.code, l]));
    const codes = [...new Set([...m.result.lines.filter((l) => !l.slot).map((l) => l.code), ...Object.keys(m.sections), ...Object.keys(m.bundle?.courses ?? {})])];
    return [
      ...(m.bare ? [] : [nav('Overview', LayoutGrid, 'overview', 'home credits audit'), nav('Path', RouteIcon, 'path', 'roadmap graduation semesters prerequisites map')]),
      nav('Planner', CalendarRange, 'planner', 'timetable schedule sections'),
      nav('Seats', Bell, 'seats', 'alerts full watch'),
      ...(m.bare ? [] : [nav('GPA', TrendingUp, 'gpa', 'cgpa grades target retake'), nav('Transcript', FileText, 'transcript', 'courses grades')]),
      nav('Degrees', GraduationCap, 'degrees', 'majors minors what if switch compare'),
      ...(m.bare ? [act('Add transcript', FileText, actions.addTranscript)] : [
        act('Degree options', SlidersHorizontal, () => { go('overview'); ui.degree(true); }, 'major batch exemptions specialization catalog'),
        act('Print for your advisor', Printer, printSummary, 'pdf export summary'),
      ]),
      act('Switch between light and dark', Moon, () => actions.theme(document.documentElement.classList.contains('dark') ? 'light' : 'dark'), 'theme mode appearance'),
      act('Settings', Settings2, () => ui.settings(true), 'colours palette theme'),
      ...codes.sort().map((c): Item => {
        const l = lines.get(c);
        const title = l?.title || info(c)?.title || m.sections[c]?.[0]?.title || '';
        const n = m.sections[c]?.length ?? 0;
        return { id: c, code: c, label: title, group: 'Courses', key: `${c} ${c.replace(' ', '')} ${title}`, hint: l?.state === 'done' ? l.grade || 'Done' : n ? `${n} sec` : '', run: () => ui.course(c) };
      }),
      ...MAJORS.map((x): Item => ({ id: `major:${x.id}`, label: x.program, group: 'Degrees', key: `${x.program} major degree`, run: () => go('degrees', x.id) })),
    ];
  }, [m]);

  const shown = useMemo(() => {
    const nq = q.trim().replace(/([a-z])(\d)/gi, '$1 $2');
    if (!nq) return items.filter((i) => i.group === 'Go to' || i.group === 'Do');
    const word = nq.toUpperCase();
    // A department on its own lists its courses in order, undergraduate first; a code or a name goes by closeness.
    const dept = items.filter((i) => i.code?.startsWith(`${word} `));
    const found = fuzzysort.go(nq, items, { key: 'key', threshold: 0.35, limit: 40 }).map((r) => r.obj);
    const named = found.filter((i) => i.group === 'Degrees' && i.label.toUpperCase().startsWith(word));
    const hits = [...new Set([...named, ...dept.filter((i) => level(i.code!) < 500), ...found, ...dept])];
    // Best match first, but its neighbours of the same kind stay together.
    const order = [...new Set(hits.map((h) => h.group))];
    return order.flatMap((g) => hits.filter((h) => h.group === g).slice(0, g === 'Courses' ? 12 : 6));
  }, [q, items]);
  useEffect(() => { setAt(0); list.current?.scrollTo({ top: 0 }); }, [q]);
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const run = (i?: Item) => { if (!i) return; ui.command(false); i.run(); };
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setAt((x) => Math.min(shown.length - 1, x + 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((x) => Math.max(0, x - 1)); }
        else if (e.key === 'Enter') { e.preventDefault(); run(shown[at]); }
      }}
    >
      <label className="flex shrink-0 items-center gap-3 border-b border-line px-5 md:px-6 md:pr-14">
        <Search className="size-[18px] shrink-0 text-fg-3" strokeWidth={1.5} />
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Course, screen or degree"
          aria-label="Search everything"
          role="combobox"
          aria-expanded="true"
          aria-controls="command-list"
          aria-activedescendant={shown[at] ? `cmd-${at}` : undefined}
          autoComplete="off"
          spellCheck={false}
          className="h-14 w-full bg-transparent text-[16px] text-fg outline-none placeholder:text-fg-3 focus-visible:outline-none"
        />
      </label>
      <div ref={list} id="command-list" role="listbox" aria-label="Results" className="min-h-0 overflow-y-auto overscroll-contain p-2 md:h-[362px]">
        {shown.length ? shown.map((i, k) => (
          <div key={i.id}>
            {k === 0 || shown[k - 1]!.group !== i.group ? <p className="px-3 pb-1 pt-3 text-sm text-fg-3 first:pt-2">{i.group}</p> : null}
            <button
              type="button"
              id={`cmd-${k}`}
              data-i={k}
              role="option"
              aria-selected={k === at}
              tabIndex={-1}
              onPointerMove={() => setAt(k)}
              onClick={() => run(i)}
              className={cn('flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-base', k === at && 'bg-surface-2')}
            >
              {i.icon ? <i.icon className="size-[18px] shrink-0 text-fg-3" strokeWidth={1.5} /> : null}
              {i.code ? <span className="num w-[84px] shrink-0 text-sm">{i.code}</span> : null}
              <span className={cn('min-w-0 flex-1 truncate', i.code && 'text-fg-2')}>{i.label}</span>
              {i.hint ? <span className="num shrink-0 text-xs text-fg-3">{i.hint}</span> : null}
            </button>
          </div>
        )) : <p className="py-14 text-center text-sm text-fg-3">Nothing called "{q}"</p>}
      </div>
    </div>
  );
}

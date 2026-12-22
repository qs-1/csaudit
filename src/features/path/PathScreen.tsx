import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ScreenHeader } from '@/app/Shell';
import { termLabel } from '@/engine';
import { useIsMobile } from '@/lib/hooks';
import { blockStyle, FAMILIES, familiesIn, familyOf, type Family } from '@/lib/families';
import { go } from '@/lib/route';
import { cn, plural } from '@/lib/utils';
import { useModel, type Model } from '@/state/model';
import { actions, useStore } from '@/state/store';
import { ui } from '@/state/ui';
import { Card } from '@/ui/card';
import { Segmented, Stepper } from '@/ui/controls';
import { PrereqMap } from './CourseMap';
import { Ruler } from './Ruler';
import { lastTerm, rulerTerms, usePath, type RulerBlock, type RulerTerm } from './usePath';

type View = 'terms' | 'map';

export function PathScreen() {
  const m = useModel();
  const [view, setView] = useState<View>('terms');
  if (!m) return null;
  return (
    <>
      <ScreenHeader
        eyebrow={`${m.catalog.program} · Batch ${m.catalog.batch}`}
        title="Path"
        actions={<ViewSwitch view={view} onChange={setView} />}
        mobileActions={<ViewSwitch view={view} onChange={setView} />}
      />
      {view === 'terms' ? <Terms m={m} /> : (
        <Card className="px-5 pb-6 pt-6 md:px-6">
          <h2 className="display text-[19px] leading-7 md:text-[21px]">What opens what</h2>
          <PrereqMap result={m.result} className="mt-1" />
        </Card>
      )}
    </>
  );
}

const ViewSwitch = ({ view, onChange }: { view: View; onChange: (v: View) => void }) => (
  <Segmented<View> label="View" value={view} onChange={onChange} options={[{ value: 'terms', label: 'Terms' }, { value: 'map', label: 'Map' }]} />
);

function Terms({ m }: { m: Model }) {
  const mobile = useIsMobile();
  const path = usePath(m);
  const pins = useStore((s) => s.path.pins);
  const custom = useStore((s) => s.path.load);
  const [focus, setFocus] = useState<Family | null>(null);
  const terms = useMemo(() => rulerTerms(m.transcript.rows, m.result, path), [m.transcript, m.result, path]);
  const moved = Object.keys(pins).filter((k) => path.terms.some((t) => t.items.some((i) => i.key === k))).length;
  const end = lastTerm(path);
  const left = path.terms.length;
  const pol = m.catalog.policy;

  const open = (b: RulerBlock) => {
    if (b.slot) ui.course(b.key);
    else ui.course(b.code);
  };
  const move = (key: string, term: string) => {
    const before = pins[key] ?? null;
    actions.movePath(key, term);
    toast(`Moved to ${termLabel(term)}`, { action: { label: 'Undo', onClick: () => actions.movePath(key, before) } });
  };

  return (
    <div className="flex flex-col gap-5 md:gap-6">
      <Card className="px-5 pb-5 pt-6 md:px-8 md:pb-6 md:pt-7">
        <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <h2 className="display text-[24px] leading-tight md:text-[28px]">{end ? `Graduate in ${termLabel(end)}` : 'Nothing left to plan'}</h2>
            <p className="mt-1.5 text-md text-fg-2 md:mt-1">
              {end ? `${plural(left, 'more semester')}, ${m.result.need} credits.` : 'Every requirement is done or in progress.'}
            </p>
          </div>
          {end ? (
            <div className="flex items-center justify-between gap-4 md:justify-end">
              <span className="text-sm text-fg-3">Most credits a term</span>
              <Stepper label="Most credits a term" value={custom ?? pol.regularLoad} min={9} max={pol.maxLoad} onChange={(v) => actions.pathLoad(v === pol.regularLoad ? null : v)} />
            </div>
          ) : null}
        </div>

        <div className="no-scrollbar -mx-5 mt-6 flex gap-1.5 overflow-x-auto px-5 md:mx-0 md:px-0">
          {familiesIn(m.catalog, m.result.free > 0 || m.result.extra.length > 0).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={focus === f}
              onClick={() => setFocus(focus === f ? null : f)}
              className={cn('press inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-surface-2 pl-2.5 pr-3 text-sm transition-colors hover:bg-fg/[0.07]', focus && focus !== f ? 'text-fg-3' : 'text-fg-2')}
            >
              <span aria-hidden className="size-3 rounded-[4px]" style={blockStyle(f, true)} />
              {f === 'elective' && m.catalog.groups.filter((g) => familyOf(g.id) === 'elective').length === 1 ? m.catalog.groups.find((g) => familyOf(g.id) === 'elective')!.label : FAMILIES[f].label}
            </button>
          ))}
        </div>

        {mobile ? <TermList terms={terms} onOpen={open} focus={focus} /> : (
          <Ruler className="mt-5" terms={terms} limit={pol.regularLoad} focus={focus} onOpen={open} onMove={move} />
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-line pt-4 text-sm text-fg-3">
          <span>
            {mobile ? 'Tap a planned course to move it.' : 'Drag a planned course to another term, or click it for more.'}
          </span>
          {!moved && path.terms[0]?.term === m.termEntry.key ? <button type="button" onClick={() => go('planner')} className="text-fg-2 underline decoration-line underline-offset-4 hover:text-fg">Pick {m.termEntry.label} sections</button> : null}
          {moved ? <button type="button" onClick={actions.resetPath} className="text-fg-2 underline decoration-line underline-offset-4 hover:text-fg">Undo {plural(moved, 'move')}</button> : null}
        </div>
      </Card>

      {path.issues.length ? (
        <ul className="-mt-1 flex flex-col gap-1 px-1">
          {path.issues.map((i) => <li key={i.key + i.text} className="text-sm text-bad">{i.term ? `${termLabel(i.term)}: ` : ''}{i.text}</li>)}
        </ul>
      ) : null}
      {end ? (
        <p className="-mt-1 px-1 text-sm text-fg-3">
          A suggestion that keeps prerequisites in order. Sections are only published for {m.termEntry.label}, so check later terms with your advisor.
        </p>
      ) : null}
    </div>
  );
}

/** Phones: terms down the page, finished ones folded away. */
function TermList({ terms, onOpen, focus }: { terms: RulerTerm[]; onOpen: (b: RulerBlock) => void; focus: Family | null }) {
  const past = terms.filter((t) => t.past);
  const rest = terms.filter((t) => !t.past);
  const [open, setOpen] = useState(rest.length === 0);
  return (
    <div className="mt-6 flex flex-col">
      {past.length ? (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-12 items-center justify-between border-t border-line text-left text-base text-fg-2">
          <span>{plural(past.length, 'term')} finished</span>
          <span className="flex items-center gap-2 text-sm text-fg-3"><span className="tnum">{past.reduce((a, t) => a + t.credits, 0)} cr</span><ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} strokeWidth={1.5} /></span>
        </button>
      ) : null}
      {(open ? terms : rest).map((t) => (
        <section key={t.term} className="border-t border-line py-4">
          <h3 className="flex items-baseline justify-between">
            <span className="text-md font-medium">{termLabel(t.term)}</span>
            <span className="tnum text-sm text-fg-3">{t.credits} cr</span>
          </h3>
          <ul className="mt-3 flex flex-col gap-1.5">
            {t.blocks.map((b) => {
              const f = familyOf(b.group);
              return (
                <li key={b.key}>
                  <button type="button" onClick={() => onOpen(b)} className={cn('press flex min-h-11 w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left transition-opacity', focus && focus !== f && 'opacity-25', b.issue && 'ring-[1.5px] ring-inset ring-bad')} style={blockStyle(f, b.state !== 'planned')}>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-sm font-medium', !b.slot && 'num')}>{b.code}</span>
                      {b.title ? <span className="block truncate text-xs opacity-75">{b.title}</span> : null}
                    </span>
                    <span className="num shrink-0 text-xs opacity-75">{b.grade || `${b.credits} cr`}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

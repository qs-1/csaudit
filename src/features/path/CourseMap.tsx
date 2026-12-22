import { Check } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { chainOf, courseMap, type Result } from '@/engine';
import { blockStyle, familyOf } from '@/lib/families';
import { useIsMobile } from '@/lib/hooks';
import { cn, plural } from '@/lib/utils';
import { ui } from '@/state/ui';

const MIN_W = 136, H = 44, GAP_X = 48, GAP_Y = 12;

/**
 * Which courses open which. Everything a course needs is to its left; pointing at one lights up its whole chain, before
 * and after. Solid is done or in progress.
 */
export function PrereqMap({ result, plain, className }: { result: Pick<Result, 'lines'>; plain?: boolean; className?: string }) {
  const map = useMemo(() => courseMap(result), [result]);
  const [hover, setHover] = useState<string | null>(null);
  const [next, setNext] = useState(false);
  // Columns share the card's width, down to a size that still fits a code and most of a title; then it scrolls.
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => { const s = getComputedStyle(el); setRoom(el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)); };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [map]);
  const W = Math.min(210, Math.max(MIN_W, Math.floor((room + GAP_X) / Math.max(1, map.columns)) - GAP_X));
  const still = useReducedMotion();
  const mobile = useIsMobile();
  /** Still to take, with everything they need finished or under way. */
  const ready = useMemo(() => {
    const state = new Map(map.nodes.map((n) => [n.code, n.state]));
    return new Set([...map.nodes.filter((n) => n.state === 'missing' && n.needs.every((c) => state.get(c) !== 'missing')).map((n) => n.code), ...map.loose.filter((l) => l.state === 'missing').map((l) => l.code)]);
  }, [map]);
  const lit = useMemo(() => (hover ? chainOf(map, hover) : null), [map, hover]);
  const chain = lit ?? (next ? ready : null);
  if (!map.nodes.length) return <p className="py-10 text-center text-sm text-fg-3">No course on this checklist needs another one first.</p>;

  const height = map.rows * (H + GAP_Y) - GAP_Y;
  const width = map.columns * (W + GAP_X) - GAP_X;
  const size = Array.from({ length: map.columns }, (_, c) => map.nodes.filter((n) => n.column === c).length);
  const at = (n: { column: number; row: number }) => ({
    x: n.column * (W + GAP_X),
    y: (height - (size[n.column]! * (H + GAP_Y) - GAP_Y)) / 2 + n.row * (H + GAP_Y),
  });
  const by = new Map(map.nodes.map((n) => [n.code, n]));
  const active = hover ? by.get(hover) : null;
  const busiest = [...map.nodes].filter((n) => n.state === 'missing' || plain).map((n) => ({ n, after: chainOf(map, n.code).size - 1 - countBefore(map, n.code) })).sort((a, b) => b.after - a.after)[0];

  return (
    <div className={className}>
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <p className="min-h-[20px] text-sm leading-5 text-fg-3 max-md:min-h-[40px]" aria-live="polite">
        {active ? (
          <><span className="num text-fg">{active.code}</span> {active.title} · {active.needs.length ? `needs ${active.needs.join(' and ')}` : 'needs nothing first'} · {active.opens.length ? `opens ${plural(active.opens.length, 'course')}` : 'opens nothing more'}</>
        ) : busiest && busiest.after > 1 ? (
          <><span className="num text-fg">{busiest.n.code}</span> holds up the most: {plural(busiest.after, 'course')} after it.</>
        ) : `${mobile ? 'Tap' : 'Point at'} a course to see what it needs and what it opens.`}
      </p>
      {!plain && ready.size ? (
        <button
          type="button"
          aria-pressed={next}
          onClick={() => setNext(!next)}
          className={cn('press h-8 shrink-0 self-start whitespace-nowrap rounded-full px-3 text-sm transition-colors', next ? 'bg-fg text-bg' : 'bg-surface-2 text-fg-2 hover:bg-fg/[0.07]')}
        >
          Can take next <span className="tnum opacity-70">{ready.size}</span>
        </button>
      ) : null}
      </div>
      <div ref={box} className="no-scrollbar -mx-5 mt-5 overflow-x-auto px-5 pb-1 md:-mx-6 md:px-6">
        <div className="relative" style={{ width, height }} onPointerLeave={() => setHover(null)}>
          <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
            {map.nodes.flatMap((n) => n.needs.map((p) => {
              const from = by.get(p)!;
              const a = at(from), b = at(n);
              const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2;
              const on = lit?.has(n.code) && lit.has(p);
              const bend = Math.max(28, (x2 - x1) / 2);
              return (
                <motion.path
                  key={`${p}-${n.code}`}
                  d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                  fill="none" strokeWidth={on ? 1.75 : 1.25} strokeLinecap="round"
                  className={cn('transition-[stroke] duration-150', on ? 'stroke-fg' : chain ? 'stroke-fg/[0.06]' : 'stroke-fg/[0.18]')}
                  initial={still ? false : { pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: still ? 0 : n.column * 0.08 }}
                />
              );
            }))}
          </svg>
          {map.nodes.map((n) => {
            const p = at(n);
            const solid = !plain && (n.state === 'done' || n.state === 'ip');
            return (
              <button
                key={n.code}
                type="button"
                onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHover(n.code); }}
                onFocus={() => setHover(n.code)}
                onBlur={() => setHover(null)}
                onClick={() => { setHover(n.code); ui.course(n.code); }}
                aria-label={`${n.code}, ${n.title}${n.needs.length ? `, needs ${n.needs.join(', ')}` : ''}${n.opens.length ? `, opens ${n.opens.join(', ')}` : ''}`}
                className={cn('press absolute flex flex-col justify-center overflow-hidden rounded-[10px] px-3 text-left transition-opacity duration-150', chain && !chain.has(n.code) && 'opacity-25')}
                style={{ left: p.x, top: p.y, width: W, height: H, ...blockStyle(familyOf(n.group), solid) }}
              >
                <span className="flex w-full items-center justify-between gap-1 leading-none">
                  <span className="num text-xs font-medium">{n.code}</span>
                  {!plain && n.state === 'done' ? <Check className="size-3.5 opacity-80" strokeWidth={2.25} aria-hidden /> : null}
                </span>
                <span className="mt-1 w-full truncate text-[11px] leading-[1.3] opacity-80">{n.title}</span>
              </button>
            );
          })}
        </div>
      </div>
      {map.loose.length ? (
        <div className="mt-6 border-t border-line pt-4">
          <p className="text-sm text-fg-3">Any time, in any order</p>
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {map.loose.map((l) => (
              <li key={l.key}>
                <button type="button" onClick={() => ui.course(l.code)} title={l.title} className={cn('press num h-8 rounded-full px-3 text-xs transition-opacity', next && !hover && !ready.has(l.code) && 'opacity-25')} style={blockStyle(familyOf(l.group), !plain && l.state !== 'missing')}>{l.code}</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function countBefore(map: ReturnType<typeof courseMap>, code: string) {
  const by = new Map(map.nodes.map((n) => [n.code, n]));
  const seen = new Set<string>();
  const go = (c: string) => { for (const x of by.get(c)?.needs ?? []) if (!seen.has(x)) { seen.add(x); go(x); } };
  go(code);
  return seen.size;
}

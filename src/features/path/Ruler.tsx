import { motion, useReducedMotion } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { shortTerm, termLabel } from '@/engine';
import { blockStyle, familyOf, type Family } from '@/lib/families';
import { cn, num } from '@/lib/utils';
import type { RulerBlock, RulerTerm } from './usePath';

const EASE = [0.22, 1, 0.36, 1] as const;
const ORDER: Record<Family, number> = { core: 0, elective: 1, supporting: 2, ge: 3, free: 4 };
const stack = (bs: RulerBlock[]) => [...bs].sort((a, b) => ORDER[familyOf(a.group)] - ORDER[familyOf(b.group)] || a.code.localeCompare(b.code));

/**
 * The degree as a ruler of credits, the app's own mark drawn out: one column a term, one block a course, as tall as its
 * credits. Solid is earned or registered, tinted is still a plan.
 */
export function Ruler({ terms, unit = 15, limit, focus, onFocus, onOpen, onMove, className }: {
  terms: RulerTerm[];
  /** Pixels a credit. */
  unit?: number;
  /** Normal load, drawn as a faint line. */
  limit?: number;
  focus?: Family | null;
  onFocus?: (f: Family | null) => void;
  onOpen?: (b: RulerBlock) => void;
  /** Dropping a planned block on a later term. */
  onMove?: (key: string, term: string) => void;
  className?: string;
}) {
  const still = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState<string | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  // A one-credit course still gets a block that can be read and tapped.
  const tall = (b: RulerBlock) => Math.max(b.credits * unit - 3, 24);
  const height = Math.max(((limit ?? 0) + 1) * unit, ...terms.map((t) => t.blocks.reduce((a, b) => a + tall(b) + 3, 0)));
  const first = terms.findIndex((t) => !t.past);
  // Long histories start scrolled to now, with a couple of finished terms in view.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || first < 1) return;
    const col = el.querySelector<HTMLElement>(`[data-col="${first}"]`);
    if (col && el.scrollWidth > el.clientWidth) el.scrollLeft = Math.max(0, col.offsetLeft - col.offsetWidth * 2);
  }, [first, terms.length]);

  return (
    <div ref={box} className={cn('no-scrollbar overflow-x-auto overscroll-x-contain', limit && 'pt-4', className)}>
      <ol className="relative flex w-full gap-1.5" style={{ minWidth: terms.length * 118 - 6 }}>
        {limit ? (
          <li aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-dashed border-fg/20" style={{ bottom: 44 + limit * unit }}>
            <span className="num absolute -top-4 left-0 text-2xs text-fg-3">{limit} cr</span>
          </li>
        ) : null}
        {terms.map((t, i) => {
          const droppable = !!onMove && t.blocks.some((b) => b.state === 'planned');
          return (
            <li
              key={t.term}
              data-col={i}
              className={cn('flex min-w-[112px] flex-1 flex-col rounded-[12px] transition-colors', over === t.term && 'bg-fg/[0.05]')}
              onDragOver={droppable ? (e) => { e.preventDefault(); setOver(t.term); } : undefined}
              onDragLeave={droppable ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); } : undefined}
              onDrop={droppable ? (e) => { e.preventDefault(); setOver(null); if (held && !t.blocks.some((b) => b.key === held)) onMove!(held, t.term); setHeld(null); } : undefined}
            >
              <ul className="flex flex-col justify-end gap-[3px]" style={{ height }}>
                {stack(t.blocks).map((b, k) => {
                  const f = familyOf(b.group);
                  const h = tall(b);
                  const dim = focus && focus !== f;
                  return (
                    <motion.li
                      key={b.key}
                      className="shrink-0"
                      style={{ height: h }}
                      initial={still ? false : { opacity: 0, scaleY: 0.6 }}
                      animate={{ opacity: dim ? 0.22 : 1, scaleY: 1 }}
                      transition={{ duration: 0.4, ease: EASE, delay: still || focus !== undefined && focus !== null ? 0 : Math.min(i * 0.04 + k * 0.015, 0.6) }}
                    >
                      <button
                        type="button"
                        draggable={droppable && b.state === 'planned'}
                        onDragStart={(e) => { setHeld(b.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.code); }}
                        onDragEnd={() => { setHeld(null); setOver(null); }}
                        onClick={() => onOpen?.(b)}
                        onPointerEnter={(e) => { if (e.pointerType === 'mouse') onFocus?.(f); }}
                        onPointerLeave={(e) => { if (e.pointerType === 'mouse') onFocus?.(null); }}
                        aria-label={`${b.code}${b.title ? `, ${b.title}` : ''}, ${b.credits} credits, ${b.state === 'done' ? `done${b.grade ? `, ${b.grade}` : ''}` : b.state === 'ip' ? 'in progress' : 'planned'}, ${termLabel(t.term)}`}
                        className={cn(
                          'press flex size-full min-w-0 flex-col justify-center overflow-hidden rounded-[8px] px-2 text-left leading-none',
                          b.state === 'planned' && droppable && 'cursor-grab active:cursor-grabbing',
                          b.issue && 'ring-[1.5px] ring-inset ring-bad',
                          held === b.key && 'opacity-40',
                        )}
                        style={blockStyle(f, b.state !== 'planned')}
                      >
                        {h >= 20 ? (
                          <span className="flex w-full items-baseline justify-between gap-1">
                            <span className={cn('truncate text-[11px] font-medium', !b.slot && 'num')}>{b.code}</span>
                            {b.grade ? <span className="num shrink-0 text-[10px] opacity-75">{b.grade}</span> : null}
                          </span>
                        ) : null}
                        {h >= 34 && b.title ? <span className="mt-0.5 w-full truncate text-[10.5px] leading-[1.3] opacity-80">{b.title}</span> : null}
                      </button>
                    </motion.li>
                  );
                })}
              </ul>
              <div className="flex h-11 flex-col justify-center px-2">
                <span className={cn('num truncate text-xs', t.past ? 'text-fg-3' : 'font-medium text-fg')}>{shortTerm(t.term)}</span>
                <span className="mt-0.5 truncate text-2xs text-fg-3"><span className="tnum">{t.credits} cr</span>{t.gpa !== undefined ? <span className="tnum"> · {num(t.gpa)}</span> : null}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The same ruler without words, for a card on another screen. */
export function RulerMini({ terms, height = 84 }: { terms: RulerTerm[]; height?: number }) {
  const still = useReducedMotion();
  const top = Math.max(18, ...terms.map((t) => t.credits));
  return (
    <div className="flex items-end gap-1 md:gap-1.5" style={{ height }} aria-hidden>
      {terms.map((t, i) => (
        <motion.div
          key={t.term}
          className="flex min-w-0 flex-1 origin-bottom flex-col justify-end gap-[2px]"
          style={{ height: '100%' }}
          initial={still ? false : { scaleY: 0 }}
          animate={{ scaleY: 1 }}
          transition={{ duration: 0.6, ease: EASE, delay: still ? 0 : i * 0.05 }}
        >
          {stack(t.blocks).map((b) => (
            <span key={b.key} className="w-full shrink-0 rounded-[3px]" style={{ ...blockStyle(familyOf(b.group), b.state !== 'planned'), height: `calc(${(b.credits / top) * 100}% - 2px)` }} />
          ))}
        </motion.div>
      ))}
    </div>
  );
}

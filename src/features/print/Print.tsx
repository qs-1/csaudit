import { useEffect, useMemo } from 'react';
import { flushSync } from 'react-dom';
import { create } from 'zustand';
import { termLabel, type Line } from '@/engine';
import { usePath } from '@/features/path/usePath';
import { num } from '@/lib/utils';
import type { Model } from '@/state/model';

const usePrint = create<{ on: boolean }>()(() => ({ on: false }));

/** Lays out the summary, then opens the browser's print dialog, which can also save it as a PDF. */
export function printSummary() {
  flushSync(() => usePrint.setState({ on: true }));
  requestAnimationFrame(() => window.print());
}

const STATE: Record<Line['state'], string> = { done: 'Done', ip: 'In progress', missing: 'To take', exempt: 'Exempt', covered: 'Covered' };

/**
 * One or two plain pages for an advisor: where the degree stands, every requirement, and the suggested path. Built only
 * when printing, black on white whatever the theme. No name on it: the app never reads one.
 */
export function PrintSummary({ m }: { m: Model }) {
  const on = usePrint((s) => s.on);
  useEffect(() => {
    const before = () => flushSync(() => usePrint.setState({ on: true }));
    const after = () => usePrint.setState({ on: false });
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);
  return on ? <Page m={m} /> : null;
}

/** "COMP 421, 3 × Free elective" */
const listed = (names: string[]) => [...new Set(names)].map((n) => { const k = names.filter((x) => x === n).length; return k > 1 ? `${k} × ${n}` : n; }).join(', ');

function Page({ m }: { m: Model }) {
  const path = usePath(m);
  const r = m.result;
  const c = m.catalog;
  const groups = useMemo(() => c.groups.map((g) => ({ g, lines: r.lines.filter((l) => l.group === g.id) })).filter((x) => x.lines.length), [c, r]);
  const figures: [string, string][] = [
    ['Earned', `${r.earned} of ${r.target}`], ['In progress', String(r.ipCredits)], ['Left', String(r.need)],
    ['CGPA', `${r.stats.att ? num(r.stats.cgpa) : '–'} (min ${num(c.minCgpa)})`], ['Major GPA', `${r.stats.matt ? num(r.stats.mgpa) : '–'} (min ${num(c.minMajorCgpa)})`],
    [`${c.upper.level}+ courses`, `${r.upper.withIp} of ${r.upper.min}`],
  ];
  return (
    <div className="print-page hidden print:block">
      <h1>{c.degree ?? `BS ${c.program}`}{c.variant ? `, ${c.variant.label}` : ''}</h1>
      <p className="sub">Batch {c.batch}, {c.catalogYear} catalog. Printed {new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}. Unofficial: check it against Empower.</p>
      <p className="lead">{r.verdict.headline}. {r.verdict.detail}</p>
      <dl>{figures.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {r.verdict.notes.length ? <ul className="notes">{r.verdict.notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
      <div className="cols">
        {groups.map(({ g, lines }) => (
          <section key={g.id}>
            <h2>{g.label}</h2>
            <table>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key} className={l.state === 'missing' ? 'todo' : ''}>
                    <td className="code">{l.slot ? '' : l.code}</td>
                    <td>{l.slot ? `${l.code} (${l.evidence})` : l.title}</td>
                    <td className="r">{l.state === 'done' ? l.grade || 'Done' : STATE[l.state]}</td>
                    <td className="r">{l.credits || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        {r.extra.length ? (
          <section>
            <h2>Free electives</h2>
            <table><tbody>{r.extra.map((e) => <tr key={e.code}><td className="code">{e.code}</td><td>{e.title}</td><td className="r">{e.state === 'done' ? e.grade : STATE.ip}</td><td className="r">{e.credits}</td></tr>)}</tbody></table>
          </section>
        ) : null}
      </div>
      {path.terms.length ? (
        <section className="path">
          <h2>Suggested path</h2>
          <table>
            <tbody>
              {path.terms.map((t) => <tr key={t.term}><td className="term">{termLabel(t.term)}</td><td>{listed(t.items.map((i) => i.code))}</td><td className="r">{t.credits} cr</td></tr>)}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}

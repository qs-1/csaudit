import { useRef } from 'react';
import { toast } from 'sonner';
import { programId } from '@/data/compose';
import { inYear, loadBundle, MAJORS, majorOf, YEARS } from '@/data/registry';
import type { Catalog } from '@/engine';
import { actions, useStore } from '@/state/store';
import { Select } from '@/ui/controls';

/** Major, specialization and catalog year: the three things that decide which checklist applies. */
export function MajorPicker({ catalog, detect = true }: { catalog: Catalog; detect?: boolean }) {
  const chosen = useStore((s) => s.programId);
  const major = majorOf(catalog);
  const year = catalog.id.slice(-7);
  const entry = MAJORS.find((m) => m.id === major);
  const variants = entry?.years[year]?.variants;
  const inThisYear = MAJORS.filter((m) => m.years[year]);
  // The year first, then the switch: the panel stays put instead of blinking out while it downloads.
  const latest = useRef('');
  const use = async (id: string, y: string) => {
    latest.current = id;
    try { await loadBundle(y); } catch { toast.error(`The ${y.replace('-', '/')} catalog didn't load`, { description: 'Check your connection and pick it again.' }); return; }
    if (latest.current === id) actions.setProgram(id);
  };
  // Settling on the one already worked out keeps exemptions and moved courses.
  const pick = (id: string | null) => { latest.current = ''; if (id === catalog.id) useStore.setState({ programId: id }); else actions.setProgram(id); };
  const row = 'flex min-h-12 items-center justify-between gap-4 py-1.5';
  return (
    <div>
      <Select
        label="Major"
        className="mb-2 w-full"
        value={chosen === null && detect ? '' : major}
        onChange={(v) => pick(v ? programId(v, year) : null)}
        options={[
          ...(detect ? [{ value: '', label: chosen === null ? catalog.program : 'Work it out from my transcript', detail: chosen === null ? 'Worked out from your transcript' : undefined }] : []),
          ...inThisYear.map((m) => ({ value: m.id, label: m.program })),
        ]}
      />
      {variants?.length ? (
        <div className={row}>
          <span className="text-base">Specialization</span>
          <Select
            label="Specialization"
            className="max-w-[60%]"
            value={catalog.variant?.id ?? ''}
            onChange={(v) => pick(programId(major, year, v || undefined))}
            options={[{ value: '', label: entry!.years[year]!.plain ? 'None' : 'Not chosen yet' }, ...variants.map((v) => ({ value: v.id, label: v.label }))]}
          />
        </div>
      ) : null}
      <div className={row}>
        <div>
          <p className="text-base">Catalog</p>
          <p className="text-sm text-fg-3">The year you started, unless you switched</p>
        </div>
        <Select
          label="Catalog year"
          value={year}
          onChange={(y) => { const id = inYear(catalog.id, y); if (id) void use(id, y); }}
          options={[...YEARS].reverse().filter((y) => entry?.years[y]).map((y) => ({ value: y, label: y.replace('-', '/'), detail: `Batch ${parseInt(y, 10) - 1996}` }))}
        />
      </div>
    </div>
  );
}

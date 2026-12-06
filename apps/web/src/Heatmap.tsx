import type { HeatDay } from '@memory-journal/core';

/** Mood heatmap: columns are weeks (Monday first). Days with an entry are buttons. */
export function Heatmap({ days, onOpen, moods }: { days: HeatDay[][]; onOpen: (id: string) => void; moods?: Map<string, number | null> }) {
  return (
    <div className="heatmap" role="group" aria-label="Mood heatmap">
      {days.map((col, i) => (
        <div className="heat-col" key={i}>
          {col.map((d) =>
            d.entryId ? (
              <button key={d.date} type="button" className={`heat-cell lv${d.level}`} aria-label={label(d, moods?.get(d.entryId))} title={label(d, moods?.get(d.entryId))} onClick={() => onOpen(d.entryId!)} />
            ) : (
              <span key={d.date} className={`heat-cell lv${d.level}`} aria-hidden />
            ),
          )}
        </div>
      ))}
    </div>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
};
const label = (d: HeatDay, mood?: number | null) => `${fmtDate(d.date)}${mood != null ? `, mood ${mood}/10` : ''}`;

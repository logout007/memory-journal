import type { HeatDay } from '@memory-journal/core';

/** Mood heatmap: columns are weeks (Monday first). Days with an entry are buttons. */
export function Heatmap({ days, onOpen, moods, counts }: { days: HeatDay[][]; onOpen: (id: string) => void; moods?: Map<string, number | null>; counts?: Map<string, number> }) {
  return (
    <div className="heatmap" role="group" aria-label="Mood heatmap">
      {days.map((col, i) => (
        <div className="heat-col" key={i}>
          {col.map((d) =>
            d.entryId ? (
              <button key={d.date} type="button" className={`heat-cell lv${d.level}`} aria-label={heatLabel(d.date, moods?.get(d.entryId), counts?.get(d.entryId))} title={heatLabel(d.date, moods?.get(d.entryId), counts?.get(d.entryId))} onClick={() => onOpen(d.entryId!)} />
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
/** Tooltip/aria text for a heatmap day: date, then mood and check-in count when there is something to say. */
export const heatLabel = (date: string, mood?: number | null, count?: number) =>
  [fmtDate(date), mood != null ? `mood ${mood}/10` : null, count != null && count > 1 ? `${count} check-ins` : null].filter(Boolean).join(' · ');

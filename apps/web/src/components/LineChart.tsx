// Small single-series line chart in plain SVG (no chart library). Follows the dataviz rules:
// one series per chart (small multiples, never a second y-axis), 2px line, recessive grid,
// crosshair + tooltip on hover/focus, gaps where there is no data, and a table view for screen readers.
import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';

export interface Point {
  t: string;
  value: number | null;
}

const W = 560;
const H = 180;
const PAD = { top: 12, right: 12, bottom: 24, left: 44 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p / 2) * 2 * p;
}

export function LineChart({
  title,
  points,
  format,
  formatTime,
}: {
  title: string;
  points: Point[];
  format: (v: number) => string;
  formatTime: (iso: string) => string;
}) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const values = points.map((p) => p.value).filter((v): v is number => v != null);
  const max = niceMax(Math.max(0, ...values));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;

  // Break the line where values are missing instead of drawing through zero.
  let path = '';
  let pen = false;
  points.forEach((p, i) => {
    if (p.value == null) {
      pen = false;
      return;
    }
    path += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
    pen = true;
  });

  const pick = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - box.left) / box.width) * innerW;
    setHover(Math.max(0, Math.min(points.length - 1, Math.round((rel / innerW) * (points.length - 1)))));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') setHover((h) => Math.min(points.length - 1, (h ?? -1) + 1));
    if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? points.length) - 1));
  };
  const h = hover != null ? points[hover] : undefined;
  const ticks = [0, max / 2, max];
  const labelEvery = Math.max(1, Math.ceil(points.length / 6));

  return (
    <figure className="grid gap-2 rounded-xl border border-line bg-surface p-3">
      <figcaption className="flex items-baseline justify-between gap-2 text-sm">
        <span id={id} className="font-medium">
          {title}
        </span>
        <span className="text-muted tabular-nums" aria-live="polite">
          {h ? `${formatTime(h.t)} · ${h.value == null ? 'no data' : format(h.value)}` : ''}
        </span>
      </figcaption>
      {values.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted">No data in this range</p>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full"
          role="img"
          aria-labelledby={id}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="#e7e5e4" strokeWidth={1} />
              <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end" fontSize={10} fill="#57534e">
                {format(t)}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % labelEvery === 0 ? (
              <text key={p.t} x={x(i)} y={H - 6} textAnchor="middle" fontSize={10} fill="#57534e">
                {formatTime(p.t)}
              </text>
            ) : null,
          )}
          <path d={path} fill="none" stroke="#ea580c" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {h && hover != null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} stroke="#a8a29e" strokeWidth={1} />
              {h.value != null && (
                <circle cx={x(hover)} cy={y(h.value)} r={4} fill="#ea580c" stroke="#ffffff" strokeWidth={2} />
              )}
            </g>
          )}
          <rect
            x={PAD.left}
            y={PAD.top}
            width={innerW}
            height={innerH}
            fill="transparent"
            onPointerMove={pick}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted">Table view</summary>
        <table className="mt-1 w-full tabular-nums">
          <thead>
            <tr>
              <th scope="col" className="text-left">
                Time
              </th>
              <th scope="col" className="text-right">
                {title}
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.t}>
                <td>{formatTime(p.t)}</td>
                <td className="text-right">{p.value == null ? '—' : format(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

import { dateIt, usd } from "../lib/format";

/** Curva dell'equity giornaliera con la linea di partenza tratteggiata. Pochi punti: si mostrano anche i pallini. */
export function EquityChart({ points, baseline, height = 150 }: { points: { date: string; equity: number }[]; baseline: number | null; height?: number }) {
  if (points.length < 2) {
    return <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "var(--text-faint)" }}>La curva compare dalla seconda seduta.</div>;
  }
  const w = 600;
  const h = height;
  const padT = 10;
  const padB = 22;
  const vals = points.map((p) => p.equity);
  const ref = baseline ?? vals[0];
  const min = Math.min(...vals, ref);
  const max = Math.max(...vals, ref);
  const span = max - min || 1;
  const x = (i: number) => (i / (points.length - 1)) * (w - 8) + 4;
  const y = (v: number) => padT + (1 - (v - min) / span) * (h - padT - padB);
  const up = vals[vals.length - 1] >= ref;
  const color = up ? "#15803d" : "#b91c1c";
  const line = points.map((p, i) => `${x(i)},${y(p.equity)}`).join(" ");
  const area = `${x(0)},${y(ref)} ${line} ${x(points.length - 1)},${y(ref)}`;
  const labelIdx = points.length <= 6 ? points.map((_, i) => i) : [0, Math.floor((points.length - 1) / 2), points.length - 1];

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "auto", display: "block", overflow: "visible" }} role="img" aria-label="Andamento dell'equity">
      <polygon points={area} fill={up ? "rgba(21,128,61,0.07)" : "rgba(185,28,28,0.07)"} />
      <line x1={0} x2={w} y1={y(ref)} y2={y(ref)} stroke="#d9d8d2" strokeWidth={1} strokeDasharray="4 4" />
      <polyline points={line} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      {points.length <= 30 &&
        points.map((p, i) => (
          <circle key={p.date} cx={x(i)} cy={y(p.equity)} r={2.8} fill={color}>
            <title>{`${dateIt(p.date)}: ${usd(p.equity)}`}</title>
          </circle>
        ))}
      {labelIdx.map((i) => (
        <text key={i} x={x(i)} y={h - 4} fontSize={10} fill="#8d8a82" fontFamily="IBM Plex Mono, monospace" textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}>
          {dateIt(points[i].date, false)}
        </text>
      ))}
    </svg>
  );
}

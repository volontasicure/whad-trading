import type { ReactNode } from "react";

/** Riquadro numerico in cima alle pagine. */
export function Kpi({ label, value, color = "var(--text-primary)", sub }: { label: string; value: string; color?: string; sub?: ReactNode }) {
  return (
    <div className="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 7, minWidth: 0 }}>
      <div className="mono" style={{ fontSize: 9.5, letterSpacing: "0.11em", color: "var(--text-faint)", whiteSpace: "nowrap" }}>
        {label}
      </div>
      <div className="mono" style={{ fontSize: 24, fontWeight: 500, letterSpacing: "-0.02em", whiteSpace: "nowrap", color }}>
        {value}
      </div>
      {sub != null && <div style={{ fontSize: 11, color: "var(--text-faint)", lineHeight: 1.45 }}>{sub}</div>}
    </div>
  );
}

/** Intestazione di una card: titolo, sottotitolo facoltativo, contenuto a destra. */
export function CardHead({ title, sub, right }: { title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ padding: "15px 18px", borderBottom: "1px solid var(--border-divider)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, flex: "1 1 220px" }}>
        <div style={{ fontSize: 15, fontWeight: 500 }}>{title}</div>
        {sub != null && <div style={{ fontSize: 11.5, color: "var(--text-secondary-2)", lineHeight: 1.45 }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

/** Tabella a griglia con scorrimento orizzontale sotto la larghezza minima (telefono). */
export function GridTable({ cols, minWidth, head, children }: { cols: string; minWidth: number; head: { label: string; right?: boolean }[]; children: ReactNode }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth }}>
        <div style={{ display: "grid", gridTemplateColumns: cols, alignItems: "center", columnGap: 12, padding: "0 18px", height: 34, background: "var(--bg-subtle)", borderBottom: "1px solid var(--border-divider)" }}>
          {head.map((h, i) => (
            <div key={i} className="table-header-cell" style={h.right ? { textAlign: "right" } : undefined}>
              {h.label}
            </div>
          ))}
        </div>
        {children}
      </div>
    </div>
  );
}

export function GridRow({ cols, children, height = 46 }: { cols: string; children: ReactNode; height?: number }) {
  return (
    <div className="row-hover" style={{ display: "grid", gridTemplateColumns: cols, alignItems: "center", columnGap: 12, padding: "0 18px", minHeight: height, borderBottom: "1px solid var(--border-subtle)" }}>
      {children}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div style={{ padding: "20px 18px", fontSize: 12.5, color: "var(--text-faint)", lineHeight: 1.5 }}>{children}</div>;
}

export function Note({ children }: { children: ReactNode }) {
  return <div style={{ padding: "10px 18px 12px", fontSize: 11, color: "var(--text-faint)", lineHeight: 1.5 }}>{children}</div>;
}

/** Badge piccolo (stato). */
export function Tag({ children, tone = "neutral", title }: { children: ReactNode; tone?: "neutral" | "green" | "red" | "amber"; title?: string }) {
  const c = {
    neutral: ["var(--fill-neutral)", "var(--text-faint)"],
    green: ["var(--green-tint)", "var(--green-ink)"],
    red: ["var(--red-tint)", "var(--red-ink)"],
    amber: ["var(--amber-tint)", "var(--amber-ink)"],
  }[tone];
  return (
    <span className="mono" title={title} style={{ fontSize: 9, letterSpacing: "0.08em", padding: "2px 6px", borderRadius: 4, whiteSpace: "nowrap", background: c[0], color: c[1] }}>
      {children}
    </span>
  );
}

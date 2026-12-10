import type { ReactNode } from "react";

interface HeaderProps {
  kicker: string;
  title: string;
  /** Badge accanto al titolo (stato dei dati). */
  badge?: ReactNode;
  stats?: { label: string; value: string }[];
}

export function Header({ kicker, title, badge, stats = [] }: HeaderProps) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "space-between",
        gap: 20,
        flexWrap: "wrap",
        padding: "26px 30px 18px",
        background: "var(--bg-subtle)",
        borderBottom: "1px solid var(--border-divider)",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
        <div className="view-kicker">{kicker}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className="view-title">{title}</div>
          {badge}
        </div>
      </div>
      {stats.length > 0 && (
        <div style={{ display: "flex", alignItems: "stretch", gap: 22, flexWrap: "wrap" }}>
          {stats.map((s) => (
            <div key={s.label} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div className="mono" style={{ fontSize: 9.5, letterSpacing: "0.12em", color: "var(--text-faint)", whiteSpace: "nowrap" }}>
                {s.label}
              </div>
              <div className="mono" style={{ fontSize: 13, whiteSpace: "nowrap" }}>
                {s.value}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

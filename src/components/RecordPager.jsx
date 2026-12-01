// "‹ 1 of 12 ›" — Odoo-style previous/next control for detail popups.
// Moves through the records of the list the popup was opened from, in the
// order shown on screen. Renders nothing when there is no list or only one
// record. Alt+← / Alt+→ also work while the popup is open.
import { useEffect } from "react";

export default function RecordPager({ index, total, onPrev, onNext, dark = false, style }) {
  const hasList = Number.isInteger(index) && index >= 0 && total > 1;

  useEffect(() => {
    if (!hasList) return undefined;
    const onKey = (event) => {
      if (!event.altKey) return;
      if (event.key === "ArrowLeft" && index > 0) { event.preventDefault(); onPrev(); }
      if (event.key === "ArrowRight" && index < total - 1) { event.preventDefault(); onNext(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasList, index, total, onPrev, onNext]);

  if (!hasList) return null;

  const color = dark ? "#ffffff" : "#334155";
  const border = dark ? "1px solid rgba(255,255,255,0.45)" : "1px solid #cbd5e1";
  const background = dark ? "rgba(255,255,255,0.14)" : "#ffffff";
  const button = (label, disabled, onClick, aria) => (
    <button
      type="button"
      onClick={(event) => { event.stopPropagation(); onClick(); }}
      disabled={disabled}
      aria-label={aria}
      title={`${aria} (Alt+${aria === "Previous record" ? "←" : "→"})`}
      style={{
        width: 28, height: 28, display: "inline-flex", alignItems: "center", justifyContent: "center",
        border, background, color, borderRadius: 7, fontSize: 16, fontWeight: 700, lineHeight: 1,
        cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.4 : 1, padding: 0,
      }}
    >
      {label}
    </button>
  );

  return (
    <div
      onClick={(event) => event.stopPropagation()}
      style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "0 0 auto", ...style }}
    >
      {button("‹", index <= 0, onPrev, "Previous record")}
      <span style={{ fontSize: 13, fontWeight: 600, color, whiteSpace: "nowrap", minWidth: 54, textAlign: "center" }}>
        {(index + 1).toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}
      </span>
      {button("›", index >= total - 1, onNext, "Next record")}
    </div>
  );
}

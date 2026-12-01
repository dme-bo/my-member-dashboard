// Searchable member dropdown: type a name or phone number, pick from a styled
// list (name + phone). Arrow keys move, Enter picks, Esc closes.
import { useEffect, useMemo, useRef, useState } from "react";

const MAX_RESULTS = 50;

// Bold the part of `text` that matches `term` (case-insensitive).
function Highlight({ text, term }) {
  if (!term) return text;
  const index = text.toLowerCase().indexOf(term.toLowerCase());
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark style={{ background: "#e6eeb0", color: "inherit", padding: 0, borderRadius: 2 }}>{text.slice(index, index + term.length)}</mark>
      {text.slice(index + term.length)}
    </>
  );
}

export default function MemberSearchSelect({ options = [], onPick, placeholder = "Search member name or phone…", compact = false, ariaLabel = "Search member" }) {
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);
  const listRef = useRef(null);

  const query = term.trim();
  const digits = query.replace(/\D/g, "");
  const results = useMemo(() => {
    if (!query) return [];
    const lower = query.toLowerCase();
    const matches = [];
    for (const option of options) {
      const byName = option.name.toLowerCase().includes(lower);
      const byPhone = digits.length >= 3 && String(option.phone || "").replace(/\D/g, "").includes(digits);
      if (byName || byPhone) {
        matches.push(option);
        if (matches.length >= MAX_RESULTS) break;
      }
    }
    // names that start with the search first
    return matches.sort((a, b) => Number(!a.name.toLowerCase().startsWith(lower)) - Number(!b.name.toLowerCase().startsWith(lower)));
  }, [options, query, digits]);

  // close when clicking outside
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => { if (boxRef.current && !boxRef.current.contains(event.target)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // when the list opens, scroll the popup so the whole list is visible
  const listOpen = open && Boolean(query);
  useEffect(() => {
    if (listOpen) listRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [listOpen]);

  // keep the highlighted row in view
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (option) => {
    onPick(option);
    setTerm("");
    setOpen(false);
  };

  const onKeyDown = (event) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, results.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (event.key === "Enter") { if (open && results[active]) { event.preventDefault(); pick(results[active]); } }
    else if (event.key === "Escape") { if (open) { event.stopPropagation(); setOpen(false); } }
  };

  const pad = compact ? "8px 10px" : "11px 14px";
  return (
    <div ref={boxRef} style={{ position: "relative" }}>
      <div style={{ position: "relative" }}>
        <span aria-hidden="true" style={{ position: "absolute", left: compact ? 9 : 12, top: "50%", transform: "translateY(-50%)", color: "#94a3b8", fontSize: compact ? 12 : 14, pointerEvents: "none" }}>
          🔍
        </span>
        <input
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open && results.length > 0}
          aria-autocomplete="list"
          value={term}
          onChange={(event) => { setTerm(event.target.value); setActive(0); setOpen(true); }}
          onFocus={() => term && setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={options.length ? placeholder : "Loading members…"}
          autoComplete="off"
          style={{
            width: "100%", boxSizing: "border-box", padding: pad, paddingLeft: compact ? 28 : 36,
            borderRadius: compact ? 6 : 8, border: open ? "1px solid #a8b94a" : "1px solid #cbd5e1",
            boxShadow: open ? "0 0 0 3px rgba(194,212,94,0.25)" : "none", outline: "none",
            fontSize: compact ? 12.5 : 14, background: "#fff",
          }}
        />
      </div>
      {open && query && (
        <div
          ref={listRef}
          role="listbox"
          style={{
            position: "absolute", zIndex: 30, left: 0, right: 0, top: "calc(100% + 6px)",
            maxHeight: 280, overflowY: "auto", background: "#fff", border: "1px solid #e2e8f0",
            borderRadius: 10, boxShadow: "0 12px 28px rgba(15,23,42,0.16)", padding: 4,
          }}
        >
          {results.length === 0 ? (
            <div style={{ padding: "12px 14px", fontSize: 13, color: "#94a3b8" }}>No member matches “{query}”.</div>
          ) : (
            <>
              {results.map((option, index) => (
                <div
                  key={option.label}
                  data-index={index}
                  role="option"
                  aria-selected={index === active}
                  onMouseDown={(event) => { event.preventDefault(); pick(option); }}
                  onMouseEnter={() => setActive(index)}
                  style={{
                    display: "flex", alignItems: "center", gap: 10, padding: compact ? "7px 10px" : "9px 12px",
                    borderRadius: 7, cursor: "pointer", background: index === active ? "#f1f6d6" : "transparent",
                  }}
                >
                  <span aria-hidden="true" style={{
                    flex: "0 0 auto", width: compact ? 24 : 30, height: compact ? 24 : 30, borderRadius: "50%",
                    background: "#e6eeb0", color: "#4a5a12", display: "inline-flex", alignItems: "center", justifyContent: "center",
                    fontWeight: 700, fontSize: compact ? 11 : 13,
                  }}>
                    {option.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                    <span style={{ fontWeight: 600, color: "#0f172a", fontSize: compact ? 12.5 : 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      <Highlight text={option.name} term={query} />
                    </span>
                    {option.phone && (
                      <span style={{ fontSize: compact ? 11 : 12, color: "#64748b" }}>
                        <Highlight text={option.phone} term={digits.length >= 3 ? digits : ""} />
                      </span>
                    )}
                  </span>
                </div>
              ))}
              {results.length >= MAX_RESULTS && (
                <div style={{ padding: "8px 12px", fontSize: 12, color: "#94a3b8" }}>Showing first {MAX_RESULTS} matches — type more to narrow down.</div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

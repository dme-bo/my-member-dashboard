// src/components/PlacementFeedbackModal.jsx
// A placed member's feedback about the company they joined, and about BO,
// with every question on one page. Saved feedback opens as a one-page summary
// (also shown right after saving), with a button to edit it.
// Saved at users/{memberId}/placement_feedback/{applicationId} — one per
// placement, so a member who joined two companies has two.
import { useEffect, useRef, useState } from "react";
import { db, doc, getDoc, serverTimestamp, setDoc } from "../firestoreClient";

const OPTIONS = { mode: ["Onsite", "Hybrid", "WFH"], yesno: ["Yes", "No"] };
const RATINGS = [1, 2, 3, 4, 5];

const COMPANY = "About the company";
const BO = "About BO";
const QUESTIONS = [
  { key: "workMode", section: COMPANY, label: "What is the work mode?", type: "mode" },
  { key: "overallRating", section: COMPANY, label: "Overall, how would you rate the company?", type: "rating" },
  { key: "onboardingRating", section: COMPANY, label: "How was the onboarding experience?", type: "rating" },
  { key: "rolePayMatch", section: COMPANY, label: "Do the role and pay match what was offered?", type: "text" },
  { key: "wouldRecommend", section: COMPANY, label: "Would you recommend this company?", type: "yesno" },
  { key: "keyHighlights", section: COMPANY, label: "What are the key highlights?", type: "text", hint: "Anything that stands out, good or bad." },
  { key: "boPlacingRating", section: BO, label: "How would you rate BO in placing you?", type: "rating" },
  { key: "boRecommend", section: BO, label: "Would you recommend BO's service to others?", type: "yesno" },
];

const SECTIONS = [COMPANY, BO].map((title) => ({ title, questions: QUESTIONS.filter((q) => q.section === title) }));

const toForm = (data) => Object.fromEntries(QUESTIONS.map(({ key }) => [key, data?.[key] == null ? "" : String(data[key])]));

const LAYOUT_CSS = `
  .pf-section { margin-bottom: 24px; border: 1px solid #dfe5ec; border-radius: 10px; overflow: hidden; }
  .pf-row { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); border-top: 1px solid #dfe5ec; }
  .pf-row > * { padding: 16px 20px; }
  .pf-head { border-top: 0; background: #f4f7e4; color: #4a5a12; font-size: 15px; font-weight: 700; }
  .pf-head > * { padding: 11px 20px; }
  .pf-head h3 { margin: 0; font-size: 15px; font-weight: 700; color: inherit; }
  .pf-question { display: flex; gap: 8px; align-items: baseline; font-size: 16px; font-weight: 600; line-height: 1.4; color: #1f2937; }
  .pf-number { flex-shrink: 0; min-width: 20px; color: #64748b; }
  .pf-hint { margin-top: 3px; font-size: 13.5px; font-weight: 400; color: #64748b; }
  .pf-answer { border-left: 1px solid #dfe5ec; font-size: 16px; line-height: 1.5; color: #1f2937; }
  @media (max-width: 720px) {
    .pf-row { grid-template-columns: minmax(0, 1fr); }
    .pf-question { padding-bottom: 4px; }
    .pf-answer { border-left: 0; padding-top: 4px; }
    .pf-row:not(.pf-head) .pf-answer { padding-left: 48px; }
    .pf-answer-head { display: none; }
  }
`;

const plainButton = {
  padding: "11px 22px", fontSize: "15px", fontWeight: 600, borderRadius: "var(--radius-sm)",
  border: "1px solid #cbd5e1", background: "#fff", color: "#334155", cursor: "pointer",
};
const mainButton = { padding: "11px 22px", fontSize: "15px" };

export default function PlacementFeedbackModal({ memberId, memberName, placement, onClose, onSaved }) {
  const { applicationId, company, role } = placement;
  const [form, setForm] = useState(null); // null until the saved feedback is read
  const [saved, setSaved] = useState(null); // the answers in the database, or null when there are none
  const [editing, setEditing] = useState(true);
  const bodyRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  // Always start from what is saved now. If that can't be read, the form stays
  // closed: saving a blank form would wipe existing feedback.
  useEffect(() => {
    let cancelled = false;
    getDoc(doc(db, "users", memberId, "placement_feedback", applicationId))
      .then((snapshot) => {
        if (cancelled) return;
        const current = toForm(snapshot.exists() ? snapshot.data() : null);
        setForm(current);
        setSaved(snapshot.exists() ? current : null);
        setEditing(!snapshot.exists());
      })
      .catch((err) => {
        console.error("Error loading placement feedback:", err);
        if (!cancelled) setLoadFailed(true);
      });
    return () => { cancelled = true; };
  }, [memberId, applicationId]);

  // Start at the top when switching between the form and the summary, with the
  // focus inside so Tab and Esc work there.
  const ready = form !== null;
  useEffect(() => {
    if (!ready || !bodyRef.current) return;
    bodyRef.current.scrollTop = 0;
    bodyRef.current.focus();
  }, [editing, ready]);

  // Cancel goes back to the summary when there is one, dropping the changes.
  const cancel = () => {
    if (!saved) return onClose();
    setError("");
    setForm(saved);
    setEditing(false);
  };

  const update = (key, value) => {
    setError("");
    setForm((current) => ({ ...current, [key]: value }));
  };

  const save = async () => {
    const values = Object.fromEntries(
      QUESTIONS.map(({ key, type }) => {
        const value = form[key].trim();
        return [key, type === "rating" ? (value ? Number(value) : null) : value];
      })
    );
    if (!Object.values(values).some(Boolean)) {
      setError("Answer at least one question before saving.");
      return;
    }
    setSaving(true);
    try {
      await setDoc(
        doc(db, "users", memberId, "placement_feedback", applicationId),
        {
          ...values,
          applicationId,
          company: company || "",
          role: role || "",
          updatedAt: serverTimestamp(),
          ...(saved ? {} : { createdAt: serverTimestamp() }),
        },
        { merge: true }
      );
      const current = toForm(values);
      setForm(current);
      setSaved(current);
      setEditing(false);
      onSaved({ id: applicationId, ...values });
    } catch (err) {
      console.error("Error saving placement feedback:", err);
      setError("Couldn't save the feedback. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  // Stars and choice buttons: clicking the selected one again clears it.
  const pick = (key, value) => update(key, form[key] === value ? "" : value);

  const renderStars = ({ key, label }) => {
    const value = Number(form[key]) || 0;
    return (
      <div role="group" aria-label={label} style={{ display: "flex", alignItems: "center", gap: "4px" }}>
        {RATINGS.map((star) => (
          <button
            key={star}
            type="button"
            disabled={saving}
            onClick={() => pick(key, String(star))}
            aria-label={`${star} out of 5`}
            aria-pressed={star === value}
            style={{ border: "none", background: "none", padding: "0 4px", cursor: "pointer", lineHeight: 1, fontSize: "34px", color: star <= value ? "#f59e0b" : "#d1d5db" }}
          >
            ★
          </button>
        ))}
        <span style={{ marginLeft: "10px", fontSize: "14px", fontWeight: 600, color: value ? "#92400e" : "#64748b" }}>
          {value ? `${value} / 5` : "Not rated"}
        </span>
      </div>
    );
  };

  const renderChoices = ({ key, label, type }) => (
    <div role="group" aria-label={label} style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
      {OPTIONS[type].map((option) => {
        const active = form[key] === option;
        return (
          <button
            key={option}
            type="button"
            disabled={saving}
            onClick={() => pick(key, option)}
            aria-pressed={active}
            style={{
              minWidth: "104px", padding: "11px 22px", borderRadius: "8px", fontSize: "15px", cursor: "pointer",
              border: `1px solid ${active ? "#8a9a2f" : "#cbd5e1"}`,
              background: active ? "var(--primary)" : "#fff",
              color: active ? "var(--on-primary)" : "#334155",
              fontWeight: active ? 700 : 500,
            }}
          >
            {option}
          </button>
        );
      })}
    </div>
  );

  const renderInput = (question) => {
    if (question.type === "rating") return renderStars(question);
    if (question.type !== "text") return renderChoices(question);
    return (
      <textarea
        aria-label={question.label}
        value={form[question.key]}
        onChange={(e) => update(question.key, e.target.value)}
        disabled={saving}
        rows={3}
        placeholder="Type the response here…"
        style={{ width: "100%", boxSizing: "border-box", padding: "12px 14px", border: "1px solid #cbd5e1", borderRadius: "8px", fontSize: "15px", lineHeight: 1.5, fontFamily: "inherit", color: "#1f2937", resize: "vertical" }}
      />
    );
  };

  const renderSavedAnswer = ({ key, type }) => {
    const value = saved[key].trim();
    if (!value) return <span style={{ color: "#64748b" }}>No response</span>;
    if (type !== "rating") return <span style={{ fontWeight: type === "text" ? 400 : 600, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{value}</span>;
    const stars = Number(value);
    return (
      <span role="img" aria-label={`${stars} out of 5`} style={{ display: "inline-flex", alignItems: "center", gap: "8px", whiteSpace: "nowrap" }}>
        <span style={{ fontSize: "20px", lineHeight: 1, letterSpacing: "2px" }}>
          {RATINGS.map((star) => <span key={star} style={{ color: star <= stars ? "#f59e0b" : "#d1d5db" }}>★</span>)}
        </span>
        <span style={{ fontWeight: 600, color: "#92400e" }}>{stars} / 5</span>
      </span>
    );
  };

  // One row per question: the question on the left, its answer on the right
  // (stacked on a phone). The same layout for filling in and for viewing.
  const renderSections = (renderAnswer) => SECTIONS.map(({ title, questions }) => (
    <section key={title} className="pf-section">
      <div className="pf-row pf-head">
        <h3>{title}</h3>
        <span className="pf-answer-head" aria-hidden="true">Response</span>
      </div>
      {questions.map((question) => (
        <div key={question.key} className="pf-row">
          <div className="pf-question">
            <span className="pf-number">{QUESTIONS.indexOf(question) + 1}.</span>
            <div>
              {question.label}
              {question.hint && editing && <div className="pf-hint">{question.hint}</div>}
            </div>
          </div>
          <div className="pf-answer">{renderAnswer(question)}</div>
        </div>
      ))}
    </section>
  ));

  return (
    // Clicking outside doesn't close it, so typed feedback isn't lost by accident.
    // Keys stay inside: Alt+arrows would otherwise move the popup behind to another member.
    <div
      className="modal-overlay"
      style={{ zIndex: 1100 }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !saving) onClose();
      }}
    >
      <div className="modal-content" role="dialog" aria-modal="true" aria-label="Placement feedback" style={{ maxWidth: "1100px", width: "95%", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <style>{LAYOUT_CSS}</style>
        <div className="modal-header" style={{ padding: "20px 32px", flexShrink: 0 }}>
          <div>
            <h2>Placement Feedback</h2>
            <div style={{ fontSize: "13px", marginTop: "4px", opacity: 0.9 }}>
              {[memberName, company, role].filter(Boolean).join(" · ")}
            </div>
          </div>
        </div>

        <div ref={bodyRef} tabIndex={-1} className="modal-body" style={{ outline: "none", overflowY: "auto", flex: "1 1 auto", minHeight: 0, padding: "20px 32px 24px" }}>
          {loadFailed ? (
            <p style={{ color: "#b91c1c", margin: 0 }}>Couldn&apos;t load the saved feedback. Close this and try again.</p>
          ) : !form ? (
            <p style={{ color: "#64748b", margin: 0 }}>Loading…</p>
          ) : renderSections(editing ? renderInput : renderSavedAnswer)}
        </div>

        {error && <p role="alert" style={{ margin: 0, padding: "0 32px 14px", color: "#b91c1c", fontSize: "14px" }}>{error}</p>}

        <div className="modal-footer" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px", padding: "16px 32px", flexShrink: 0 }}>
          {form && !editing ? (
            <>
              <button key="edit" type="button" onClick={() => setEditing(true)} style={{ ...plainButton, marginRight: "auto" }}>Edit feedback</button>
              <button key="close" type="button" className="btn-primary" onClick={onClose} style={mainButton}>Close</button>
            </>
          ) : (
            <>
              <button key="cancel" type="button" onClick={cancel} disabled={saving} style={{ ...plainButton, marginRight: "auto" }}>Cancel</button>
              {form && (
                <button key="save" type="button" className="btn-primary" onClick={save} disabled={saving} style={mainButton}>
                  {saving ? "Saving…" : saved ? "Update feedback" : "Save feedback"}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

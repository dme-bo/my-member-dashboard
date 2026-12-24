// src/components/PlacementFeedbackModal.jsx
// A placed member's feedback about the company they joined, and about BO,
// asked one question at a time.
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

const toForm = (data) => Object.fromEntries(QUESTIONS.map(({ key }) => [key, data?.[key] == null ? "" : String(data[key])]));

const plainButton = {
  padding: "11px 22px", fontSize: "15px", fontWeight: 600, borderRadius: "var(--radius-sm)",
  border: "1px solid #cbd5e1", background: "#fff", color: "#334155", cursor: "pointer",
};
const mainButton = { padding: "11px 22px", fontSize: "15px" };

export default function PlacementFeedbackModal({ memberId, memberName, placement, onClose, onSaved }) {
  const { applicationId, company, role } = placement;
  const [form, setForm] = useState(null); // null until the saved feedback is read
  const [step, setStep] = useState(0);
  const questionRef = useRef(null);
  const [exists, setExists] = useState(false);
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
        setExists(snapshot.exists());
        setForm(toForm(snapshot.exists() ? snapshot.data() : null));
      })
      .catch((err) => {
        console.error("Error loading placement feedback:", err);
        if (!cancelled) setLoadFailed(true);
      });
    return () => { cancelled = true; };
  }, [memberId, applicationId]);

  // Move the cursor to the new question, so typing, Tab and Esc work there.
  const ready = form !== null;
  useEffect(() => {
    if (ready) (questionRef.current?.querySelector("textarea") || questionRef.current)?.focus();
  }, [step, ready]);

  const goTo = (index) => {
    setError("");
    setStep(index);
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
          ...(exists ? {} : { createdAt: serverTimestamp() }),
        },
        { merge: true }
      );
      onSaved({ id: applicationId, ...values });
    } catch (err) {
      console.error("Error saving placement feedback:", err);
      setError("Couldn't save the feedback. Please try again.");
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
            style={{ border: "none", background: "none", padding: "0 4px", cursor: "pointer", lineHeight: 1, fontSize: "44px", color: star <= value ? "#f59e0b" : "#d1d5db" }}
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

  const question = QUESTIONS[step];
  const isLast = step === QUESTIONS.length - 1;
  const isAnswered = (key) => Boolean(form?.[key].trim());

  const renderAnswer = () => {
    if (question.type === "rating") return renderStars(question);
    if (question.type !== "text") return renderChoices(question);
    return (
      <textarea
        key={question.key}
        aria-label={question.label}
        value={form[question.key]}
        onChange={(e) => update(question.key, e.target.value)}
        disabled={saving}
        rows={5}
        placeholder="Type the answer here…"
        style={{ width: "100%", boxSizing: "border-box", padding: "12px 14px", border: "1px solid #cbd5e1", borderRadius: "8px", fontSize: "15px", lineHeight: 1.5, fontFamily: "inherit", color: "#1f2937", resize: "vertical" }}
      />
    );
  };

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
      <div className="modal-content" role="dialog" aria-modal="true" aria-label="Placement feedback" style={{ maxWidth: "640px", width: "95%", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div className="modal-header" style={{ padding: "20px 32px", flexShrink: 0 }}>
          <div>
            <h2>Placement Feedback</h2>
            <div style={{ fontSize: "13px", marginTop: "4px", opacity: 0.9 }}>
              {[memberName, company, role].filter(Boolean).join(" · ")}
            </div>
          </div>
        </div>

        <div className="modal-body" style={{ overflowY: "auto", flex: "1 1 auto", minHeight: 0, padding: "20px 32px 24px" }}>
          {loadFailed ? (
            <p style={{ color: "#b91c1c", margin: 0 }}>Couldn&apos;t load the saved feedback. Close this and try again.</p>
          ) : !form ? (
            <p style={{ color: "#64748b", margin: 0 }}>Loading…</p>
          ) : (
            <>
              {/* One bar per question: dark = current, green = answered. Click to jump. */}
              <div style={{ display: "flex", gap: "6px" }}>
                {QUESTIONS.map(({ key, label }, index) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => goTo(index)}
                    disabled={saving}
                    aria-label={`Question ${index + 1}: ${label}${isAnswered(key) ? " (answered)" : ""}`}
                    aria-current={index === step ? "step" : undefined}
                    title={label}
                    style={{ flex: 1, border: "none", background: "none", padding: "8px 0", cursor: "pointer" }}
                  >
                    <span style={{ display: "block", height: "6px", borderRadius: "999px", background: index === step ? "#4a5a12" : isAnswered(key) ? "var(--primary)" : "#e2e8f0" }} />
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", marginTop: "6px", fontSize: "13.5px", color: "#64748b" }}>
                <span>{question.section}</span>
                <span>Question {step + 1} of {QUESTIONS.length}</span>
              </div>

              <div ref={questionRef} tabIndex={-1} style={{ minHeight: "230px", paddingTop: "32px", outline: "none" }}>
                <h3 style={{ margin: 0, fontSize: "21px", fontWeight: 700, lineHeight: 1.35, color: "#1f2937" }}>{question.label}</h3>
                {question.hint && <p style={{ margin: "6px 0 0", fontSize: "14.5px", color: "#64748b" }}>{question.hint}</p>}
                <div style={{ marginTop: "24px" }}>{renderAnswer()}</div>
              </div>
            </>
          )}
        </div>

        {error && <p role="alert" style={{ margin: 0, padding: "0 32px 14px", color: "#b91c1c", fontSize: "14px" }}>{error}</p>}

        <div className="modal-footer" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px", padding: "16px 32px", flexShrink: 0 }}>
          <button type="button" onClick={onClose} disabled={saving} style={{ ...plainButton, marginRight: "auto" }}>Cancel</button>
          {form && step > 0 && (
            <button type="button" onClick={() => goTo(step - 1)} disabled={saving} style={plainButton}>Back</button>
          )}
          {form && !isLast && (
            <button key="next" type="button" className={exists ? undefined : "btn-primary"} onClick={() => goTo(step + 1)} disabled={saving} style={exists ? plainButton : mainButton}>
              {isAnswered(question.key) ? "Next" : "Skip"}
            </button>
          )}
          {/* Saved feedback can be updated from any question. The second click of
              a double-click on Next must not land here and save. */}
          {form && (isLast || exists) && (
            <button key="save" type="button" className="btn-primary" onClick={(e) => { if (e.detail < 2) save(); }} disabled={saving} style={mainButton}>
              {saving ? "Saving…" : exists ? "Update feedback" : "Save feedback"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

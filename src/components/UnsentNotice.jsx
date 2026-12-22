import React from "react";
import { useEnrollment } from "../context/EnrollmentContext";
import { lastSentAt } from "../utils/sentLog";

const HIDDEN_ON = new Set(["done", "waitlist-done", "staff"]);

/** Reminds parents on every step that a filled-in form is not a submitted one. */
export function UnsentNotice() {
  const {
    state,
    currentView,
    navigateTo,
    isWaitlistFlow,
    activeForms,
    completedCount,
    nextStepId,
    formTitle,
    uploadsNotSaved,
    t,
  } = useEnrollment();

  const en = state.data?.enrollment || {};
  const childName = [en.childFirst, en.childLast].map((s) => String(s || "").trim()).filter(Boolean).join(" ");
  const started = childName || completedCount > 0;
  if (!started || HIDDEN_ON.has(currentView)) return null;

  const sentAt = lastSentAt(state, isWaitlistFlow ? "waitlist" : "packet");
  const target = isWaitlistFlow ? "enrollment" : nextStepId || "done";
  const nextForm = activeForms.find((form) => form.id === target);
  const buttonLabel = target === "done" ? "Go to final step" : `Continue: ${nextForm ? formTitle(nextForm) : "next form"}`;

  return (
    <aside className="send-status-banner unsent-notice" aria-label={t("notSubmittedTitle")}>
      <strong>
        {sentAt ? `Already sent on ${sentAt}` : t("notSubmittedTitle")}
        {isWaitlistFlow ? "" : ` · ${completedCount} of ${activeForms.length} steps complete`}
      </strong>
      <p>
        {sentAt
          ? "Any changes since then have not been sent. Finish and send again to update the center."
          : isWaitlistFlow
          ? "The center receives nothing until you finish this form and see “Waitlist form submitted”."
          : "The center receives nothing until you finish every step and press “Confirm and send” on the last page."}
      </p>
      {uploadsNotSaved ? (
        <p className="send-status-reason">
          Your documents are too large to save on this device. Finish and send without closing or refreshing this page,
          or you will need to upload them again.
        </p>
      ) : null}
      {currentView !== target ? (
        <div className="send-status-actions">
          <button type="button" className="btn btn-primary" onClick={() => navigateTo(target)}>
            {buttonLabel}
          </button>
        </div>
      ) : null}
    </aside>
  );
}

export default UnsentNotice;

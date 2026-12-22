import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import FormList from "../components/FormList";
import SendFailedBanner from "../components/SendFailedBanner";
import EnrollmentSubmissionDisclaimer from "../components/EnrollmentSubmissionDisclaimer";
import { downloadPdfBundle, getSubmissionStorageKey } from "../pdf/pdfGenerator";
import { useEnrollment } from "../context/EnrollmentContext";
import { useSubmitEnrollmentEmail } from "../hooks/useSubmitEnrollmentEmail";
import { getNotificationEmail } from "../utils/submitEnrollmentEmail";
import { fireConfettiCelebration } from "../utils/confettiCelebration";


function packetEmailAlreadySent(state) {
  if (!state) return false;
  const key = getSubmissionStorageKey(state, "packet");
  const value = sessionStorage.getItem(key);
  return Boolean(value && value !== "__sending__");
}

export function DoneView() {
  const { state, activeLocation, showToast, t, navigateTo, clearPacket } = useEnrollment();
  const alreadySent = useMemo(() => packetEmailAlreadySent(state), [state]);
  const [userConfirmed, setUserConfirmed] = useState(false);
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [formCleared, setFormCleared] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const sendModalCancelRef = useRef(null);
  const clearedRef = useRef(false);
  const packetSnapshotRef = useRef(null);
  const confettiFiredRef = useRef(false);

  const { status: emailStatus, error: emailError, sentTo, documentCount, submit } = useSubmitEnrollmentEmail({
    type: "packet",
    state,
    location: activeLocation,
    autoSend: false,
  });

  const showCompleteUi =
    formCleared || alreadySent || userConfirmed || emailStatus === "sent" || emailStatus === "skipped";

  const emailDelivered =
    alreadySent || emailStatus === "sent" || emailStatus === "skipped";

  const handleSendFromModal = () => {
    setSendModalOpen(false);
    setUserConfirmed(true);
    submit();
  };

  const handleSendAgain = () => {
    const key = getSubmissionStorageKey(state, "packet");
    sessionStorage.removeItem(key);
    confettiFiredRef.current = false;
    setUserConfirmed(true);
    submit();
  };

  useEffect(() => {
    if (confettiFiredRef.current) return;
    if (!userConfirmed) return;
    if (emailStatus !== "sent" && emailStatus !== "skipped") return;
    confettiFiredRef.current = true;
    const timer = window.setTimeout(() => fireConfettiCelebration(), 0);
    return () => window.clearTimeout(timer);
  }, [emailStatus, userConfirmed]);

  useEffect(() => {
    if (clearedRef.current) return;
    const justSent = emailStatus === "sent";
    const previouslySent = alreadySent && emailStatus !== "sending" && emailStatus !== "error";
    if (!justSent && !previouslySent) return;

    const enNow = state.data?.enrollment || {};
    const name =
      [enNow.childFirst, enNow.childMI, enNow.childLast].filter(Boolean).join(" ").trim() ||
      enNow.childPreferred ||
      "Child";
    clearedRef.current = true;
    packetSnapshotRef.current = { data: state.data, location: activeLocation };
    setReceipt({
      childName: name,
      subject: `Enrollment Packet for ${name}`,
      inbox: sentTo || getNotificationEmail(activeLocation),
    });
    setFormCleared(true);
    // The form is cleared, so a reload cannot resend. Drop the marker so a corrected packet for the
    // same child is really sent instead of being reported as already submitted.
    sessionStorage.removeItem(getSubmissionStorageKey(state, "packet"));
    clearPacket();
  }, [emailStatus, alreadySent, state, activeLocation, sentTo, clearPacket]);

  useEffect(() => {
    if (!sendModalOpen) return undefined;

    const previousFocus = document.activeElement;
    sendModalCancelRef.current?.focus();

    const onKeyDown = (e) => {
      if (e.key === "Escape") setSendModalOpen(false);
    };

    const html = document.documentElement;
    const scrollbarWidth = window.innerWidth - html.clientWidth;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    const prevBodyPadding = document.body.style.paddingRight;

    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      html.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      document.body.style.paddingRight = prevBodyPadding;
      if (previousFocus && typeof previousFocus.focus === "function") {
        previousFocus.focus();
      }
    };
  }, [sendModalOpen]);

  const handleDownloadPdfs = async (which) => {
    const snapshot = packetSnapshotRef.current;
    try {
      await downloadPdfBundle({
        state: snapshot ? { data: snapshot.data, locationId: snapshot.location?.id } : state,
        location: snapshot?.location || activeLocation,
        which,
      });
      showToast(
        which === "financial"
          ? "Financial PDF downloading…"
          : which === "enrollment"
            ? "Enrollment PDF downloading…"
            : "Full packet PDF downloading…"
      );
    } catch (err) {
      console.error(err);
      showToast("PDF generation failed — see console");
    }
  };

  const en = state.data?.enrollment || {};
  const liveChildName =
    [en.childFirst, en.childMI, en.childLast].filter(Boolean).join(" ").trim() ||
    en.childPreferred ||
    "Child";
  const inbox = receipt?.inbox || sentTo || getNotificationEmail(activeLocation);
  const childName = receipt?.childName || liveChildName;
  const subject = receipt?.subject || `Enrollment Packet for ${childName}`;
  const isSubmitting =
    emailStatus === "sending" || (userConfirmed && !emailDelivered && emailStatus !== "error");
  const submitted = emailDelivered || formCleared;
  const sendFailed = !submitted && emailStatus === "error";
  const submittedHeadline = `Your enrollment form has been submitted for ${childName}.`;
  const submittedNote =
    t("formSubmittedNote") ||
    "Angel Learning Center has received your packet. No further action is required unless the center contacts you.";
  const submittingHeadline = t("formSubmittingHeadline") || "Submitting your enrollment form…";
  const submittingNote =
    t("formSubmittingNote") || "Please wait while we send your completed forms to the center.";

  return (
    <section id="view-done" className="view is-active">
      <div className="done-panel">
        {sendFailed ? (
          <SendFailedBanner error={emailError} onRetry={handleSendAgain}>
            <button type="button" className="btn btn-secondary" onClick={() => navigateTo("uploads")}>
              Review documents
            </button>
          </SendFailedBanner>
        ) : showCompleteUi ? (
          <div
            className={`success-banner${submitted ? " success-banner--celebrate" : ""}`}
            role="status"
            aria-live="polite"
          >
            {submitted ? (
              <div className="success-banner-icon" aria-hidden="true">
                ✓
              </div>
            ) : null}
            <div>
              {submitted ? (
                <>
                  <strong className="done-submitted-headline">{submittedHeadline}</strong>
                  <span className="done-submitted-note" data-i18n="formSubmittedNote">
                    {submittedNote}
                  </span>
                </>
              ) : (
                <>
                  <strong className="done-submitted-headline">{submittingHeadline}</strong>
                  <span className="done-submitted-note">{submittingNote}</span>
                </>
              )}
            </div>
          </div>
        ) : null}

        {!showCompleteUi ? (
          <section className="done-ready-card" aria-labelledby="doneReadyTitle">
            <div className="send-status-banner send-status-banner--pending" role="status">
              <strong>{t("notSubmittedTitle")}</strong>
              <p>{t("notSubmittedText")}</p>
            </div>
            <h2 id="doneReadyTitle" data-i18n="doneTitle">
              {t("doneTitle")}
            </h2>
            <p className="section-lead done-confirm-intro">
              Your forms are complete but still only on this device. Send them to {activeLocation?.name || "your center"} to
              finish.
            </p>
            <div className="done-send-cta">
              <button
                type="button"
                className="btn btn-confirm-send"
                id="openEnrollmentSendModal"
                onClick={() => setSendModalOpen(true)}
              >
                Confirm and send to center
              </button>
            </div>
          </section>
        ) : sendFailed ? null : (
          <>
            <p className="eyebrow" data-i18n="doneEyebrow">
              {t("doneEyebrow") || "What happens next"}
            </p>
            <h2 data-i18n="doneTitle">
              {submitted
                ? t("formSubmittedTitle") || "Submission complete"
                : t("formSubmittingTitle") || "Sending to your center…"}
            </h2>
            <p className="section-lead" data-i18n="doneLead">
              {submitted
                ? t("formSubmittedLead") ||
                  `Your enrollment packet for ${childName} was emailed to the center. You can download a copy below for your records.`
                : t("formSubmittingLead") ||
                  "We're packaging your answers and documents. This usually takes a few seconds."}
            </p>

            <div className="mail-summary" id="mailSummary">
              <div className="mail-row">
                <small>{submitted ? "SENT TO CENTER" : "SENDING TO CENTER"}</small>
                <strong id="doneInbox">{inbox}</strong>
              </div>
              <div className="mail-row">
                <small>SUBJECT</small>
                <strong id="doneSubject">{subject}</strong>
              </div>
              <div className="mail-row">
                <small>ATTACHMENTS</small>
                <strong id="doneAttachNote">
                  {submitted
                    ? documentCount
                      ? `Enrollment packet PDF and ${documentCount} uploaded document${documentCount === 1 ? "" : "s"} emailed`
                      : "Enrollment packet PDF emailed"
                    : "Preparing enrollment packet PDF and uploaded documents…"}
                </strong>
              </div>
            </div>

            {submitted || isSubmitting ? (
              <EnrollmentSubmissionDisclaimer
                id="enrollmentSubmissionDisclaimer"
                className="enrollment-submission-disclaimer--done"
              />
            ) : null}
          </>
        )}

        <div className="pdf-actions hero-cta" style={{ marginBottom: "1.25rem" }}>
          <button
            type="button"
            className="btn btn-primary"
            id="downloadPacketPdfs"
            onClick={() => handleDownloadPdfs("packet")}
          >
            Download full packet PDF
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            id="downloadEnrollmentPdf"
            onClick={() => handleDownloadPdfs("enrollment")}
          >
            Enrollment PDF
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            id="downloadFinancialPdf"
            onClick={() => handleDownloadPdfs("financial")}
          >
            Financial PDF (full legal text)
          </button>
        </div>

        <p className="hint" id="pdfHint">
          {formCleared
            ? "The form has been reset and is ready for the next enrollment. Downloads below are the packet that was just sent."
            : "PDFs are generated in your browser from the filled answers. The email includes the packet PDF and each file from Documents as its own attachment. The full packet download also appends those files after the forms."}
        </p>

        {formCleared ? null : <FormList asLink={false} compact={true} id="doneList" />}

        <div className="hero-cta">
          <a
            href="#packet"
            className="btn btn-secondary"
            data-nav="packet"
            data-i18n="reviewChecklist"
            onClick={(e) => {
              e.preventDefault();
              navigateTo("packet");
            }}
          >
            {t("reviewChecklist") || "Review checklist"}
          </a>
        </div>
      </div>

      {sendModalOpen
        ? createPortal(
            <div
              className="modal-overlay enrollment-send-overlay"
              onClick={() => setSendModalOpen(false)}
              role="presentation"
            >
              <div
                className="modal-dialog modal-dialog--enrollment-send"
                role="dialog"
                aria-modal="true"
                aria-labelledby="enrollmentSendModalTitle"
                aria-describedby="enrollmentSendModalMessage"
                onClick={(e) => e.stopPropagation()}
              >
                <p className="done-confirm-kicker">Before you send</p>
                <h2 id="enrollmentSendModalTitle" className="modal-title">
                  A Quick Note on Your Enrollment!
                </h2>
                <p className="modal-message modal-message--lead">We&apos;re Excited to Welcome You!</p>
                <div id="enrollmentSendModalMessage" className="modal-disclaimer-scroll">
                  <EnrollmentSubmissionDisclaimer showTitle className="enrollment-submission-disclaimer--modal" />
                </div>
                <div className="modal-actions modal-actions--send">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    ref={sendModalCancelRef}
                    onClick={() => setSendModalOpen(false)}
                  >
                    Go back
                  </button>
                  <button
                    type="button"
                    className="btn btn-confirm-send"
                    id="confirmEnrollmentSubmit"
                    onClick={handleSendFromModal}
                  >
                    Confirm and send
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </section>
  );
}

export default DoneView;

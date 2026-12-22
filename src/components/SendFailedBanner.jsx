import React from "react";
import { useEnrollment } from "../context/EnrollmentContext";

/** Shown when a packet could not be emailed. Must never read like a confirmation. */
export function SendFailedBanner({ error, onRetry, children }) {
  const { activeLocation, t } = useEnrollment();
  const phone = activeLocation?.phone || "(912) 600-3899";

  return (
    <div className="send-status-banner send-status-banner--error" role="alert">
      <strong>{t("sendFailedTitle")}</strong>
      <p>{t("sendFailedText")}</p>
      {error ? <p className="send-status-reason">{error}</p> : null}
      <div className="send-status-actions">
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          {t("sendFailedRetry")}
        </button>
        {children}
      </div>
      <p>
        {t("sendFailedHelp")} <a href={`tel:+1${phone.replace(/\D/g, "")}`}>{phone}</a>
      </p>
    </div>
  );
}

export default SendFailedBanner;

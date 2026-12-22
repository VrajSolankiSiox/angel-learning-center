import { getUploadsForMerge } from "../pdf/mergePacketPdf";
import {
  generatePdfBundleBlob,
  generateWaitlistPdfBlob,
  getSubmissionStorageKey,
} from "../pdf/pdfGenerator";
import {
  buildEnrollmentEmailBody,
  buildEnrollmentEmailSubject,
  documentEmailLabel,
  formatUploadedDocumentsSection,
} from "./enrollmentEmailSummary";
import { lastSentAt, recordSent } from "./sentLog";
import { shrinkImageBlob } from "./shrinkImage";

const API_PATH = "/api/submit-enrollment";
const ALERT_TIMEOUT_MS = 15000;
const CC_EMAIL = "info@angellearningcenter.com";
const CC_EMAILS = ["info@angellearningcenter.com", "ssurati@angellearningcenter.com"];
export const LOCAL_DEV_NOTIFICATION_EMAIL = "dev4@sioxglobal.com";
const SEND_TIMEOUT_MS = 120000;
/** Waits before each automatic retry. */
const RETRY_DELAYS_MS = [2000, 5000];
/** Coalesce parallel calls (double click, React Strict Mode). Finished sends never block a new one. */
const inFlightByStorageKey = new Map();

export function isLocalEnrollmentDev() {
  if (import.meta.env.DEV) return true;
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1";
  }
  return false;
}
/** Keep under Vercel ~4.5 MB request limit (multipart = raw bytes, no base64 overhead). */
const MAX_EMAIL_BYTES = 3.8 * 1024 * 1024;
/** Local Vite has no 4.5 MB body cap. Stay under Resend's attachment limit. */
const MAX_LOCAL_EMAIL_BYTES = 22 * 1024 * 1024;

function maxEmailBytes() {
  return isLocalEnrollmentDev() ? MAX_LOCAL_EMAIL_BYTES : MAX_EMAIL_BYTES;
}

function safeAttachmentName(file, index) {
  const label = documentEmailLabel(file).replace(/[^\w\- ]+/g, " ").replace(/\s+/g, " ").trim();
  const original = String(file.name || `file-${index + 1}`);
  const ext = (original.match(/(\.[a-z0-9]{1,8})$/i) || [""])[0];
  const base = original.replace(/\.[^.]+$/, "").replace(/[^\w.\- ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
  return `${String(index + 1).padStart(2, "0")} ${label}${base ? ` - ${base}` : ""}${ext}`;
}

async function blobFromDataUrl(dataUrl) {
  const response = await fetch(dataUrl);
  return response.blob();
}

function countStoredUploadFiles(data) {
  const files = data?.uploads?.files || {};
  return Object.values(files).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
}

async function buildDocumentAttachments(data, byteBudget) {
  const uploads = getUploadsForMerge(data);
  const storedCount = countStoredUploadFiles(data);
  if (storedCount > uploads.length) {
    throw new Error(
      "Some uploaded documents are missing their file data. Open Documents, re-upload each file, then send again."
    );
  }

  const documents = [];
  for (let index = 0; index < uploads.length; index += 1) {
    const file = uploads[index];
    let blob = await blobFromDataUrl(file.dataUrl);
    if (byteBudget > 0 && blob.size > byteBudget) {
      blob = await shrinkImageBlob(blob, byteBudget);
    }
    const name = safeAttachmentName(file, index);
    const filename = blob.type === "image/jpeg" && !/\.jpe?g$/i.test(name) ? `${name}.jpg` : name;
    documents.push({
      filename,
      blob,
      name: file.name,
      uploadId: file.uploadId,
      uploadLabel: file.uploadLabel,
    });
  }
  return documents;
}

function totalAttachmentBytes(packetBlob, documents) {
  return packetBlob.size + documents.reduce((sum, doc) => sum + doc.blob.size, 0);
}

export function getNotificationEmail(location) {
  if (isLocalEnrollmentDev()) {
    return import.meta.env.VITE_LOCAL_DEV_NOTIFICATION_EMAIL || LOCAL_DEV_NOTIFICATION_EMAIL;
  }
  return location?.inbox || import.meta.env.VITE_ENROLLMENT_NOTIFICATION_EMAIL || CC_EMAIL;
}

export function getEnrollmentCcEmail() {
  return CC_EMAILS.join(", ");
}

async function buildPdfForEmail({ type, state, location, appendUploads = true }) {
  if (type === "waitlist") {
    return generateWaitlistPdfBlob({ state, location });
  }

  return generatePdfBundleBlob({
    state,
    location,
    which: "packet",
    appendUploads,
  });
}

function newSubmissionId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * POST the packet, retrying dropped connections and server errors. The submission id in the form lets
 * Resend ignore a retry of an email it already accepted, so retries cannot create duplicates.
 */
async function postWithRetry(form) {
  for (let attempt = 0; ; attempt += 1) {
    let error;
    let retryable = true;
    try {
      const response = await fetch(API_PATH, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.ok) return result;
      error = new Error(result.error || `Email submission failed (${response.status})`);
      retryable = response.ok || response.status >= 500 || response.status === 408 || response.status === 429;
    } catch (err) {
      console.warn("Packet upload failed:", err);
      error = new Error("The connection was lost while sending. Check your internet connection and try again.");
    }
    if (!retryable || attempt >= RETRY_DELAYS_MS.length) throw error;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
  }
}

/**
 * Tell the center a parent tried to submit and could not. Failures happen in the parent's browser,
 * so without this nothing shows up in Resend. Best effort: never blocks or replaces the real error.
 */
async function reportFailedSubmission({ type, state, location, reason }) {
  try {
    const en = state?.data?.enrollment || {};
    const fin = state?.data?.financial || {};
    const join = (...parts) => parts.map((p) => String(p || "").trim()).filter(Boolean).join(" ");
    const childName = join(en.childFirst, en.childLast);
    if (!childName) return;

    const alertKey = `alc-failure-alert-${getSubmissionStorageKey(state, type)}-${reason}`;
    if (sessionStorage.getItem(alertKey)) return;

    const response = await fetch(API_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(ALERT_TIMEOUT_MS),
      body: JSON.stringify({
        type: "failure-alert",
        packetType: type,
        locationId: location?.id || "",
        childName,
        parentName: join(en.momFirst, en.momLast) || join(en.dadFirst, en.dadLast) || fin.rpName || "",
        parentPhone: en.momCell || en.dadCell || fin.rpPhone || "",
        parentEmail: en.momEmail || en.dadEmail || fin.rpEmail || "",
        reason,
        ...(isLocalEnrollmentDev() ? { localDev: true } : {}),
      }),
    });
    if (response.ok) sessionStorage.setItem(alertKey, "1");
  } catch (err) {
    console.error("Could not alert the center about the failed submission:", err);
  }
}

export async function submitEnrollmentEmail({ type = "packet", state, location }) {
  const storageKey = getSubmissionStorageKey(state, type);
  const localDev = isLocalEnrollmentDev();
  if (inFlightByStorageKey.has(storageKey)) {
    return inFlightByStorageKey.get(storageKey);
  }

  const sendPromise = (async () => {
    try {
      const limit = maxEmailBytes();
      let pdfResult = await buildPdfForEmail({ type, state, location, appendUploads: type !== "waitlist" });
      const sentEnrollment = pdfResult.data?.enrollment || {};
      if (!String(sentEnrollment.childFirst || "").trim() && !String(sentEnrollment.childLast || "").trim()) {
        throw new Error("There is no completed form to send. Fill out the form again before submitting.");
      }
      let documents = type === "waitlist" ? [] : await buildDocumentAttachments(pdfResult.data, 0);

      if (type !== "waitlist" && totalAttachmentBytes(pdfResult.blob, documents) > limit) {
        pdfResult = await buildPdfForEmail({ type, state, location, appendUploads: false });
        // Only images can be shrunk, so give them whatever PDFs and other files leave over.
        const images = documents.filter((doc) => String(doc.blob.type || "").startsWith("image/"));
        const fixedBytes = totalAttachmentBytes(pdfResult.blob, documents) - images.reduce((sum, doc) => sum + doc.blob.size, 0);
        const perFile = Math.max(1, Math.floor((limit - fixedBytes) / Math.max(images.length, 1)));
        documents = await buildDocumentAttachments(pdfResult.data, perFile);
      }

      if (totalAttachmentBytes(pdfResult.blob, documents) > limit) {
        const mb = (totalAttachmentBytes(pdfResult.blob, documents) / (1024 * 1024)).toFixed(1);
        throw new Error(
          `Your documents are too large to send (${mb} MB, the limit is ${(limit / (1024 * 1024)).toFixed(1)} MB). Replace large PDF scans with photos or smaller scans, then send again.`
        );
      }

      const enrollment = pdfResult.data?.enrollment || {};
      const resent = lastSentAt(state, type) ? " (sent again)" : "";
      const subject = `${buildEnrollmentEmailSubject({ enrollment, type })}${resent}`;
      const message = [buildEnrollmentEmailBody({ location, type }), formatUploadedDocumentsSection(documents)]
        .filter(Boolean)
        .join("\n\n");

      const form = new FormData();
      form.append(
        "meta",
        JSON.stringify({
          type,
          submissionId: newSubmissionId(),
          location,
          subject,
          message,
          packetFilename: pdfResult.filename,
          documentCount: documents.length,
          ...(localDev
            ? {
                localDev: true,
                devNotificationEmail:
                  import.meta.env.VITE_LOCAL_DEV_NOTIFICATION_EMAIL || LOCAL_DEV_NOTIFICATION_EMAIL,
              }
            : {}),
        })
      );
      form.append("packet", pdfResult.blob, pdfResult.filename);
      documents.forEach((doc, index) => {
        form.append(`document_${index}`, doc.blob, doc.filename);
      });

      const result = await postWithRetry(form);
      recordSent(state, type);
      return {
        ok: true,
        to: result.to || getNotificationEmail(location),
        id: result.id,
        localDev: !!result.localDev,
        cc: result.cc ?? null,
        documentCount: documents.length,
      };
    } catch (err) {
      reportFailedSubmission({ type, state, location, reason: err?.message || "Unknown error" });
      throw err;
    } finally {
      inFlightByStorageKey.delete(storageKey);
    }
  })();

  inFlightByStorageKey.set(storageKey, sendPromise);
  return sendPromise;
}

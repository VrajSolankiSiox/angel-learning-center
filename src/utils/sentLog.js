const LOG_KEY = "alc-sent-log";

/** Hashed so a shared device does not keep the child's name after the form is cleared. */
function childKey(state, type) {
  const en = state?.data?.enrollment || {};
  const text = [type, en.childFirst, en.childLast, en.childDob].map((v) => String(v || "").trim().toLowerCase()).join("|");
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

function readLog() {
  try {
    return JSON.parse(localStorage.getItem(LOG_KEY)) || {};
  } catch {
    return {};
  }
}

export function recordSent(state, type) {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify({ ...readLog(), [childKey(state, type)]: new Date().toISOString() }));
  } catch (err) {
    console.warn("Could not remember that the packet was sent:", err);
  }
}

/** When this child's form was last sent from this browser, for display. Only ever used to warn, never to block. */
export function lastSentAt(state, type) {
  const value = readLog()[childKey(state, type)];
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

export function stringValue(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function safeHttpUrl(value, baseUrl = globalThis.location?.href) {
  const raw = stringValue(value);
  if (!raw) return "";

  try {
    const url = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function jikeProfileUrl(username) {
  const id = stringValue(username);
  return id ? `https://web.okjike.com/u/${encodeURIComponent(id)}` : "";
}

export function readStorage(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStorage(key, value) {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

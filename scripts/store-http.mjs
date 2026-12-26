export function trimmedValue(input) {
  return String(input || "").trim();
}

export function isRealCredential(input) {
  const value = trimmedValue(input);
  return Boolean(value) && !/^(?:<.*>|replace[-_ ]?me|placeholder)$/i.test(value);
}

async function parseResponseBody(response) {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function requestStoreJson(
  url,
  options,
  { label, timeoutMs = 30_000, fetchImpl = fetch, extractError },
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  let payload;
  try {
    response = await fetchImpl(url, { ...options, signal: controller.signal });
    payload = await parseResponseBody(response);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`${label} timed out after ${timeoutMs}ms.`);
    }
    throw new Error(
      `${label} failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    const detail = extractError ? extractError(payload) : "";
    throw new Error(`${label} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
  }
  return { response, payload: payload ?? {} };
}

export async function pollUntil({
  timeoutMs,
  intervalMs,
  label,
  timeoutMessage,
  initialDelay = false,
  step,
}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (initialDelay) {
      const delay = Math.min(intervalMs, deadline - Date.now());
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
    const remainingBudget = deadline - Date.now();
    if (remainingBudget <= 0) break;
    const result = await step(remainingBudget);
    if (result !== undefined) return result;
    if (!initialDelay) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, remaining)));
    }
  }
  throw new Error(timeoutMessage || `${label} did not complete within ${timeoutMs}ms.`);
}

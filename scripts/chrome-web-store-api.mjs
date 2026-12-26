import { readFile } from "node:fs/promises";

import { pollUntil, requestStoreJson, trimmedValue } from "./store-http.mjs";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const API_BASE = "https://www.googleapis.com/chromewebstore/v1.1/items";
const UPLOAD_BASE = "https://www.googleapis.com/upload/chromewebstore/v1.1/items";
const API_VERSION = "2";
const REQUIRED_ENV = ["CWS_EXTENSION_ID", "CWS_CLIENT_ID", "CWS_CLIENT_SECRET", "CWS_REFRESH_TOKEN"];
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const UPLOAD_POLL_INTERVAL_MS = 2_000;
const UPLOAD_POLL_TIMEOUT_MS = 120_000;

export function readChromeWebStoreConfig(env = process.env) {
  const missing = REQUIRED_ENV.filter((name) => !trimmedValue(env[name]));
  if (missing.length) {
    throw new Error(`Missing Chrome Web Store environment variables: ${missing.join(", ")}.`);
  }

  return {
    extensionId: trimmedValue(env.CWS_EXTENSION_ID),
    clientId: trimmedValue(env.CWS_CLIENT_ID),
    clientSecret: trimmedValue(env.CWS_CLIENT_SECRET),
    refreshToken: trimmedValue(env.CWS_REFRESH_TOKEN),
  };
}

function errorDetail(payload) {
  if (!payload) return "";
  if (typeof payload === "string") return payload.slice(0, 500);
  if (payload.error?.message) return String(payload.error.message);
  if (typeof payload.error === "string") return payload.error;
  if (payload.error_description) return String(payload.error_description);
  if (Array.isArray(payload.statusDetail)) {
    return payload.statusDetail.filter(Boolean).join("; ");
  }
  if (Array.isArray(payload.itemError)) {
    return payload.itemError
      .map((item) => item?.error_detail || item?.error_code)
      .filter(Boolean)
      .join("; ");
  }
  return "";
}

async function requestJson(url, options, label, { timeoutMs = REQUEST_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const { payload } = await requestStoreJson(url, options, {
    label,
    timeoutMs,
    fetchImpl,
    extractError: errorDetail,
  });
  return payload;
}

function assertSuccessfulUpload(payload) {
  const state = trimmedValue(payload.uploadState);
  if (state === "SUCCESS") return payload;
  const detail = errorDetail(payload);
  if (!state) {
    throw new Error("Chrome Web Store upload response did not include an upload state.");
  }
  throw new Error(`Chrome Web Store upload state was ${state}${detail ? `: ${detail}` : ""}`);
}

async function waitForUpload(config, token, initialPayload, options) {
  if (initialPayload.uploadState !== "IN_PROGRESS") return assertSuccessfulUpload(initialPayload);
  const {
    fetchImpl = fetch,
    pollIntervalMs = UPLOAD_POLL_INTERVAL_MS,
    pollTimeoutMs = UPLOAD_POLL_TIMEOUT_MS,
  } = options;

  return pollUntil({
    timeoutMs: pollTimeoutMs,
    intervalMs: pollIntervalMs,
    initialDelay: true,
    label: "Chrome Web Store upload",
    timeoutMessage: `Chrome Web Store upload remained IN_PROGRESS after ${pollTimeoutMs}ms.`,
    step: async (remainingBudget) => {
      const payload = await requestJson(
        `${API_BASE}/${encodeURIComponent(config.extensionId)}?projection=DRAFT`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${token}`,
            "x-goog-api-version": API_VERSION,
          },
        },
        "Chrome Web Store upload status",
        { timeoutMs: Math.min(REQUEST_TIMEOUT_MS, remainingBudget), fetchImpl },
      );
      return payload.uploadState !== "IN_PROGRESS" ? assertSuccessfulUpload(payload) : undefined;
    },
  });
}

async function accessToken(config, fetchImpl) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: config.refreshToken,
    grant_type: "refresh_token",
  });
  const payload = await requestJson(
    TOKEN_ENDPOINT,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    },
    "Chrome Web Store OAuth token refresh",
    { fetchImpl },
  );

  if (!trimmedValue(payload.access_token)) {
    throw new Error("Chrome Web Store OAuth response did not include an access token.");
  }
  return payload.access_token;
}

export async function uploadChromeWebStoreZip(config, zipPath, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const token = await accessToken(config, fetchImpl);
  const zip = await readFile(zipPath);
  const payload = await requestJson(
    `${UPLOAD_BASE}/${encodeURIComponent(config.extensionId)}`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/zip",
        "content-length": String(zip.length),
        "x-goog-api-version": API_VERSION,
      },
      body: zip,
    },
    "Chrome Web Store upload",
    { timeoutMs: UPLOAD_TIMEOUT_MS, fetchImpl },
  );
  return waitForUpload(config, token, payload, options);
}

export async function submitChromeWebStoreItem(config, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const token = await accessToken(config, fetchImpl);
  const payload = await requestJson(
    `${API_BASE}/${encodeURIComponent(config.extensionId)}/publish`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-goog-api-version": API_VERSION,
      },
    },
    "Chrome Web Store submit for review",
    { fetchImpl },
  );
  const statuses = Array.isArray(payload.status) ? payload.status.map(trimmedValue).filter(Boolean) : [];
  if (!statuses.length || statuses.some((status) => status !== "OK")) {
    const detail = errorDetail(payload);
    const status = statuses.length ? statuses.join(", ") : "missing";
    throw new Error(`Chrome Web Store submit status was ${status}${detail ? `: ${detail}` : ""}`);
  }
  return payload;
}

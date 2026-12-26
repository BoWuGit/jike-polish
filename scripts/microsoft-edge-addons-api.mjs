import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import {
  isRealCredential,
  pollUntil,
  requestStoreJson,
  trimmedValue,
} from "./store-http.mjs";

const API_ROOT = "https://api.addons.microsoftedge.microsoft.com";
const KEYCHAIN_ACCOUNT = "bowugit";
const KEYCHAIN_SERVICES = {
  clientId: "microsoft-edge-addons-client-id",
  apiKey: "microsoft-edge-addons-api-key",
};
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const POLL_INTERVAL_MS = 5_000;
const POLL_TIMEOUT_MS = 10 * 60_000;
const SUCCESS_STATUSES = new Set(["succeeded", "success", "completed"]);
const FAILURE_STATUSES = new Set(["failed", "error", "cancelled", "canceled"]);

function readKeychainCredential(service) {
  const result = spawnSync(
    "security",
    ["find-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", service, "-w"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  return result.status === 0 ? trimmedValue(result.stdout) : "";
}

export function readMicrosoftEdgeAddonsConfig(
  env = process.env,
  keychainLookup = readKeychainCredential,
) {
  const productId = trimmedValue(env.EDGE_PRODUCT_ID);
  const clientId = trimmedValue(env.EDGE_CLIENT_ID) || trimmedValue(keychainLookup(KEYCHAIN_SERVICES.clientId));
  const apiKey = trimmedValue(env.EDGE_API_KEY) || trimmedValue(keychainLookup(KEYCHAIN_SERVICES.apiKey));
  const missing = [];
  if (!productId) missing.push("EDGE_PRODUCT_ID");
  if (!isRealCredential(clientId)) missing.push("EDGE_CLIENT_ID or the client-ID Keychain item");
  if (!isRealCredential(apiKey)) missing.push("EDGE_API_KEY or the API-key Keychain item");
  if (missing.length) {
    throw new Error(`Missing Microsoft Edge Add-ons configuration: ${missing.join(", ")}.`);
  }
  return { productId, clientId, apiKey };
}

function errorDetail(payload) {
  if (typeof payload === "string") return payload.slice(0, 500);
  if (!payload || typeof payload !== "object") return "";
  const detail = payload.message || payload.error?.message || payload.error;
  return typeof detail === "string" ? detail.slice(0, 500) : "";
}

function authHeaders(config) {
  return {
    Authorization: `ApiKey ${config.apiKey}`,
    "X-ClientID": config.clientId,
  };
}

function operationId(response, label) {
  const location = response.headers.get("location") || "";
  const id = location.split("/").filter(Boolean).at(-1) || "";
  if (!id) throw new Error(`${label} response did not include an operation location.`);
  return id;
}

async function startOperation(path, options, label, fetchImpl, timeoutMs) {
  const { response } = await requestStoreJson(
    `${API_ROOT}${path}`,
    options,
    { label, timeoutMs, fetchImpl, extractError: errorDetail },
  );
  if (response.status !== 202) {
    throw new Error(`${label} returned HTTP ${response.status}; expected 202.`);
  }
  return operationId(response, label);
}

async function waitForOperation(config, path, label, options) {
  const {
    fetchImpl = fetch,
    pollIntervalMs = POLL_INTERVAL_MS,
    pollTimeoutMs = POLL_TIMEOUT_MS,
  } = options;
  return pollUntil({
    timeoutMs: pollTimeoutMs,
    intervalMs: pollIntervalMs,
    label,
    step: async (remainingBudget) => {
      const { payload } = await requestStoreJson(
        `${API_ROOT}${path}`,
        { method: "GET", headers: authHeaders(config) },
        {
          label: `${label} status`,
          timeoutMs: Math.min(REQUEST_TIMEOUT_MS, remainingBudget),
          fetchImpl,
          extractError: errorDetail,
        },
      );
      const status = trimmedValue(payload.status);
      if (SUCCESS_STATUSES.has(status.toLowerCase())) return payload;
      if (FAILURE_STATUSES.has(status.toLowerCase())) {
        const detail = errorDetail(payload);
        throw new Error(`${label} status was ${status}${detail ? `: ${detail}` : ""}`);
      }
      return undefined;
    },
  });
}

export async function uploadMicrosoftEdgeAddonsZip(config, zipPath, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const zip = await readFile(zipPath);
  const basePath = `/v1/products/${encodeURIComponent(config.productId)}/submissions/draft/package`;
  const id = await startOperation(
    basePath,
    {
      method: "POST",
      headers: {
        ...authHeaders(config),
        "Content-Type": "application/zip",
        "Content-Length": String(zip.length),
      },
      body: zip,
    },
    "Microsoft Edge Add-ons package upload",
    fetchImpl,
    UPLOAD_TIMEOUT_MS,
  );
  return waitForOperation(
    config,
    `${basePath}/operations/${encodeURIComponent(id)}`,
    "Microsoft Edge Add-ons package validation",
    options,
  );
}

export async function submitMicrosoftEdgeAddonsItem(config, notes, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const basePath = `/v1/products/${encodeURIComponent(config.productId)}/submissions`;
  const id = await startOperation(
    basePath,
    {
      method: "POST",
      headers: {
        ...authHeaders(config),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ notes }),
    },
    "Microsoft Edge Add-ons submission",
    fetchImpl,
    REQUEST_TIMEOUT_MS,
  );
  return waitForOperation(
    config,
    `${basePath}/operations/${encodeURIComponent(id)}`,
    "Microsoft Edge Add-ons submission",
    options,
  );
}

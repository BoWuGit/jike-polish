import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  readChromeWebStoreConfig,
  submitChromeWebStoreItem,
  uploadChromeWebStoreZip,
} from "../scripts/chrome-web-store-api.mjs";

const CONFIG = {
  extensionId: "ext-id",
  clientId: "client-id",
  clientSecret: "client-secret",
  refreshToken: "refresh-token",
};

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("Chrome Web Store config trims values and reports missing variables", () => {
  assert.deepEqual(
    readChromeWebStoreConfig({
      CWS_EXTENSION_ID: " ext-id ",
      CWS_CLIENT_ID: " client-id ",
      CWS_CLIENT_SECRET: " client-secret ",
      CWS_REFRESH_TOKEN: " refresh-token ",
    }),
    CONFIG,
  );
  assert.throws(
    () => readChromeWebStoreConfig({ CWS_EXTENSION_ID: "ext-id" }),
    /CWS_CLIENT_ID.*CWS_CLIENT_SECRET.*CWS_REFRESH_TOKEN/,
  );
});

test("Chrome Web Store upload refreshes OAuth token and polls IN_PROGRESS to SUCCESS", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cws-api-test-"));
  const zipPath = path.join(directory, "extension.zip");
  await writeFile(zipPath, "zip bytes");
  const urls = [];
  const responses = [
    json({ access_token: "oauth-token" }),
    json({ uploadState: "IN_PROGRESS" }),
    json({ uploadState: "IN_PROGRESS" }),
    json({ uploadState: "SUCCESS" }),
  ];
  try {
    const result = await uploadChromeWebStoreZip(CONFIG, zipPath, {
      fetchImpl: async (url) => {
        urls.push(String(url));
        return responses.shift();
      },
      pollIntervalMs: 0,
      pollTimeoutMs: 1_000,
    });
    assert.equal(result.uploadState, "SUCCESS");
    assert.equal(urls.length, 4);
    assert.match(urls[0], /oauth2\.googleapis\.com\/token$/);
    assert.match(urls[1], /\/upload\/chromewebstore\/v1\.1\/items\/ext-id$/);
    assert.match(urls[2], /\/items\/ext-id\?projection=DRAFT$/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Chrome Web Store submit verifies OK status and surfaces failures", async () => {
  const okResponses = [
    json({ access_token: "oauth-token" }),
    json({ status: ["OK"] }),
  ];
  const result = await submitChromeWebStoreItem(CONFIG, {
    fetchImpl: async () => okResponses.shift(),
  });
  assert.deepEqual(result.status, ["OK"]);

  const failResponses = [
    json({ access_token: "oauth-token" }),
    json({ status: ["ITEM_NOT_UPDATABLE"], statusDetail: ["In review"] }),
  ];
  await assert.rejects(
    submitChromeWebStoreItem(CONFIG, { fetchImpl: async () => failResponses.shift() }),
    /status was ITEM_NOT_UPDATABLE: In review/,
  );
});

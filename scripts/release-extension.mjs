#!/usr/bin/env node

import path from "node:path";

import {
  readChromeWebStoreConfig,
  submitChromeWebStoreItem,
  uploadChromeWebStoreZip,
} from "./chrome-web-store-api.mjs";
import { runReleaseCli } from "./release-options.mjs";
import {
  ROOT,
  assertNonEmptyFile,
  run,
  validateProjectVersions,
} from "./script-utils.mjs";

const EXTENSION_ID = "hnbakdoibeogigpihopfjfjbacfmcfck";
const DASHBOARD_URL = "https://chrome.google.com/webstore/devconsole";

function usage() {
  return `Usage: npm run release:extension -- [options]

Options:
  --mode package  Validate and package only (default)
  --mode upload   Upload the package as a draft
  --mode submit   Upload and submit the package for review
  --confirm       Required with --mode submit
  --dry-run       Validate and package without calling the API
  -h, --help      Show this help
`;
}

async function buildPackage() {
  const manifest = await validateProjectVersions();

  run("npm", ["run", "lint"]);
  run("bash", ["pack.sh"]);

  const zipPath = path.join(ROOT, `jike-polish-v${manifest.version}.zip`);
  const zipSize = await assertNonEmptyFile(zipPath, "Release package");
  console.log(`Release package: ${path.basename(zipPath)} (${zipSize} bytes)`);
  return { version: manifest.version, zipPath };
}

await runReleaseCli({
  usage,
  cleanGitError: "Upload and submit require a clean Git working tree.",
  build: buildPackage,
  dryRunMessage: (options, { version }) => (
    `Dry run: would ${options.mode} v${version} for Chrome Web Store item ${EXTENSION_ID}.`
  ),
  publish: async (options, { zipPath }) => {
    const config = readChromeWebStoreConfig({ ...process.env, CWS_EXTENSION_ID: EXTENSION_ID });
    const uploadResult = await uploadChromeWebStoreZip(config, zipPath);
    console.log(`Chrome Web Store upload: ${uploadResult.uploadState || "accepted"}`);

    if (options.mode === "submit") {
      const result = await submitChromeWebStoreItem(config);
      const status = Array.isArray(result.status) ? result.status.join(", ") : result.status || "accepted";
      console.log(`Chrome Web Store submit: ${status}`);
    }

    console.log(`Review status: ${DASHBOARD_URL}`);
  },
});

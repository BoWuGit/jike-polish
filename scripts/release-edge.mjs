#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  readMicrosoftEdgeAddonsConfig,
  submitMicrosoftEdgeAddonsItem,
  uploadMicrosoftEdgeAddonsZip,
} from "./microsoft-edge-addons-api.mjs";
import { runReleaseCli } from "./release-options.mjs";
import {
  ROOT,
  assertNonEmptyFile,
  run,
  validateProjectVersions,
} from "./script-utils.mjs";

const PRODUCT_ID = "9cd2ac4e-c35f-466b-9636-2f6fee51c0c2";
const DASHBOARD_URL = `https://partner.microsoft.com/dashboard/microsoftedge/${PRODUCT_ID}/packages/dashboard`;
const REVIEW_NOTES_PATH = path.join(ROOT, "edge/review-notes.md");

function usage() {
  return `Usage: npm run release:edge -- [options]

Options:
  --mode package  Validate and package only (default)
  --mode upload   Upload and validate the package as a draft
  --mode submit   Upload, validate, and submit the package for review
  --confirm       Required with --mode submit
  --dry-run       Validate and package without calling the API
  -h, --help      Show this help

Credentials are read from EDGE_CLIENT_ID and EDGE_API_KEY, or from the shared
macOS Keychain items documented in edge/README.md.
`;
}

async function readReviewNotes(version) {
  const markdown = await readFile(REVIEW_NOTES_PATH, "utf8");
  const marker = "## Exact text submitted — under 2,000 characters";
  const markerIndex = markdown.indexOf(marker);
  if (markerIndex < 0 || markdown.indexOf(marker, markerIndex + marker.length) >= 0) {
    throw new Error(`Expected one exact-text section in ${path.relative(ROOT, REVIEW_NOTES_PATH)}.`);
  }
  const match = markdown.slice(markerIndex + marker.length).match(/```text\n([\s\S]*?)\n```/);
  const notes = match?.[1]?.trim() || "";
  if (!notes) throw new Error("Edge certification notes are empty.");
  if (notes.length > 2_000) {
    throw new Error(`Edge certification notes contain ${notes.length} characters; the limit is 2,000.`);
  }
  if (!notes.includes(`Version ${version}`)) {
    throw new Error(`Edge certification notes must identify Version ${version}.`);
  }
  return notes;
}

async function buildPackage(options) {
  const manifest = await validateProjectVersions();
  run("npm", ["run", "edge:package"]);
  const zipPath = path.join(ROOT, `jike-polish-edge-v${manifest.version}.zip`);
  const zipSize = await assertNonEmptyFile(zipPath, "Edge release package");
  console.log(`Validated Edge package: ${path.basename(zipPath)} (${zipSize} bytes)`);
  const notes = options.mode === "submit" ? await readReviewNotes(manifest.version) : "";
  return { version: manifest.version, zipPath, notes };
}

await runReleaseCli({
  usage,
  cleanGitError: "Edge Add-ons upload and submit require a clean Git working tree.",
  build: buildPackage,
  dryRunMessage: (options, { version }) => (
    `Dry run: would ${options.mode} Edge v${version} for product ${PRODUCT_ID}.`
  ),
  publish: async (options, { version, zipPath, notes }) => {
    const config = readMicrosoftEdgeAddonsConfig({
      ...process.env,
      EDGE_PRODUCT_ID: PRODUCT_ID,
    });
    await uploadMicrosoftEdgeAddonsZip(config, zipPath);
    console.log("Microsoft Edge Add-ons package upload: validated");

    if (options.mode === "submit") {
      await submitMicrosoftEdgeAddonsItem(config, notes);
      console.log(`Microsoft Edge Add-ons v${version}: submitted for review`);
    }
    console.log(`Review status: ${DASHBOARD_URL}`);
  },
});

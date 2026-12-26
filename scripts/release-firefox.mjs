#!/usr/bin/env node

import { rm } from "node:fs/promises";
import path from "node:path";

import { runReleaseCli } from "./release-options.mjs";
import {
  ROOT,
  assertNonEmptyFile,
  nodeBin,
  readJson,
  run,
} from "./script-utils.mjs";
import { isRealCredential } from "./store-http.mjs";

const FIREFOX_ID = "jike-polish@bowugit.github.io";
const AMO_DASHBOARD_URL = "https://addons.mozilla.org/developers/addons";
const AMO_METADATA = path.join(ROOT, "firefox/amo-metadata.json");

function usage() {
  return `Usage: npm run release:firefox -- [options]

Options:
  --mode package       Validate and create extension/source packages (default)
  --mode submit        Submit a listed version to AMO for review
  --confirm            Required with --mode submit
  --allow-new-listing  Required if no existing AMO listing has been confirmed
  --dry-run            Validate/package without calling AMO
  -h, --help           Show this help

AMO credentials are read only from WEB_EXT_API_KEY and WEB_EXT_API_SECRET.
`;
}

function assertCredential(name) {
  if (!isRealCredential(process.env[name])) {
    throw new Error(`Set ${name} to the AMO API credential before submitting.`);
  }
}

async function buildPackages() {
  const [manifest, metadata] = await Promise.all([
    readJson("manifest.json"),
    readJson("firefox/amo-metadata.json"),
  ]);
  if (manifest.browser_specific_settings?.gecko?.id !== FIREFOX_ID) {
    throw new Error(`manifest.json must use the stable Firefox ID ${FIREFOX_ID}.`);
  }
  if (!metadata.version?.license) {
    throw new Error("firefox/amo-metadata.json must specify the AMO version license.");
  }

  run("npm", ["run", "lint"]);
  run("npm", ["test"]);
  run("npm", ["run", "safari:check"]);
  run("npm", ["run", "firefox:package"]);

  const extensionZip = path.join(ROOT, `jike-polish-firefox-v${manifest.version}.zip`);
  const sourceZip = path.join(ROOT, `jike-polish-firefox-source-v${manifest.version}.zip`);
  const [extensionSize, sourceSize] = await Promise.all([
    assertNonEmptyFile(extensionZip, "Firefox release package"),
    assertNonEmptyFile(sourceZip, "Firefox source package"),
  ]);
  console.log(`Validated Firefox package: ${path.basename(extensionZip)} (${extensionSize} bytes)`);
  console.log(`Validated source package: ${path.basename(sourceZip)} (${sourceSize} bytes)`);
  return { extensionZip, sourceZip, version: manifest.version };
}

await runReleaseCli({
  parseOptions: { modes: ["package", "submit"], allowNewListing: true },
  usage,
  cleanGitError: "AMO submission requires a clean Git working tree.",
  build: buildPackages,
  dryRunMessage: (_options, { version }) => (
    `Dry run: would submit Firefox v${version} to AMO as ${FIREFOX_ID}.`
  ),
  publish: async (options, { sourceZip, version }) => {
    assertCredential("WEB_EXT_API_KEY");
    assertCredential("WEB_EXT_API_SECRET");
    if (!options.allowNewListing && process.env.AMO_EXISTING_LISTING !== FIREFOX_ID) {
      throw new Error(
        `Set AMO_EXISTING_LISTING=${FIREFOX_ID} after confirming the listing in Developer Hub, `
        + "or pass --allow-new-listing only for an intentional API-created first submission.",
      );
    }

    const signedArtifacts = path.join(ROOT, "build/firefox-signed");
    await rm(signedArtifacts, { recursive: true, force: true });
    run(nodeBin("web-ext"), [
      "sign",
      "--source-dir", path.join(ROOT, "build/firefox"),
      "--artifacts-dir", signedArtifacts,
      "--channel", "listed",
      "--amo-metadata", AMO_METADATA,
      "--upload-source-code", sourceZip,
      "--approval-timeout", "0",
      "--no-input",
      "--no-config-discovery",
    ]);

    console.log(`AMO update submitted: Firefox v${version}.`);
    console.log(`Review and complete listing fields at: ${AMO_DASHBOARD_URL}`);
  },
});

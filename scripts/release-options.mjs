import { parseArgs } from "node:util";

import { assertCleanGit } from "./script-utils.mjs";

/** Keep submission confirmation and supported flags consistent across stores. */
export function parseReleaseOptions(args, { modes = ["package", "upload", "submit"], allowNewListing = false } = {}) {
  const { values } = parseArgs({
    args,
    options: {
      mode: { type: "string", default: "package" },
      confirm: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      ...(allowNewListing ? { "allow-new-listing": { type: "boolean", default: false } } : {}),
    },
  });

  if (!modes.includes(values.mode)) {
    throw new Error(`--mode must be ${modes.join(", ")}.`);
  }
  if (values.mode === "submit" && !values.confirm && !values["dry-run"] && !values.help) {
    throw new Error("--mode submit requires --confirm.");
  }
  return {
    mode: values.mode,
    confirm: values.confirm,
    dryRun: values["dry-run"],
    help: values.help,
    ...(allowNewListing ? { allowNewListing: values["allow-new-listing"] } : {}),
  };
}

export async function runReleaseCli({
  args = process.argv.slice(2),
  parseOptions,
  usage,
  cleanGitError,
  build,
  dryRunMessage,
  publish,
}) {
  try {
    const options = parseReleaseOptions(args, parseOptions);
    if (options.help) {
      process.stdout.write(usage());
      return;
    }

    const usesApi = options.mode !== "package" && !options.dryRun;
    if (usesApi) assertCleanGit(cleanGitError);

    const artifact = await build(options);
    if (usesApi) assertCleanGit(cleanGitError);

    if (options.mode === "package" || options.dryRun) {
      if (options.dryRun && options.mode !== "package") {
        console.log(dryRunMessage(options, artifact));
      }
      return;
    }

    await publish(options, artifact);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

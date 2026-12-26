import { spawnSync } from "node:child_process";
import {
  chmod,
  copyFile,
  mkdir,
  readFile,
  rm,
  stat,
  utimes,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const ARCHIVE_MTIME = new Date("1980-01-01T00:00:00.000Z");

export function run(command, args, { cwd = ROOT, env = process.env, silent = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: silent ? "ignore" : "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed.`);
}

export function nodeBin(name) {
  return path.join(ROOT, "node_modules/.bin", process.platform === "win32" ? `${name}.cmd` : name);
}

export async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(ROOT, relativePath), "utf8"));
}

export async function validateProjectVersions() {
  const [manifest, packageJson, packageLock] = await Promise.all([
    readJson("manifest.json"),
    readJson("package.json"),
    readJson("package-lock.json"),
  ]);
  const versions = new Map([
    ["package.json", packageJson.version],
    ["package-lock.json", packageLock.version],
    ["package-lock.json packages['']", packageLock.packages?.[""]?.version],
  ]);
  for (const [source, version] of versions) {
    if (version !== manifest.version) {
      throw new Error(`Version mismatch: ${source}=${version}, manifest.json=${manifest.version}.`);
    }
  }
  return manifest;
}

export function createDemoFileMap(targetDir) {
  return new Map([
    ["edge/demo/launcher.html", `${targetDir}/launcher.html`],
    ["edge/demo/launcher.css", `${targetDir}/launcher.css`],
    ["edge/demo/index.html", `${targetDir}/index.html`],
    ["edge/demo/platform.css", `${targetDir}/platform.css`],
    ["safari/JikePolish/JikePolish/Resources/Style.css", `${targetDir}/style.css`],
    ["safari/JikePolish/JikePolish/Resources/Script.js", `${targetDir}/script.js`],
  ]);
}

export async function copyProjectFile(directory, source, destination = source) {
  const output = path.join(directory, destination);
  await mkdir(path.dirname(output), { recursive: true });
  await copyFile(path.join(ROOT, source), output);
}

export async function normalizeArchiveFiles(directory, files) {
  await Promise.all(files.map(async (file) => {
    const stagedFile = path.join(directory, file);
    await chmod(stagedFile, 0o644);
    await utimes(stagedFile, ARCHIVE_MTIME, ARCHIVE_MTIME);
  }));
}

export async function createDeterministicZip(directory, output, files) {
  await normalizeArchiveFiles(directory, files);
  await rm(output, { force: true });
  run("zip", ["-X", "-q", output, ...files], {
    cwd: directory,
    env: { ...process.env, TZ: "UTC" },
  });
}

export async function assertNonEmptyFile(file, label) {
  const fileStat = await stat(file);
  if (!fileStat.isFile() || fileStat.size === 0) {
    throw new Error(`${label} is empty: ${file}`);
  }
  return fileStat.size;
}

export function assertCleanGit(errorMessage) {
  const result = spawnSync("git", ["status", "--porcelain"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.status !== 0) throw new Error("Could not verify Git status.");
  if (result.stdout.trim()) throw new Error(errorMessage);
}

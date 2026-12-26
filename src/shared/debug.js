import { readStorage } from "./values.js";

const DEBUG = readStorage("JIKE_POLISH_DEBUG") === "1";

export function log(...args) {
  if (DEBUG) console.log("[jike-polish]", ...args);
}

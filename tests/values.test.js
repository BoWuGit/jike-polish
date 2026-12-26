import assert from "node:assert/strict";
import test from "node:test";

import {
  clamp,
  jikeProfileUrl,
  readStorage,
  safeHttpUrl,
  stringValue,
  writeStorage,
} from "../src/shared/values.js";

test("stringValue accepts only trimmed strings", () => {
  assert.equal(stringValue("  value  "), "value");
  assert.equal(stringValue(42), "");
  assert.equal(stringValue(null), "");
});

test("safeHttpUrl resolves HTTP URLs and rejects executable protocols", () => {
  assert.equal(
    safeHttpUrl(" /image.png ", "https://web.okjike.com/post/1"),
    "https://web.okjike.com/image.png",
  );
  assert.equal(safeHttpUrl("https://cdn.example/image.png"), "https://cdn.example/image.png");
  assert.equal(safeHttpUrl("javascript:alert(1)", "https://web.okjike.com"), "");
  assert.equal(safeHttpUrl("data:text/html,unsafe", "https://web.okjike.com"), "");
  assert.equal(safeHttpUrl("not a url"), "");
});

test("clamp bounds numbers to the given range", () => {
  assert.equal(clamp(5, 1, 10), 5);
  assert.equal(clamp(-2, 1, 10), 1);
  assert.equal(clamp(42, 1, 10), 10);
});

test("jikeProfileUrl encodes usernames and omits empty values", () => {
  assert.equal(jikeProfileUrl(" user name "), "https://web.okjike.com/u/user%20name");
  assert.equal(jikeProfileUrl(""), "");
  assert.equal(jikeProfileUrl(null), "");
});

test("readStorage and writeStorage tolerate restricted storage", (t) => {
  const previous = globalThis.localStorage;
  t.after(() => { globalThis.localStorage = previous; });

  const data = new Map();
  globalThis.localStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
  };
  writeStorage("k", "v");
  assert.equal(readStorage("k"), "v");
  assert.equal(readStorage("missing"), null);

  globalThis.localStorage = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
  };
  assert.equal(readStorage("k"), null);
  assert.doesNotThrow(() => writeStorage("k", "v"));
});

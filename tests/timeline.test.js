import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [new URL("../src/content/timeline.js", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "timeline",
});

function fixture(source = "/following", destination = source) {
  const events = new Map();
  const addEventListener = (name, callback) => events.set(name, callback);
  const location = new URL(source, "https://web.okjike.com");
  const viewport = { scrollTop: 30000 };
  const row = {
    top: 30120,
    querySelector: () => post,
    getBoundingClientRect: () => ({ top: row.top - viewport.scrollTop }),
  };
  const post = {
    parentElement: row,
    closest: (selector) => selector.includes("_post_") ? post : list,
    querySelector: () => ({ pathname: "/u/user", textContent: "Original post" }),
  };
  const list = {
    children: [{ querySelector: () => null }, row],
    matches: () => true,
    closest: () => viewport,
    querySelectorAll: () => [post],
  };
  row.parentElement = list;
  let mounted = false;
  let retry;
  let now = 0;
  const context = vm.createContext({
    location,
    document: {
      addEventListener,
      querySelector(selector) {
        if (selector.includes("_post_")) return mounted ? post : null;
        return mounted ? list : { closest: () => viewport, children: [], querySelectorAll: () => [] };
      },
    },
    window: { addEventListener },
    performance: { now: () => now },
    setTimeout: (callback) => { retry = callback; },
    clearTimeout: () => { retry = null; },
  });
  vm.runInContext(outputFiles[0].text, context);
  const checkRoute = context.timeline.installTimelineReturn();
  events.get("click")({ target: post });
  location.pathname = "/u/user/repost/123";
  checkRoute();
  viewport.scrollTop = 500;
  events.get("wheel")({ deltaX: 0, deltaY: 120 });
  location.pathname = destination;
  events.get("popstate")();
  mounted = true;
  function tick(elapsed = 80) {
    now += elapsed;
    const callback = retry;
    retry = null;
    callback?.();
  }
  return { events, list, row, viewport, tick };
}

test("returning to a profile restores the original row with or without a trailing slash", () => {
  for (const source of ["/u/user", "/u/user/"]) {
    const { row, viewport, tick } = fixture(source, "/u/user");
    row.top += 40;
    viewport.scrollTop = 31912;
    tick();
    assert.equal(viewport.scrollTop, 30040);
  }
});

test("profile restoration stays on the same user's posts and excludes gallery routes", () => {
  for (const [source, destination] of [
    ["/u/user", "/u/another"],
    ["/u/user", "/u/user/gallery"],
    ["/u/user/gallery", "/u/user/gallery"],
  ]) {
    const { viewport, tick } = fixture(source, destination);
    tick();
    assert.equal(viewport.scrollTop, 500);
  }
});

test("return waits for the feed and follows the clicked post through inserts and resizing", () => {
  const { list, row, viewport, tick } = fixture();
  list.children.unshift({});
  row.top += 6500;
  tick();
  assert.equal(viewport.scrollTop, 36500);
  list.querySelectorAll = () => [];
  row.querySelector = () => null;
  row.top += 250;
  tick();
  assert.equal(viewport.scrollTop, 36750);
});

test("scrolling after return cancels correction while the list loads", () => {
  const { events, viewport, tick } = fixture();
  events.get("wheel")({ deltaX: 0, deltaY: 120 });
  viewport.scrollTop = 800;
  tick();
  assert.equal(viewport.scrollTop, 800);
});

test("a slow return preserves the detail viewport and corrects subsequent layout shifts", () => {
  const { events, row, viewport, tick } = fixture();
  events.get("wheel")({ deltaX: 80, deltaY: 2 });
  assert.equal(viewport.scrollTop, 500);
  tick(3400);
  assert.equal(viewport.scrollTop, 30000);
  tick();
  viewport.scrollTop += 1350;
  tick(500);
  assert.equal(viewport.scrollTop, 30000);
  tick();
  row.top += 280;
  tick(2200);
  assert.equal(viewport.scrollTop, 30280);
  tick();
  tick(2600);
  viewport.scrollTop = 50;
  tick();
  assert.equal(viewport.scrollTop, 50);
});

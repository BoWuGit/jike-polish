import { MAIN_SCROLL_VIEWPORT_SELECTOR, POST_DETAIL_PATH } from "./constants.js";

const TIMELINE_PATH = /^\/(?:following|u\/[^/]+)\/?$/;
const POST = '[class*="_post_160sp_"]';
const LIST = '[class*="_root_1v88f_"]';
// Other extensions insert summaries ahead of the native text inside the wrapper.
const CONTENT = '[class*="_content_93yof_"]';
const MAX_WAIT_MS = 15000;
const SETTLE_MS = 2500;

function timelineRoute() {
  return location.pathname.replace(/\/$/, "") + location.search + location.hash;
}

// The feed keeps empty, sized rows for offscreen posts. Use the row until
// React mounts the post, then account for inserts above it when possible.
function postKey(post) {
  const author = post.querySelector('a[href*="/u/"]')?.pathname;
  const body = post.querySelector(CONTENT)?.textContent.trim().slice(0, 96);
  return author && body ? [author, body].join("\n") : null;
}

function findRow(list, saved) {
  const row = list.children[saved.index];
  if (!saved.key) return row;
  const current = row?.querySelector(POST);
  if (current && postKey(current) === saved.key) return row;
  let match;
  for (const post of list.querySelectorAll(POST)) {
    if (postKey(post) !== saved.key) continue;
    if (match) return row;
    match = post.parentElement;
  }
  if (!match) return row;
  // Keep the corrected index even if the matched post gets virtualized again.
  if (match !== row) saved.index = Array.prototype.indexOf.call(list.children, match);
  return match;
}

// popstate fires while the detail view still uses the same list class.
// Wait for feed rows before touching the viewport or timing stability.
function alignTimeline(saved) {
  const list = document.querySelector(POST)?.closest(LIST);
  const viewport = list?.closest(MAIN_SCROLL_VIEWPORT_SELECTOR);
  if (!viewport) return false;
  const row = findRow(list, saved);
  if (!row) {
    viewport.scrollTop = saved.top;
    return false;
  }

  const delta = row.getBoundingClientRect().top - saved.offset;
  if (Math.abs(delta) > 1) {
    viewport.scrollTop += delta;
    return false;
  }
  return !!row.querySelector(POST);
}

export function installTimelineReturn() {
  let saved;
  let timer;
  const cancel = () => {
    clearTimeout(timer);
    saved = null;
  };

  function restore() {
    if (timelineRoute() !== saved.route) return cancel();
    const aligned = alignTimeline(saved);
    const now = performance.now();
    saved.stableSince = aligned ? (saved.stableSince ?? now) : null;
    if (aligned && now - saved.stableSince >= SETTLE_MS) return cancel();
    // React, native history restoration and late image sizes can each
    // move the row after the first paint. Stop as soon as the reader acts.
    if (now >= saved.deadline) return cancel();
    timer = setTimeout(restore, 80);
  }

  function checkRoute() {
    if (!saved || saved.deadline) return;
    if (POST_DETAIL_PATH.test(location.pathname)) {
      saved.inDetail = true;
    } else if (timelineRoute() !== saved.route) {
      cancel();
    } else if (saved.inDetail) {
      saved.deadline = performance.now() + MAX_WAIT_MS;
      restore();
    }
  }

  document.addEventListener("click", (event) => {
    if (!TIMELINE_PATH.test(location.pathname)) return;
    cancel();
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const post = event.target.closest?.(POST);
    const row = post?.parentElement;
    const list = row?.parentElement;
    const viewport = list?.closest(MAIN_SCROLL_VIEWPORT_SELECTOR);
    if (!viewport || !list.matches(LIST)) return;
    saved = {
      route: timelineRoute(),
      index: Array.prototype.indexOf.call(list.children, row),
      key: postKey(post),
      offset: row.getBoundingClientRect().top,
      top: viewport.scrollTop,
    };
  }, true);

  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    window.addEventListener(type, (event) => {
      if (!saved || (saved.inDetail && !saved.deadline)) return;
      // A trackpad back swipe can finish after popstate.
      if (type === "wheel" && Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      cancel();
    }, { capture: true, passive: true });
  }
  window.addEventListener("popstate", checkRoute);
  return checkRoute;
}

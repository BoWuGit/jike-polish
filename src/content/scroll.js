import { focusWithoutScroll } from "../shared/dom.js";
import { MAIN_SCROLL_VIEWPORT_SELECTOR, WINDOW_SCROLL_BRIDGE_ID } from "./constants.js";
import { getOpenLightbox } from "./lightbox.js";
import { installTimelineReturn } from "./timeline.js";

const KEYBOARD_SCROLL_LINE_PX = 48;
const KEYBOARD_SCROLL_PAGE_RATIO = 0.9;
const SCROLL_SYNC_EPSILON = 1;

let scrollBridgeObserver = null;
let scrollBridgeRaf = 0;
let scrollBridgeNeedsFocus = false;
let bridgedMainScroller = null;
let keyboardScrollTarget = null;
let syncedMainScrollTop = null;
let syncedWindowScrollTop = null;

function getMainScrollViewport() {
  return Array.from(document.querySelectorAll(MAIN_SCROLL_VIEWPORT_SELECTOR))
    .find((element) => (
      element instanceof HTMLElement
      && element.scrollHeight > element.clientHeight + 4
    )) || null;
}

function getDocumentScroller() {
  return document.scrollingElement || document.documentElement;
}

function ensureWindowScrollBridgeSpacer() {
  let spacer = document.getElementById(WINDOW_SCROLL_BRIDGE_ID);
  if (spacer instanceof HTMLElement) return spacer;

  spacer = document.createElement("div");
  spacer.id = WINDOW_SCROLL_BRIDGE_ID;
  spacer.setAttribute("aria-hidden", "true");
  document.body.appendChild(spacer);
  return spacer;
}

function syncWindowScrollBridgeHeight(scroller) {
  const spacer = ensureWindowScrollBridgeSpacer();
  const documentClientHeight = getDocumentScroller().clientHeight
    || window.innerHeight
    || scroller.clientHeight;
  const scrollHeight = scroller.scrollHeight + documentClientHeight - scroller.clientHeight;
  const height = `${Math.ceil(Math.max(scrollHeight, documentClientHeight + 1))}px`;
  if (spacer.style.height !== height) spacer.style.height = height;
}

function syncWindowScrollToMainScroller(top) {
  const documentScroller = getDocumentScroller();
  if (Math.abs(documentScroller.scrollTop - top) > SCROLL_SYNC_EPSILON) {
    documentScroller.scrollTop = top;
  }
  syncedWindowScrollTop = documentScroller.scrollTop;
}

function handleMainScrollerBridgeScroll() {
  if (bridgedMainScroller?.scrollTop === syncedMainScrollTop) return;
  const scroller = syncWindowScrollBridge({ syncWindow: false });
  if (scroller) {
    syncedMainScrollTop = scroller.scrollTop;
    syncWindowScrollToMainScroller(scroller.scrollTop);
  }
}

function bindWindowScrollBridgeScroller(scroller) {
  if (bridgedMainScroller === scroller) return;
  bridgedMainScroller?.removeEventListener("scroll", handleMainScrollerBridgeScroll);
  bridgedMainScroller = scroller;
  syncedMainScrollTop = null;
  bridgedMainScroller.addEventListener("scroll", handleMainScrollerBridgeScroll, { passive: true });
}

function teardownWindowScrollBridge() {
  document.documentElement.classList.remove("jp-window-scroll-bridge");
  document.getElementById(WINDOW_SCROLL_BRIDGE_ID)?.remove();
  bridgedMainScroller?.removeEventListener("scroll", handleMainScrollerBridgeScroll);
  bridgedMainScroller = null;
  syncedMainScrollTop = null;
  syncedWindowScrollTop = null;
}

export function syncWindowScrollBridge({ syncWindow = true } = {}) {
  const scroller = getMainScrollViewport();
  if (!scroller) {
    teardownWindowScrollBridge();
    return null;
  }

  document.documentElement.classList.add("jp-window-scroll-bridge");
  syncWindowScrollBridgeHeight(scroller);
  const scrollerChanged = bridgedMainScroller !== scroller;
  bindWindowScrollBridgeScroller(scroller);
  // Layout/mutation callbacks can run after Vimium advances the document but
  // before its scroll event. Preserve that input until the event forwards it.
  if (syncWindow && (scrollerChanged || getDocumentScroller().scrollTop === syncedWindowScrollTop)) {
    syncedMainScrollTop = scroller.scrollTop;
    syncWindowScrollToMainScroller(scroller.scrollTop);
  }
  return scroller;
}

function handleWindowBridgeScroll() {
  const top = getDocumentScroller().scrollTop;
  if (top === syncedWindowScrollTop) return;
  const scroller = syncWindowScrollBridge({ syncWindow: false });
  if (!scroller) return;

  syncedWindowScrollTop = top;
  if (Math.abs(scroller.scrollTop - top) <= SCROLL_SYNC_EPSILON) return;
  // Ignore only the position we wrote, not every scroll in the next frame.
  // Vimium can advance its animation before our mirrored scroll event arrives.
  scroller.scrollTop = top;
  syncedMainScrollTop = scroller.scrollTop;
}

export function findScrollableContainer(startNode = document.body) {
  const start = startNode instanceof Element ? startNode : document.body;
  for (let element = start; element; element = element.parentElement) {
    const { overflowY } = getComputedStyle(element);
    if (
      (overflowY === "auto" || overflowY === "scroll")
      && element.scrollHeight > element.clientHeight + 4
    ) return element;
  }
  return getMainScrollViewport() || getDocumentScroller();
}

export function forwardWheelToScrollContainer(event, startNode) {
  const scroller = findScrollableContainer(startNode);
  if (!scroller) return;
  event.preventDefault();
  scroller.scrollBy({
    top: event.deltaY,
    left: event.deltaX,
    behavior: "auto",
  });
}

function isDocumentRootFocus(element) {
  return !element || element === document.body || element === document.documentElement;
}

function isEditableKeyboardTarget(element) {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  return !!element.closest(
    "input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='textbox']",
  );
}

function shouldFocusKeyboardScrollTarget(scroller) {
  if (!document.hasFocus() || getOpenLightbox()) return false;
  const active = document.activeElement;
  return isDocumentRootFocus(active) || active === scroller;
}

export function syncKeyboardScrollTarget({ focus = false } = {}) {
  const scroller = getMainScrollViewport();
  if (keyboardScrollTarget !== scroller) {
    keyboardScrollTarget?.classList.remove("jp-keyboard-scroll-target");
    keyboardScrollTarget = scroller;
  }
  if (!scroller) return null;

  scroller.classList.add("jp-keyboard-scroll-target");
  if (!scroller.hasAttribute("tabindex")) scroller.setAttribute("tabindex", "-1");
  if (focus && shouldFocusKeyboardScrollTarget(scroller)) focusWithoutScroll(scroller);
  return scroller;
}

function scheduleScrollBridgeSync(focus = false) {
  scrollBridgeNeedsFocus ||= focus;
  if (scrollBridgeRaf) return;

  scrollBridgeRaf = requestAnimationFrame(() => {
    scrollBridgeRaf = 0;
    const shouldFocus = scrollBridgeNeedsFocus;
    scrollBridgeNeedsFocus = false;
    syncKeyboardScrollTarget({ focus: shouldFocus });
    syncWindowScrollBridge();
  });
}

function keyboardScrollAction(scroller, event) {
  const pageStep = Math.max(1, Math.floor(scroller.clientHeight * KEYBOARD_SCROLL_PAGE_RATIO));
  switch (event.key) {
    case "ArrowDown": return { method: "scrollBy", top: KEYBOARD_SCROLL_LINE_PX };
    case "ArrowUp": return { method: "scrollBy", top: -KEYBOARD_SCROLL_LINE_PX };
    case "PageDown": return { method: "scrollBy", top: pageStep };
    case "PageUp": return { method: "scrollBy", top: -pageStep };
    case " ":
    case "Spacebar": return { method: "scrollBy", top: event.shiftKey ? -pageStep : pageStep };
    case "Home": return { method: "scrollTo", top: 0 };
    case "End": return { method: "scrollTo", top: scroller.scrollHeight };
    default: return null;
  }
}

function handleKeyboardScroll(event) {
  if (
    event.defaultPrevented
    || event.metaKey
    || event.ctrlKey
    || event.altKey
    || getOpenLightbox()
  ) return;

  const active = document.activeElement;
  if (isEditableKeyboardTarget(active)) return;
  const scroller = syncKeyboardScrollTarget();
  if (!scroller || !(isDocumentRootFocus(active) || active === scroller)) return;

  const action = keyboardScrollAction(scroller, event);
  if (!action) return;
  scroller[action.method]({ top: action.top, behavior: "auto" });
  event.preventDefault();
  if (document.activeElement !== scroller) focusWithoutScroll(scroller);
}

function forwardNativeHoverCardWheel(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const nativeCard = target.closest(
    ".mantine-HoverCard-dropdown, [class*='mantine-HoverCard-dropdown']",
  );
  if (nativeCard) forwardWheelToScrollContainer(event, nativeCard);
}

export function installScrollEnhancements() {
  syncKeyboardScrollTarget({ focus: true });
  syncWindowScrollBridge();
  scheduleScrollBridgeSync(true);

  window.addEventListener("scroll", handleWindowBridgeScroll, { passive: true });
  document.addEventListener("keydown", handleKeyboardScroll, { capture: true });
  document.addEventListener("wheel", forwardNativeHoverCardWheel, { passive: false, capture: true });

  if (scrollBridgeObserver) return;
  const checkTimelineRoute = installTimelineReturn();
  scrollBridgeObserver = new MutationObserver(() => {
    checkTimelineRoute();
    scheduleScrollBridgeSync();
  });
  scrollBridgeObserver.observe(document.body, { childList: true, subtree: true });
}

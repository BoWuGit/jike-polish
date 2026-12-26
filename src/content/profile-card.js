import { hasJikeAuthToken } from "../shared/jike-api.js";
import { log } from "../shared/debug.js";
import { QUOTE_AVATAR_SELECTOR, QUOTE_CONTENT_SELECTOR } from "../shared/jike-selectors.js";
import { POPUP_ID } from "./constants.js";
import { forwardWheelToScrollContainer } from "./scroll.js";
import { AUTH_EXPIRED, fetchUser } from "./profile-api.js";
import {
  applyPopupTheme,
  buildErrorCard,
  buildLoadingCard,
  buildProfileCard,
  positionCard,
} from "./profile-view.js";
import { getQuoteAuthorLink } from "./quote-author.js";

const PROFILE_LINK_SELECTOR = 'a[href*="/u/"]';
const PROFILE_HOVER_CONTENT_SELECTOR =
  '.jp-repost-source-author, [class*="_mentionUser_"], [class*="_name_1rdwv_"], [class*="_avatar_1rdwv_"], [class*="_root_1y0hs_"]';
const USER_CARD_TRIGGER_SELECTOR = '[class*="_userCard_"]';
const USER_CARD_MAX_ANCESTOR_DEPTH = 8;
const USER_CARD_MAX_HEIGHT = 220;
const USER_CARD_MIN_WIDTH = 120;
const SHOW_DELAY = 140;

let activeLink = null;
let hideTimer = null;
let hoverTimer = null;
let requestSequence = 0;

function isProfileHoverLink(element) {
  if (!(element instanceof Element)) return false;
  return element.matches(PROFILE_HOVER_CONTENT_SELECTOR)
    || !!element.querySelector(PROFILE_HOVER_CONTENT_SELECTOR);
}

function hasUserCardBounds(element) {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return true;
  return rect.width >= USER_CARD_MIN_WIDTH && rect.height <= USER_CARD_MAX_HEIGHT;
}

function isUserCardTrigger(element) {
  if (!(element instanceof HTMLElement) || !hasUserCardBounds(element)) return false;
  if (!element.matches(USER_CARD_TRIGGER_SELECTOR)) return false;
  return Array.from(element.querySelectorAll(PROFILE_LINK_SELECTOR)).some(isProfileHoverLink);
}

function findUserCardTrigger(element) {
  let node = element;
  for (
    let depth = 0;
    node && node !== document.body && depth < USER_CARD_MAX_ANCESTOR_DEPTH;
    depth += 1
  ) {
    if (isUserCardTrigger(node)) return node;
    node = node.parentElement;
  }
  return null;
}

function getProfileLink(element) {
  if (!(element instanceof Element)) return null;
  if (element.matches(PROFILE_LINK_SELECTOR)) return element;
  const links = Array.from(element.querySelectorAll(PROFILE_LINK_SELECTOR));
  return links.find(isProfileHoverLink) || links[0] || null;
}

function getLink(element, pointer) {
  if (!(element instanceof Element)) return null;
  // A nested quote's author takes precedence over an enclosing native user card.
  const sourceAuthor = element.closest("a.jp-repost-source-author");
  if (sourceAuthor) return sourceAuthor;
  const quoteAuthor = getQuoteAuthorLink(element, pointer);
  if (quoteAuthor) return quoteAuthor;
  const card = findUserCardTrigger(element);
  if (card) return card;
  const link = element.closest(PROFILE_LINK_SELECTOR);
  return link && isProfileHoverLink(link) ? link : null;
}

function extractId(link) {
  const profileLink = getProfileLink(link);
  if (!profileLink) return null;
  const match = (profileLink.getAttribute("href") || "").match(/\/u\/([^/?#]+)/i);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function cancelHide() {
  clearTimeout(hideTimer);
  hideTimer = null;
}

function cancelHover() {
  clearTimeout(hoverTimer);
  hoverTimer = null;
}

function closePopup() {
  requestSequence += 1;
  cancelHide();
  cancelHover();
  document.getElementById(POPUP_ID)?.remove();
  activeLink = null;
}

function hidePopupSoon() {
  cancelHide();
  hideTimer = setTimeout(closePopup, 160);
}

function forwardCustomPopupWheel(event) {
  const card = event.currentTarget;
  if (!(card instanceof HTMLElement)) return;

  const inner = card.querySelector(".jp-scroll");
  const scrollElement = inner instanceof HTMLElement ? inner : card;
  const overflowY = scrollElement.scrollHeight - scrollElement.clientHeight;
  if (overflowY > 1) {
    const atTop = scrollElement.scrollTop <= 0;
    const atBottom = scrollElement.scrollTop + scrollElement.clientHeight
      >= scrollElement.scrollHeight - 1;
    if ((event.deltaY < 0 && !atTop) || (event.deltaY > 0 && !atBottom)) {
      event.preventDefault();
      scrollElement.scrollTop += event.deltaY;
      return;
    }
  }

  forwardWheelToScrollContainer(event, activeLink instanceof Element ? activeLink : document.body);
}

function mountCard(card, anchor) {
  applyPopupTheme(card);
  document.body.appendChild(card);
  card.addEventListener("mouseenter", cancelHide);
  card.addEventListener("mouseleave", hidePopupSoon);
  card.addEventListener("wheel", forwardCustomPopupWheel, { passive: false });
  positionCard(card, anchor);
}

function scheduleShow(link, { immediate = false } = {}) {
  cancelHover();
  activeLink = link;
  const show = () => {
    hoverTimer = null;
    void showCard(link);
  };
  if (immediate) show();
  else hoverTimer = setTimeout(show, SHOW_DELAY);
}

async function showCard(link) {
  if (activeLink !== link) return;
  cancelHide();
  const id = extractId(link);
  if (!id) return;

  const sequence = ++requestSequence;
  log("hover", id);
  mountCard(buildLoadingCard(), link);
  if (!hasJikeAuthToken()) {
    mountCard(buildErrorCard("未检测到登录状态，无法加载用户资料。"), link);
    return;
  }

  const user = await fetchUser(id);
  if (sequence !== requestSequence || activeLink !== link) return;
  if (user === AUTH_EXPIRED) {
    mountCard(buildErrorCard("登录状态已过期，请刷新页面或重新登录后再试。"), link);
  } else if (!user) {
    mountCard(buildErrorCard("接口没有返回资料，可能是网络波动或页面结构已变更。"), link);
  } else {
    mountCard(buildProfileCard(user), link);
  }
}

function syncOpenPopupTheme() {
  const card = document.getElementById(POPUP_ID);
  if (card) applyPopupTheme(card);
}

export function installProfileCards() {
  const themeObserver = new MutationObserver(syncOpenPopupTheme);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-mantine-color-scheme", "data-theme"],
  });
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });

  function handleHover(event) {
    const link = getLink(event.target, event);
    if (link) {
      if (activeLink === link && (hoverTimer !== null || document.getElementById(POPUP_ID))) {
        cancelHide();
        return;
      }
      scheduleShow(link);
    } else if (activeLink && !event.target.closest?.(`#${POPUP_ID}`)) {
      cancelHover();
      if (hideTimer === null) hidePopupSoon();
    }
  }
  // Quote avatars and their text names share one popup. Capture before React's
  // native HoverCard handler so an avatar cannot open a second, differently sized card.
  for (const eventName of ["pointerover", "mouseover", "focusin"]) {
    document.addEventListener(eventName, (event) => {
      if (!(event.target instanceof Element)) return;
      const avatar = event.target.closest(QUOTE_AVATAR_SELECTOR);
      if (!avatar) return;
      event.stopPropagation();
      if (eventName === "mouseover") handleHover(event);
      else if (eventName === "focusin") scheduleShow(avatar, { immediate: true });
    }, true);
  }
  document.body.addEventListener("mouseover", handleHover);
  // Moving between the name and body text does not fire mouseover: both share one div.
  document.body.addEventListener("mousemove", (event) => {
    if (event.target instanceof Element && event.target.closest(QUOTE_CONTENT_SELECTOR)) {
      handleHover(event);
    }
  });
  document.body.addEventListener("focusin", (event) => {
    const link = getLink(event.target);
    if (link) scheduleShow(link, { immediate: true });
  });
  document.body.addEventListener("focusout", (event) => {
    if (!event.relatedTarget?.closest?.(`#${POPUP_ID}`)) hidePopupSoon();
  });
  document.body.addEventListener("mouseleave", hidePopupSoon);

  document.addEventListener("mousedown", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (
      !target.closest(`#${POPUP_ID}`)
      && !target.closest(PROFILE_LINK_SELECTOR)
      && !getLink(target)
    ) closePopup();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.getElementById(POPUP_ID)) closePopup();
  });
  window.addEventListener("resize", () => {
    const card = document.getElementById(POPUP_ID);
    if (card && activeLink) positionCard(card, activeLink);
  });
}

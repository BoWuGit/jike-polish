import {
  QUOTE_AVATAR_SELECTOR,
  QUOTE_CONTENT_SELECTOR,
  QUOTE_MAIN_SELECTOR,
} from "../shared/jike-selectors.js";

export const NATIVE_QUOTE_CONTENT_SELECTOR = QUOTE_CONTENT_SELECTOR;
export const NATIVE_QUOTE_AVATAR_SELECTOR = QUOTE_AVATAR_SELECTOR;

/** Native quote names are bare text nodes, so detect their bounds without changing React's DOM. */
export function getQuoteAuthorLink(element, pointer) {
  const directAvatar = element.closest(QUOTE_AVATAR_SELECTOR);
  if (directAvatar) return directAvatar;
  if (!pointer || !Number.isFinite(pointer.clientX) || !Number.isFinite(pointer.clientY)) return null;
  const content = element.closest(QUOTE_CONTENT_SELECTOR);
  const name = content?.firstChild;
  if (name?.nodeType !== Node.TEXT_NODE || !name.nextSibling?.textContent?.startsWith(":")) return null;
  const avatar = content.closest(QUOTE_MAIN_SELECTOR)?.querySelector(QUOTE_AVATAR_SELECTOR);
  if (!avatar) return null;

  const range = document.createRange();
  range.selectNodeContents(name);
  const overName = Array.from(range.getClientRects()).some((rect) => (
    pointer.clientX >= rect.left && pointer.clientX < rect.right
    && pointer.clientY >= rect.top && pointer.clientY < rect.bottom
  ));
  range.detach?.();
  return overName ? avatar : null;
}

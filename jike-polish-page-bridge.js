(() => {
  // src/shared/values.js
  function stringValue(value) {
    return typeof value === "string" ? value.trim() : "";
  }
  function safeHttpUrl(value, baseUrl = globalThis.location?.href) {
    const raw = stringValue(value);
    if (!raw) return "";
    try {
      const url = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }
  function jikeProfileUrl(username) {
    const id = stringValue(username);
    return id ? `https://web.okjike.com/u/${encodeURIComponent(id)}` : "";
  }
  function readStorage(key) {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
  function writeStorage(key, value) {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
    }
  }

  // src/page-bridge/gift-card.js
  function getGiftTarget(card) {
    for (let element = card; element; element = element.parentElement) {
      const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
      const data = element[key]?.children?.props?.data;
      if (data) return data.action === "USER_ENDOW" ? data.endowTarget : null;
    }
    return null;
  }
  function giftCommentPath(target) {
    const username = stringValue(target?.user?.username);
    if (target?.type !== "COMMENT" || !username || !target.id) return "";
    let link;
    try {
      link = new URL(target.link);
    } catch {
      return "";
    }
    if (link.protocol !== "jike:" || link.host !== "page.jk") return "";
    const postId = /^\/originalPost\/([a-zA-Z0-9]+)$/.exec(link.pathname)?.[1];
    if (!postId || link.searchParams.get("locateCommentId") !== target.id) return "";
    return `/u/${encodeURIComponent(username)}/post/${postId}/${encodeURIComponent(target.id)}`;
  }
  function handleGiftCardClick(event) {
    if (event.defaultPrevented || event.button !== 0) return;
    const card = event.target.closest?.("._targetCard_75bfh_32");
    if (!card) return;
    const path = giftCommentPath(getGiftTarget(card));
    if (!path) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey) window.open(path, "_blank", "noopener");
    else window.location.assign(path);
  }

  // src/shared/jike-selectors.js
  var QUOTE_CARD_SELECTOR = "._root_1kp3y_1";
  var QUOTE_MAIN_SELECTOR = "._main_1kp3y_9";
  var QUOTE_CONTENT_SELECTOR = "._content_1kp3y_20";

  // src/shared/debug.js
  var DEBUG = readStorage("JIKE_POLISH_DEBUG") === "1";
  function log(...args) {
    if (DEBUG) console.log("[jike-polish]", ...args);
  }

  // src/shared/jike-api.js
  var JIKE_API_ORIGIN = "https://api.ruguoapp.com";
  var API_BASE = `${JIKE_API_ORIGIN}/1.0`;
  var AUTH_REFRESH_PATH = "/app_auth_tokens.refresh";
  var authRefreshTask = null;
  function accessToken() {
    return readStorage("JK_ACCESS_TOKEN");
  }
  function refreshToken() {
    return readStorage("JK_REFRESH_TOKEN");
  }
  function deviceId() {
    return readStorage("JK_DEVICE_ID");
  }
  function jikeApiHeaders(token, extraHeaders = {}) {
    const headers = { ...extraHeaders, platform: "web" };
    if (token) headers["x-jike-access-token"] = token;
    const device = deviceId();
    if (device) headers["x-jike-device-id"] = device;
    return headers;
  }
  async function refreshAccessToken() {
    if (authRefreshTask) return authRefreshTask;
    const currentRefreshToken = refreshToken();
    if (!currentRefreshToken) return null;
    authRefreshTask = (async () => {
      try {
        const response = await fetch(`${JIKE_API_ORIGIN}${AUTH_REFRESH_PATH}`, {
          method: "POST",
          headers: jikeApiHeaders(null, {
            "x-jike-refresh-token": currentRefreshToken,
            "Content-Type": "application/json"
          }),
          body: "{}"
        });
        if (!response.ok) return null;
        const payload = await response.json();
        const nextAccessToken = stringValue(payload?.["x-jike-access-token"]);
        const nextRefreshToken = stringValue(payload?.["x-jike-refresh-token"]);
        if (!nextAccessToken || refreshToken() !== currentRefreshToken) return null;
        writeStorage("JK_ACCESS_TOKEN", nextAccessToken);
        if (nextRefreshToken) writeStorage("JK_REFRESH_TOKEN", nextRefreshToken);
        return nextAccessToken;
      } catch (error) {
        log("refresh err", error);
        return null;
      } finally {
        authRefreshTask = null;
      }
    })();
    return authRefreshTask;
  }
  async function requestJike(path, options = {}) {
    const { allowAnonymous = false, headers: extraHeaders, ...fetchOptions } = options;
    const url = new URL(path.replace(/^\/+/, ""), `${API_BASE}/`);
    if (url.origin !== JIKE_API_ORIGIN || !url.pathname.startsWith("/1.0/")) {
      throw new Error("Jike API requests must stay within the API origin and /1.0/ path.");
    }
    const sendRequest = (requestToken) => fetch(url, {
      ...fetchOptions,
      headers: jikeApiHeaders(requestToken, extraHeaders)
    });
    let token = accessToken();
    if (!token && !allowAnonymous) token = await refreshAccessToken();
    if (!token && !allowAnonymous) return null;
    let response = await sendRequest(token);
    if (response.status !== 401 || fetchOptions.signal?.aborted) return response;
    const currentToken = accessToken();
    if (allowAnonymous) token = null;
    else if (currentToken && currentToken !== token) token = currentToken;
    else token = await refreshAccessToken();
    if (fetchOptions.signal?.aborted) return response;
    if (!token && !allowAnonymous) return response;
    response = await sendRequest(token);
    return response;
  }

  // src/page-bridge/post-api.js
  var DETAIL_ENDPOINT_BY_TYPE = {
    ORIGINAL_POST: "originalPosts/get",
    REPOST: "reposts/get"
  };
  var detailRequests = /* @__PURE__ */ new Map();
  var videoUrlRequests = /* @__PURE__ */ new Map();
  function memoizeTruthyRequest(cache, key, load) {
    if (cache.has(key)) return cache.get(key);
    const request = load().then((result) => {
      if (!result) cache.delete(key);
      return result;
    });
    cache.set(key, request);
    return request;
  }
  function fetchPostDetail(data) {
    const endpoint = DETAIL_ENDPOINT_BY_TYPE[data.type];
    if (!endpoint) return Promise.resolve(null);
    const cacheKey = `${data.type}:${data.id}`;
    return memoizeTruthyRequest(detailRequests, cacheKey, () => requestJike(`${endpoint}?id=${encodeURIComponent(data.id)}`, {
      allowAnonymous: true
    }).then((response) => response?.ok ? response.json() : null).then((payload) => payload?.data || null).catch(() => null));
  }
  function embeddedVideoUrl(video) {
    const sources = Array.isArray(video?.source) ? video.source : [];
    for (const source of sources) {
      const url = safeHttpUrl(typeof source === "string" ? source : source?.url || source?.src);
      if (url) return url;
    }
    return "";
  }
  function fetchVideoUrl(source) {
    const embeddedUrl = embeddedVideoUrl(source.video);
    if (embeddedUrl) return Promise.resolve(embeddedUrl);
    const cacheKey = `${source.type}:${source.id}`;
    return memoizeTruthyRequest(videoUrlRequests, cacheKey, () => {
      const parameters = new URLSearchParams({ id: source.id, type: source.type });
      return requestJike(`mediaMeta/interactive?${parameters}`, {
        allowAnonymous: true,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      }).then((response) => response?.ok ? response.json() : null).then((payload) => safeHttpUrl(payload?.url)).catch(() => "");
    });
  }

  // src/shared/dom.js
  function focusWithoutScroll(element) {
    try {
      element.focus({ preventScroll: true });
    } catch {
      element.focus();
    }
  }
  function createSvgIconButton({ id, className, label, pathData, strokeLinejoin }) {
    const button = document.createElement("button");
    button.type = "button";
    if (id) button.id = id;
    if (className) button.className = className;
    if (label) {
      button.title = label;
      button.setAttribute("aria-label", label);
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.8");
    path.setAttribute("stroke-linecap", "round");
    if (strokeLinejoin) path.setAttribute("stroke-linejoin", strokeLinejoin);
    svg.appendChild(path);
    button.appendChild(svg);
    return button;
  }
  function stopEventPropagation(element, eventNames = ["click", "pointerdown", "keydown"]) {
    for (const eventName of eventNames) {
      element.addEventListener(eventName, (event) => event.stopPropagation());
    }
  }

  // src/shared/link-presentation.js
  function comparableText(value) {
    return value.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
  }
  function episodeTitle(title, author) {
    if (!author) return title;
    const expected = comparableText(author);
    for (const match of title.matchAll(/\s*[-–—|｜:：·•]+\s*/gu)) {
      const before = title.slice(0, match.index).trim();
      const after = title.slice(match.index + match[0].length).trim();
      if (after && comparableText(before) === expected) return after;
      if (before && comparableText(after) === expected) return before;
    }
    return title;
  }
  function linkPresentation(linkInfo) {
    const originalTitle = stringValue(linkInfo?.title);
    const isAudio = !!linkInfo?.audio && typeof linkInfo.audio === "object";
    const author = isAudio ? stringValue(linkInfo.audio.author) : "";
    const title = isAudio ? episodeTitle(stringValue(linkInfo.audio.title) || originalTitle, author) || author : originalTitle;
    return {
      title,
      author: comparableText(title) === comparableText(author) ? "" : author,
      originalTitle,
      isAudio
    };
  }

  // src/page-bridge/post-data.js
  function getReactFiber(element) {
    for (const key of Object.keys(element)) {
      if (key.startsWith("__reactFiber$")) return element[key];
    }
    return null;
  }
  function isPostLike(value) {
    return !!(value && typeof value === "object" && typeof value.id === "string" && typeof value.type === "string" && value.user && typeof value.user === "object");
  }
  function getQuoteData(card) {
    const fiber = getReactFiber(card);
    for (let node = fiber; node; node = node.return) {
      const props = node.memoizedProps || node.pendingProps;
      if (isPostLike(props?.data)) return props.data;
    }
    return null;
  }
  function pictureUrl(picture, count) {
    if (!picture) return "";
    if (count === 1) {
      return picture.middlePicUrl || picture.smallPicUrl || picture.thumbnailUrl || picture.picUrl || "";
    }
    return picture.smallPicUrl || picture.thumbnailUrl || picture.middlePicUrl || picture.picUrl || "";
  }
  function fullPictureUrl(picture) {
    return picture?.picUrl || pictureUrl(picture, 1);
  }
  function getPictures(data) {
    if (!Array.isArray(data?.pictures)) return [];
    return data.pictures.filter((picture) => pictureUrl(picture, data.pictures.length));
  }
  function linkPreviewImageUrl(linkInfo) {
    return stringValue(linkInfo?.pictureUrl) || stringValue(linkInfo?.audio?.coverUrl) || stringValue(linkInfo?.audio?.originCoverUrl);
  }
  function linkImageUrl(linkInfo) {
    return linkPreviewImageUrl(linkInfo) || stringValue(linkInfo?.brandLogoImage?.thumbnailUrl) || stringValue(linkInfo?.brandLogoImage?.smallPicUrl) || stringValue(linkInfo?.brandLogoImage?.picUrl);
  }
  function hasUsableLinkInfo(linkInfo) {
    if (!linkInfo || typeof linkInfo !== "object") return false;
    return !!(stringValue(linkInfo.title) || stringValue(linkInfo.linkUrl) || linkImageUrl(linkInfo));
  }
  function getLinkInfo(data) {
    return hasUsableLinkInfo(data?.linkInfo) ? data.linkInfo : null;
  }
  function getNativeLinkInfo(card) {
    for (let node = getReactFiber(card); node; node = node.return) {
      const props = node.memoizedProps || node.pendingProps;
      if (isPostLike(props?.data)) return null;
      if (hasUsableLinkInfo(props?.data)) return props.data;
    }
    return null;
  }
  function resolveSource(data, hasAttachment) {
    if (hasAttachment(data)) return data;
    if (hasAttachment(data?.target)) return data.target;
    return null;
  }
  function getMediaSource(data) {
    return resolveSource(data, (item) => getPictures(item).length > 0);
  }
  function getVideoSource(data) {
    return resolveSource(data, (item) => !!item?.video);
  }
  function getLinkSource(data) {
    return resolveSource(data, (item) => !!getLinkInfo(item));
  }
  function shouldFetchLinkImage(source) {
    const linkInfo = getLinkInfo(source);
    return isPostLike(source) && !!linkInfo && !linkPreviewImageUrl(linkInfo);
  }
  function hasOwn(value, key) {
    return !!value && Object.prototype.hasOwnProperty.call(value, key);
  }
  function shouldFetchDetail(data) {
    if (!isPostLike(data)) return false;
    if (data.type === "ORIGINAL_POST") return !hasOwn(data, "pictures");
    if (data.type === "REPOST") return !hasOwn(data, "target");
    return false;
  }

  // src/page-bridge/lightbox.js
  var LIGHTBOX_CLASS = "jp-repost-lightbox";
  var LIGHTBOX_PORTAL_SELECTOR = `.${LIGHTBOX_CLASS}`;
  var lightboxState = null;
  function createLightboxButton(className, label, pathData) {
    return createSvgIconButton({
      className: `yarl__button ${className}`,
      label,
      pathData,
      strokeLinejoin: "round"
    });
  }
  function createNavigationButton(className, label, pathData, delta) {
    const button = createLightboxButton(className, label, pathData);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      stepLightbox(delta);
    });
    return button;
  }
  function closeLightbox() {
    if (!lightboxState) return;
    const { opener, portal } = lightboxState;
    portal.remove();
    document.removeEventListener("keydown", handleLightboxKeydown);
    lightboxState = null;
    if (!opener?.isConnected) return;
    focusWithoutScroll(opener);
  }
  function renderLightboxSlide() {
    if (!lightboxState) return;
    const { image, count, prevButton, nextButton, pictures, index } = lightboxState;
    const picture = pictures[index];
    const imageUrl = safeHttpUrl(fullPictureUrl(picture));
    if (imageUrl) image.src = imageUrl;
    else image.removeAttribute("src");
    image.alt = `\u8F6C\u53D1\u539F\u5E16\u56FE\u7247 ${index + 1}`;
    if (picture.width) image.width = picture.width;
    else image.removeAttribute("width");
    if (picture.height) image.height = picture.height;
    else image.removeAttribute("height");
    count.textContent = `${index + 1} / ${pictures.length}`;
    prevButton.hidden = pictures.length <= 1;
    nextButton.hidden = pictures.length <= 1;
  }
  function stepLightbox(delta) {
    if (!lightboxState) return;
    const { pictures } = lightboxState;
    lightboxState.index = (lightboxState.index + delta + pictures.length) % pictures.length;
    renderLightboxSlide();
  }
  function trapLightboxFocus(event) {
    const { portal } = lightboxState;
    const controls = Array.from(
      portal.querySelectorAll("button:not([hidden]):not([disabled])")
    );
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    const focusOutside = !portal.contains(document.activeElement);
    if (event.shiftKey && (focusOutside || document.activeElement === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (focusOutside || document.activeElement === last)) {
      event.preventDefault();
      first.focus();
    }
  }
  function handleLightboxKeydown(event) {
    if (!lightboxState) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeLightbox();
      return;
    }
    if (event.key === "Tab") {
      trapLightboxFocus(event);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      stepLightbox(event.key === "ArrowLeft" ? -1 : 1);
    }
  }
  function openLightbox(pictures, index) {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.querySelector(LIGHTBOX_PORTAL_SELECTOR)?.remove();
    document.removeEventListener("keydown", handleLightboxKeydown);
    const portal = document.createElement("div");
    portal.className = `yarl__portal yarl__portal_open ${LIGHTBOX_CLASS}`;
    portal.setAttribute("role", "dialog");
    portal.setAttribute("aria-modal", "true");
    portal.setAttribute("aria-label", "\u56FE\u7247\u9884\u89C8");
    const container = document.createElement("div");
    container.className = "yarl__container jp-repost-lightbox-container";
    const toolbar = document.createElement("div");
    toolbar.className = "yarl__toolbar jp-repost-lightbox-toolbar";
    const closeButton = createLightboxButton(
      "yarl__button_close jp-repost-lightbox-close",
      "\u5173\u95ED\u56FE\u7247\u9884\u89C8",
      "M18 6 6 18M6 6l12 12"
    );
    closeButton.addEventListener("click", closeLightbox);
    toolbar.appendChild(closeButton);
    const prevButton = createNavigationButton(
      "yarl__navigation_prev jp-repost-lightbox-prev",
      "\u4E0A\u4E00\u5F20\u56FE\u7247",
      "M15 18l-6-6 6-6",
      -1
    );
    const nextButton = createNavigationButton(
      "yarl__navigation_next jp-repost-lightbox-next",
      "\u4E0B\u4E00\u5F20\u56FE\u7247",
      "M9 6l6 6-6 6",
      1
    );
    const slide = document.createElement("div");
    slide.className = "yarl__slide yarl__slide_current jp-repost-lightbox-slide";
    const image = document.createElement("img");
    image.className = "yarl__slide_image jp-repost-lightbox-image";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    slide.appendChild(image);
    const count = document.createElement("div");
    count.className = "jp-repost-lightbox-count";
    container.append(prevButton, slide, nextButton, count);
    portal.append(toolbar, container);
    portal.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(
        ".yarl__toolbar, .yarl__navigation_prev, .yarl__navigation_next, .yarl__slide_image"
      )) return;
      closeLightbox();
    });
    portal.addEventListener("wheel", (event) => event.preventDefault(), { passive: false });
    document.body.appendChild(portal);
    lightboxState = {
      portal,
      image,
      count,
      prevButton,
      nextButton,
      pictures,
      index,
      opener
    };
    document.addEventListener("keydown", handleLightboxKeydown);
    renderLightboxSlide();
    focusWithoutScroll(closeButton);
  }

  // src/page-bridge/quote-attachments.js
  var MEDIA_CLASS = "jp-repost-media";
  var MEDIA_ITEM_CLASS = "jp-repost-media-item";
  var MEDIA_IMAGE_CLASS = "jp-repost-media-img";
  var MEDIA_MORE_CLASS = "jp-repost-media-more";
  var VIDEO_CLASS = "jp-repost-video";
  var LINK_CLASS = "jp-repost-link";
  var LINK_IMAGE_CLASS = "jp-repost-link-image";
  var LINK_PLACEHOLDER_CLASS = "jp-repost-link-placeholder";
  var LINK_BODY_CLASS = "jp-repost-link-body";
  var LINK_TITLE_CLASS = "jp-repost-link-title";
  var LINK_FOOTER_CLASS = "jp-repost-link-footer";
  var ATTACHMENT_CLASSES = [LINK_CLASS, MEDIA_CLASS, VIDEO_CLASS, "jp-repost-source"];
  function getDirectChildByClass(card, className) {
    return Array.from(card.children).find((child) => child.classList?.contains(className)) || null;
  }
  function getAttachments(card) {
    return ATTACHMENT_CLASSES.map((className) => getDirectChildByClass(card, className)).filter(Boolean);
  }
  function syncAttachment(card, className, key, create) {
    const existing = getDirectChildByClass(card, className);
    if (!create) {
      existing?.remove();
      return null;
    }
    if (existing?.dataset.jpRepostKey === key) return existing;
    const attachment = create();
    attachment.dataset.jpRepostKey = key;
    if (existing) {
      existing.replaceWith(attachment);
      return attachment;
    }
    const index = ATTACHMENT_CLASSES.indexOf(className);
    const next = ATTACHMENT_CLASSES.slice(index + 1).map((name) => getDirectChildByClass(card, name)).find(Boolean);
    const previous = getAttachments(card).at(-1) || card.querySelector(QUOTE_MAIN_SELECTOR);
    card.insertBefore(attachment, next || previous?.nextSibling || null);
    return attachment;
  }
  function actualContentBottom(content) {
    const range = document.createRange();
    range.selectNodeContents(content);
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
    range.detach?.();
    if (!rects.length) return content.getBoundingClientRect().bottom;
    return Math.max(...rects.map((rect) => rect.bottom));
  }
  function syncAttachmentGapOffset(card) {
    const attachments = getAttachments(card);
    for (const attachment of attachments) {
      attachment.style.removeProperty("--jp-repost-attachment-offset");
    }
    if (!attachments.length) return;
    const main = card.querySelector(QUOTE_MAIN_SELECTOR);
    const content = card.querySelector(QUOTE_CONTENT_SELECTOR);
    if (!(main instanceof HTMLElement) || !(content instanceof HTMLElement)) return;
    const mainBottom = main.getBoundingClientRect().bottom;
    const contentBottom = actualContentBottom(content);
    const rowGap = Number.parseFloat(getComputedStyle(card).rowGap) || 0;
    const desiredGap = 15;
    const offset = Math.min(0, Math.round(contentBottom + desiredGap - mainBottom - rowGap));
    if (offset < 0) {
      attachments[0].style.setProperty("--jp-repost-attachment-offset", `${offset}px`);
    }
  }
  function openLightboxFromMedia(event, pictures, index) {
    event.preventDefault();
    event.stopPropagation();
    openLightbox(pictures, index);
  }
  function syncSingleImageWidth(media, picture) {
    const width = Number(picture?.width) || 0;
    const height = Number(picture?.height) || 0;
    if (width <= 0 || height <= 0) return;
    const ratio = width / height;
    const baseSize = 260;
    const maxHeight = 607;
    const displayWidth = ratio >= 1 ? baseSize * ratio : Math.min(baseSize, maxHeight * ratio);
    media.style.setProperty("--jp-repost-media-width", `${Math.round(displayWidth)}px`);
    media.style.setProperty("--jp-repost-media-aspect-ratio", `${width} / ${height}`);
  }
  function createLinkCard(linkInfo) {
    const presentation = linkPresentation(linkInfo);
    const href = safeHttpUrl(linkInfo?.linkUrl);
    const card = document.createElement(href ? "a" : "div");
    card.className = LINK_CLASS;
    card.classList.toggle("jp-audio-card", presentation.isAudio);
    if (href) {
      card.href = href;
      card.target = "_blank";
      card.rel = "noopener noreferrer";
    }
    stopEventPropagation(card);
    const imageUrl = safeHttpUrl(linkImageUrl(linkInfo));
    if (imageUrl) {
      const image = document.createElement("img");
      image.className = LINK_IMAGE_CLASS;
      image.loading = "lazy";
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
      image.alt = "";
      image.src = imageUrl;
      card.appendChild(image);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = LINK_PLACEHOLDER_CLASS;
      placeholder.textContent = "\u2197";
      card.appendChild(placeholder);
    }
    const body = document.createElement("div");
    body.className = LINK_BODY_CLASS;
    const title = document.createElement("div");
    title.className = LINK_TITLE_CLASS;
    title.textContent = presentation.title || href || "\u6253\u5F00\u94FE\u63A5";
    title.title = presentation.originalTitle || title.textContent;
    body.appendChild(title);
    const footer = document.createElement("div");
    footer.className = LINK_FOOTER_CLASS;
    footer.textContent = presentation.author;
    if (!footer.textContent) footer.setAttribute("aria-hidden", "true");
    body.appendChild(footer);
    card.appendChild(body);
    return card;
  }
  function renderLink(card, source) {
    const info = getLinkInfo(source);
    const key = info && JSON.stringify([
      source.type,
      source.id,
      safeHttpUrl(info.linkUrl),
      linkPresentation(info),
      safeHttpUrl(linkImageUrl(info))
    ]);
    syncAttachment(card, LINK_CLASS, key, info ? () => createLinkCard(info) : null);
  }
  function createMediaItem(picture, index, pictures, thumbnailCount) {
    const item = document.createElement("div");
    item.className = MEDIA_ITEM_CLASS;
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    item.setAttribute("aria-label", `\u6253\u5F00\u8F6C\u53D1\u539F\u5E16\u56FE\u7247 ${index + 1}`);
    item.addEventListener(
      "click",
      (event) => openLightboxFromMedia(event, pictures, index),
      true
    );
    item.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        openLightboxFromMedia(event, pictures, index);
      }
    });
    const image = document.createElement("img");
    image.className = MEDIA_IMAGE_CLASS;
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.alt = `\u8F6C\u53D1\u539F\u5E16\u56FE\u7247 ${index + 1}`;
    const thumbnailUrl = safeHttpUrl(pictureUrl(picture, thumbnailCount));
    if (thumbnailUrl) image.src = thumbnailUrl;
    image.dataset.fullSrc = safeHttpUrl(fullPictureUrl(picture));
    if (picture.width) image.dataset.width = String(picture.width);
    if (picture.height) image.dataset.height = String(picture.height);
    item.appendChild(image);
    if (index === 3 && pictures.length > thumbnailCount) {
      const more = document.createElement("span");
      more.className = MEDIA_MORE_CLASS;
      more.textContent = `+${pictures.length - thumbnailCount}`;
      item.appendChild(more);
    }
    return item;
  }
  function renderMedia(card, source) {
    const pictures = getPictures(source);
    const key = source && JSON.stringify([
      source.type,
      source.id,
      pictures.map((picture) => [
        pictureUrl(picture, Math.min(pictures.length, 4)),
        fullPictureUrl(picture),
        picture.width,
        picture.height
      ])
    ]);
    syncAttachment(card, MEDIA_CLASS, key, pictures.length ? () => {
      const shownPictures = pictures.slice(0, 4);
      const media = document.createElement("div");
      media.className = MEDIA_CLASS;
      media.dataset.count = String(shownPictures.length);
      media.dataset.total = String(pictures.length);
      if (shownPictures.length === 1) syncSingleImageWidth(media, shownPictures[0]);
      shownPictures.forEach((picture, index) => {
        media.appendChild(createMediaItem(picture, index, pictures, shownPictures.length));
      });
      return media;
    } : null);
  }
  function renderVideo(card, source, url) {
    const poster = safeHttpUrl(source?.video?.thumbnailUrl);
    const key = source && JSON.stringify([source.type, source.id, url]);
    const video = syncAttachment(card, VIDEO_CLASS, key, url ? () => {
      const video2 = document.createElement("video");
      video2.className = VIDEO_CLASS;
      video2.controls = true;
      video2.muted = true;
      video2.playsInline = true;
      video2.preload = "metadata";
      video2.src = url;
      video2.setAttribute("aria-label", "\u8F6C\u53D1\u539F\u5E16\u89C6\u9891");
      stopEventPropagation(video2);
      return video2;
    } : null);
    if (video) {
      if (poster) video.poster = poster;
      else video.removeAttribute("poster");
    }
  }

  // src/page-bridge/quote-source.js
  function renderQuoteSource(card, source) {
    const user = source?.user;
    const name = stringValue(user?.screenName) || "\u672A\u77E5\u4F5C\u8005";
    const avatar = safeHttpUrl(user?.avatarImage?.thumbnailUrl || user?.profileImageUrl);
    const content = stringValue(source?.content);
    const profileHref = jikeProfileUrl(user?.username);
    const path = source?.type === "REPOST" ? "repost" : "post";
    const href = source && profileHref ? `${profileHref}/${path}/${encodeURIComponent(source.id)}` : "";
    const key = source && JSON.stringify([source.type, source.id]);
    const section = syncAttachment(card, "jp-repost-source", key, source ? () => {
      const section2 = document.createElement("section");
      section2.className = "jp-repost-source";
      stopEventPropagation(section2);
      return section2;
    } : null);
    if (!section) return null;
    const previewKey = JSON.stringify([name, avatar, content, href]);
    if (section.dataset.jpSourcePreviewKey !== previewKey) {
      section.setAttribute("aria-label", `${name}\u7684${source.type === "REPOST" ? "\u8F6C\u53D1" : "\u52A8\u6001"}`);
      const preview = document.createElement("div");
      preview.className = "jp-repost-source-preview";
      const avatarLink = document.createElement(profileHref ? "a" : "span");
      avatarLink.className = "jp-repost-source-avatar jp-repost-source-author";
      if (profileHref) {
        avatarLink.href = profileHref;
        avatarLink.setAttribute("aria-label", `\u67E5\u770B${name}\u7684\u8D44\u6599`);
      }
      if (avatar) {
        const image = document.createElement("img");
        image.src = avatar;
        image.alt = "";
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        avatarLink.appendChild(image);
      } else {
        avatarLink.textContent = Array.from(name)[0];
      }
      preview.appendChild(avatarLink);
      const body = document.createElement("div");
      body.className = "jp-repost-source-body";
      const author = document.createElement(profileHref ? "a" : "span");
      author.className = "jp-repost-source-name jp-repost-source-author";
      if (profileHref) author.href = profileHref;
      author.textContent = name;
      body.appendChild(author);
      if (content) {
        const text = document.createElement(href ? "a" : "div");
        text.className = "jp-repost-source-content";
        if (href) text.href = href;
        text.textContent = content;
        body.appendChild(text);
      }
      preview.appendChild(body);
      const existing = section.querySelector(".jp-repost-source-preview");
      if (existing) existing.replaceWith(preview);
      else section.insertBefore(preview, section.children[0] || null);
      section.dataset.jpSourcePreviewKey = previewKey;
    }
    return section;
  }

  // src/page-bridge/quote-card.js
  var QUOTE_CARD_SELECTOR2 = QUOTE_CARD_SELECTOR;
  var cardSyncs = /* @__PURE__ */ new WeakMap();
  async function syncQuoteCard(card) {
    if (!(card instanceof HTMLElement)) return;
    const data = getQuoteData(card);
    if (!isPostLike(data)) return;
    const sync = {};
    cardSyncs.set(card, sync);
    const isCurrent = () => document.contains(card) && cardSyncs.get(card) === sync && getQuoteData(card) === data;
    let mediaSource = getMediaSource(data);
    let videoSource = getVideoSource(data);
    let linkSource = getLinkSource(data);
    let target = data.type === "REPOST" ? data.target : null;
    if (shouldFetchDetail(data)) {
      const detail = await fetchPostDetail(data);
      if (!isCurrent()) return;
      if (data.type === "REPOST") target = detail?.target;
      mediaSource ||= getMediaSource(detail);
      videoSource ||= getVideoSource(detail);
      linkSource ||= getLinkSource(detail);
    }
    const videoUrlTask = videoSource ? fetchVideoUrl(videoSource) : Promise.resolve("");
    if (shouldFetchLinkImage(linkSource)) {
      const detail = await fetchPostDetail(linkSource);
      if (!isCurrent()) return;
      const detailedLinkSource = getLinkSource(detail);
      if (linkImageUrl(getLinkInfo(detailedLinkSource))) linkSource = detailedLinkSource;
    }
    const sourceCard = renderQuoteSource(card, isPostLike(target) ? target : null);
    const renderForOwner = (source, render) => {
      const onTarget = !!(sourceCard && source && source.type === target.type && source.id === target.id);
      render(card, onTarget ? null : source);
      if (sourceCard) render(sourceCard, onTarget ? source : null);
    };
    renderForOwner(linkSource, renderLink);
    renderForOwner(mediaSource, renderMedia);
    syncAttachmentGapOffset(card);
    const videoUrl = await videoUrlTask;
    if (!isCurrent()) return;
    renderForOwner(videoSource, (container, source) => renderVideo(container, source, source ? videoUrl : ""));
    syncAttachmentGapOffset(card);
  }

  // src/page-bridge/link-card.js
  var NATIVE_LINK_CARD_SELECTOR = "._root_8timl_1";
  function syncNativeLinkCard(card) {
    const info = getNativeLinkInfo(card);
    const presentation = linkPresentation(info);
    card.classList.toggle("jp-audio-card", presentation.isAudio);
    if (!presentation.isAudio) return;
    const title = card.querySelector("._header_8timl_20");
    const footer = card.querySelector("._footer_8timl_31");
    const author = footer?.firstElementChild;
    if (title && presentation.title) {
      if (title.textContent !== presentation.title) title.textContent = presentation.title;
      title.title = presentation.originalTitle || presentation.title;
    }
    if (author && author.textContent !== presentation.author) author.textContent = presentation.author;
    footer?.classList.toggle("jp-audio-footer-empty", !footer.textContent.trim());
  }

  // src/jike-polish-page-bridge.js
  var BRIDGE_KEY = "__JIKE_POLISH_REPOST_MEDIA_BRIDGE__";
  var WARMUP_SCAN_DELAYS = [120, 360, 800, 1600, 3e3, 5e3];
  var PERIODIC_SCAN_DELAY = 1800;
  function installPageBridge() {
    const existingBridge = window[BRIDGE_KEY];
    if (typeof existingBridge?.rescan === "function") {
      existingBridge.rescan();
      return;
    }
    const bridge = { rescan: null };
    window[BRIDGE_KEY] = bridge;
    let scanTimer = 0;
    function scanCards() {
      for (const card of document.querySelectorAll(NATIVE_LINK_CARD_SELECTOR)) {
        syncNativeLinkCard(card);
      }
      for (const card of document.querySelectorAll(QUOTE_CARD_SELECTOR2)) {
        void syncQuoteCard(card);
      }
    }
    function scheduleScan() {
      if (scanTimer) return;
      scanTimer = setTimeout(() => {
        scanTimer = 0;
        scanCards();
      }, 32);
    }
    function scheduleWarmupScans() {
      scheduleScan();
      for (const delay of WARMUP_SCAN_DELAYS) setTimeout(scheduleScan, delay);
    }
    document.addEventListener("click", handleGiftCardClick, true);
    bridge.rescan = scheduleWarmupScans;
    scheduleWarmupScans();
    window.addEventListener("pageshow", scheduleWarmupScans);
    setInterval(scheduleScan, PERIODIC_SCAN_DELAY);
    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true });
  }
  installPageBridge();
})();

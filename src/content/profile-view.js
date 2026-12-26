import { clamp, jikeProfileUrl, safeHttpUrl, stringValue } from "../shared/values.js";
import { POPUP_ID } from "./constants.js";
import { toggleFollow } from "./profile-api.js";
import { getProfileSponsorIcons, getProfileTags } from "./profile-presentation.js";

function isDarkModeActive() {
  const root = document.documentElement;
  const body = document.body;
  if (root.getAttribute("data-mantine-color-scheme") === "dark") return true;
  if (root.getAttribute("data-theme") === "dark") return true;
  if (root.classList.contains("dark") || body?.classList.contains("dark")) return true;

  const background = getComputedStyle(body || root).backgroundColor || "";
  const match = background.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!match) return false;
  const [red, green, blue] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  return luminance < 0.45;
}

export function applyPopupTheme(card) {
  const dark = isDarkModeActive();
  card.classList.toggle("jp-dark", dark);
  const sponsor = card.querySelector(".jp-sponsor-icon");
  if (sponsor) sponsor.src = dark ? sponsor.dataset.darkSrc : sponsor.dataset.lightSrc;
}

export function positionCard(card, anchor) {
  const anchorRect = anchor.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  const maxLeft = Math.max(10, window.innerWidth - cardRect.width - 10);
  const left = clamp(anchorRect.left, 10, maxLeft);
  let top = anchorRect.bottom + 8;
  if (top + cardRect.height > window.innerHeight - 10) {
    top = Math.max(10, anchorRect.top - cardRect.height - 8);
  }
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

function createPopupShell() {
  document.getElementById(POPUP_ID)?.remove();
  const card = document.createElement("div");
  card.id = POPUP_ID;
  return card;
}

function appendTag(container, { text, imageUrl, gender }) {
  const tag = document.createElement("span");
  tag.className = `jp-tag${gender ? ` jp-gender-${gender}` : ""}`;
  if (imageUrl) {
    const image = document.createElement("img");
    image.src = imageUrl;
    image.alt = gender === "m" ? "男" : gender === "f" ? "女" : text;
    image.referrerPolicy = "no-referrer";
    tag.appendChild(image);
  }
  if (text) tag.appendChild(document.createTextNode(text));
  container.appendChild(tag);
}

function bindFollowButton(button, user) {
  if (user.isSelf) {
    button.remove();
    return;
  }

  let isFollowing = !!user.following;
  const renderFollowState = () => {
    button.textContent = isFollowing ? "已关注" : "关注";
    button.classList.toggle("jp-following", isFollowing);
  };
  renderFollowState();
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    button.disabled = true;
    const updated = await toggleFollow(user.username, isFollowing);
    if (updated) {
      isFollowing = !isFollowing;
      renderFollowState();
    }
    button.disabled = false;
  });
}

export function buildLoadingCard() {
  const card = createPopupShell();
  card.innerHTML = `
    <div class="jp-scroll">
      <div class="jp-head">
        <div class="jp-skeleton jp-skeleton-avatar"></div>
        <div class="jp-info jp-skeleton-group">
          <div class="jp-skeleton jp-skeleton-line jp-skeleton-name"></div>
          <div class="jp-skeleton jp-skeleton-line jp-skeleton-meta"></div>
        </div>
      </div>
      <div class="jp-tags">
        <span class="jp-skeleton jp-skeleton-chip"></span>
        <span class="jp-skeleton jp-skeleton-chip jp-skeleton-chip-wide"></span>
      </div>
      <div class="jp-skeleton jp-skeleton-line"></div>
      <div class="jp-skeleton jp-skeleton-line jp-skeleton-line-short"></div>
      <div class="jp-skeleton jp-skeleton-button"></div>
    </div>
  `;
  return card;
}

export function buildErrorCard(message) {
  const card = createPopupShell();
  card.innerHTML = `
    <div class="jp-scroll">
      <div class="jp-status">
        <div class="jp-status-title">资料暂时不可用</div>
        <div class="jp-status-text"></div>
      </div>
    </div>
  `;
  card.querySelector(".jp-status-text").textContent = message;
  return card;
}

export function buildProfileCard(user) {
  const card = createPopupShell();
  card.innerHTML = `
    <div class="jp-scroll">
      <div class="jp-head">
        <a class="jp-av-link"><img class="jp-av" alt=""><img class="jp-sponsor-icon" alt="赞助者"></a>
        <div class="jp-info">
          <a class="jp-name"><span class="jp-screen-name"></span></a>
          <div class="jp-stats">
            <span><b class="jp-following-count"></b><span>关注</span></span>
            <span><b class="jp-follower-count"></b><span>被关注</span></span>
          </div>
        </div>
      </div>
      <div class="jp-tags"></div>
      <div class="jp-bio"></div>
      <button class="jp-follow" type="button"></button>
    </div>
  `;

  const url = jikeProfileUrl(user.username);
  if (url) {
    card.querySelectorAll(".jp-av-link, .jp-name").forEach((link) => {
      link.href = url;
    });
  }
  const avatarUrl = safeHttpUrl(
    user.avatarImage?.thumbnailUrl || user.avatarImage?.picUrl,
  );
  const avatar = card.querySelector(".jp-av");
  if (avatarUrl) avatar.src = avatarUrl;
  else avatar.remove();
  const sponsor = card.querySelector(".jp-sponsor-icon");
  const sponsorIcons = getProfileSponsorIcons(user);
  if (sponsorIcons.light) {
    sponsor.dataset.lightSrc = sponsorIcons.light;
    sponsor.dataset.darkSrc = sponsorIcons.dark;
  } else sponsor.remove();
  card.querySelector(".jp-screen-name").textContent = stringValue(user.screenName);
  card.querySelector(".jp-following-count").textContent = String(user.statsCount?.followingCount ?? 0);
  card.querySelector(".jp-follower-count").textContent = String(
    user.statsCount?.followedCount ?? user.statsCount?.followerCount ?? 0,
  );

  const tags = card.querySelector(".jp-tags");
  for (const tag of getProfileTags(user)) appendTag(tags, tag);
  if (!tags.children.length) tags.remove();

  const bio = card.querySelector(".jp-bio");
  bio.textContent = stringValue(user.bio || user.briefIntro);
  if (!bio.textContent) bio.remove();

  bindFollowButton(card.querySelector(".jp-follow"), user);
  return card;
}

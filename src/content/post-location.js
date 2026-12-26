const POST_LOCATION_SELECTOR = "._locationContainer_1mslw_69";

function syncPostLocationTooltip(element) {
  if (!(element instanceof Element)) return;
  const location = element.closest(POST_LOCATION_SELECTOR);
  if (!(location instanceof HTMLElement)) return;
  const label = location.querySelector(":scope > span");
  if (!(label instanceof HTMLElement)) return;

  if (label.scrollWidth > label.clientWidth + 1) {
    location.title = label.textContent?.trim() || "";
  } else {
    location.removeAttribute("title");
  }
}

export function installPostLocationTooltips() {
  document.querySelectorAll(POST_LOCATION_SELECTOR).forEach(syncPostLocationTooltip);
  document.body.addEventListener("mouseover", (event) => syncPostLocationTooltip(event.target));
}

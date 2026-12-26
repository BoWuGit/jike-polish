export function focusWithoutScroll(element) {
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
}

export function createSvgIconButton({ id, className, label, pathData, strokeLinejoin }) {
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

export function stopEventPropagation(element, eventNames = ["click", "pointerdown", "keydown"]) {
  for (const eventName of eventNames) {
    element.addEventListener(eventName, (event) => event.stopPropagation());
  }
}

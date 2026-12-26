import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [new URL("../src/content/lightbox.js", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "lightbox",
});

function fixture() {
  const docListeners = new Map();
  const byId = new Map();

  class Element {
    children = [];
    dataset = {};
    style = {};
    clientWidth = 400;
    clientHeight = 300;
    listeners = new Map();
    captured = new Set();
    className = "";
    classList = {
      add: (...names) => {
        const set = new Set(this.className.split(" ").filter(Boolean));
        for (const name of names) set.add(name);
        this.className = [...set].join(" ");
      },
      remove: (...names) => {
        const set = new Set(this.className.split(" ").filter(Boolean));
        for (const name of names) set.delete(name);
        this.className = [...set].join(" ");
      },
      toggle: (name, enabled) => {
        if (enabled) this.classList.add(name);
        else this.classList.remove(name);
      },
    };
    set id(value) {
      this._id = value;
      if (value) byId.set(value, this);
    }
    get id() { return this._id; }
    setAttribute(name, value) { this[name] = value; }
    appendChild(child) { this.children.push(child); child.parentElement = this; }
    insertBefore(child, next) {
      const index = next ? this.children.indexOf(next) : this.children.length;
      this.children.splice(Math.max(0, index), 0, child);
      child.parentElement = this;
    }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    setPointerCapture(id) { this.captured.add(id); }
    hasPointerCapture(id) { return this.captured.has(id); }
    releasePointerCapture(id) { this.captured.delete(id); }
    closest() { return null; }
    contains(node) { return node === this || node === image || node === toolbar; }
    querySelector(selector) {
      if (selector.startsWith("#")) return byId.get(selector.slice(1)) || null;
      if (selector === ".yarl__toolbar") return toolbar;
      if (selector.includes("yarl__slide_image")) return image;
      return null;
    }
    emit(type, event = {}) {
      this.listeners.get(type)?.({
        currentTarget: this,
        target: this,
        preventDefault() {},
        stopPropagation() {},
        ...event,
      });
    }
  }

  class HTMLButtonElement extends Element {}
  const portal = new Element();
  const toolbar = new Element();
  const image = new Element();
  const frames = [];

  const document = {
    body: new Element(),
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => tag === "button" ? new HTMLButtonElement() : new Element(),
    createElementNS: () => new Element(),
    contains: (node) => node === image,
    querySelector: (selector) => selector === ".yarl__portal.yarl__portal_open" ? portal : null,
    addEventListener: (type, listener) => docListeners.set(type, listener),
  };

  const context = vm.createContext({
    document,
    window: { innerHeight: 800 },
    Element,
    HTMLElement: Element,
    HTMLButtonElement,
    DocumentFragment: class {},
    MutationObserver: class { observe() {} },
    requestAnimationFrame: (callback) => frames.push(callback),
  });
  vm.runInContext(outputFiles[0].text, context);
  context.lightbox.installLightboxZoom();
  for (const frame of frames.splice(0)) frame();

  const pressKey = (key, extra = {}) => {
    docListeners.get("keydown")({
      key,
      preventDefault() {},
      stopPropagation() {},
      ...extra,
    });
  };
  return { image, toolbar, byId, pressKey };
}

test("lightbox zoom buttons and keyboard shortcuts clamp between 1x and 6x", () => {
  const { image, byId, pressKey } = fixture();
  const zoomIn = byId.get("jike-polish-lightbox-zoom-in");
  const zoomOut = byId.get("jike-polish-lightbox-zoom-out");
  assert.equal(zoomOut.disabled, true);
  assert.equal(zoomIn.disabled, false);

  pressKey("+");
  assert.equal(image.style.transform, "translate3d(0px, 0px, 0) scale(2)");
  assert.equal(zoomOut.disabled, false);

  for (let i = 0; i < 20; i += 1) pressKey("+");
  assert.equal(image.style.transform, "translate3d(0px, 0px, 0) scale(6)");
  assert.equal(zoomIn.disabled, true);

  pressKey("0");
  assert.equal(image.style.transform, "translate3d(0px, 0px, 0) scale(1)");
  assert.equal(zoomOut.disabled, true);
});

test("lightbox pointer drag clamps offset and ends on lostpointercapture", () => {
  const { image, pressKey } = fixture();
  pressKey("+"); // 2x => maxX = 200, maxY = 150
  image.emit("pointerdown", { button: 0, pointerId: 7, clientX: 100, clientY: 100 });
  assert.equal(image.hasPointerCapture(7), true);
  assert.equal(image.style.cursor, "grabbing");

  image.emit("pointermove", { pointerId: 7, clientX: 999, clientY: -999 });
  assert.equal(image.style.transform, "translate3d(200px, -150px, 0) scale(2)");

  image.emit("lostpointercapture", { pointerId: 7 });
  assert.equal(image.style.cursor, "grab");

  // Moving after pointer capture is lost must not pan further.
  image.emit("pointermove", { pointerId: 7, clientX: -500, clientY: 500 });
  assert.equal(image.style.transform, "translate3d(200px, -150px, 0) scale(2)");
});

test("Escape resets lightbox zoom and inline styles", () => {
  const { image, pressKey } = fixture();
  pressKey("+");
  pressKey("ArrowUp");
  assert.match(image.style.transform, /scale\(2\)/);
  pressKey("Escape");
  assert.equal(image.style.transform, "");
  assert.equal(image.style.cursor, "");
});

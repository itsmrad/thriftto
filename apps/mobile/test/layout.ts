import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseHTML } = require(
  require.resolve("linkedom", {
    paths: [new URL("../../../packages/capture", import.meta.url).pathname],
  }),
) as typeof import("linkedom");

const defaults: Record<string, string> = {
  position: "static",
  "z-index": "auto",
  opacity: "1",
  "pointer-events": "auto",
  "background-color": "rgba(0, 0, 0, 0)",
  "background-image": "none",
  "backdrop-filter": "none",
  transform: "none",
  display: "block",
  visibility: "visible",
};

/**
 * A 400 x 800 screen without a browser. `box`: left, top, width and height; a part without one has its parent's.
 * Styles stand as a browser computes them.
 */
export function layout(html: string) {
  const { document, window } = parseHTML(`<html><body>${html}</body></html>`);
  const own = (el: Element | null, name: string) =>
    new RegExp(`(?:^|;)${name}:([^;]+)`).exec(
      el?.getAttribute("style") ?? "",
    )?.[1];
  const getComputedStyle = (el: Element) => ({
    ...Object.fromEntries(
      Object.entries(defaults).map(([name, value]) => [
        name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase()),
        own(el, name) ?? value,
      ]),
    ),
    pointerEvents:
      own(el.closest('[style*="pointer-events"]'), "pointer-events") ?? "auto",
  });
  const rect = (el: Element) => {
    const [left = 0, top = 0, width = 0, height = 0] = (
      el.closest("[box]")?.getAttribute("box") ?? "0 0 400 800"
    )
      .split(" ")
      .map(Number);
    return {
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    };
  };
  Object.assign(window.Element.prototype, {
    getBoundingClientRect(this: Element) {
      return rect(this);
    },
    scrollIntoView(this: Element) {
      this.setAttribute("box", "20 400 40 40");
    },
  });
  /** Good enough for these pages: the z-index of the outermost box that has one, then the order. */
  const height = (el: Element) => {
    let z = 0;
    for (let up: Element | null = el; up; up = up.parentElement)
      z = Number(own(up, "z-index") ?? z);
    return z;
  };
  const elementsFromPoint = (x: number, y: number) =>
    [...document.querySelectorAll("body,body *")]
      .filter((el) => {
        const box = rect(el);
        return (
          getComputedStyle(el).pointerEvents !== "none" &&
          x >= box.left &&
          y >= box.top &&
          x < box.right &&
          y < box.bottom
        );
      })
      .map((el, i) => ({ el, i, z: height(el) }))
      .sort((a, b) => b.z - a.z || b.i - a.i)
      .map(({ el }) => el);
  Object.assign(document, {
    elementsFromPoint,
    elementFromPoint: (x: number, y: number) =>
      elementsFromPoint(x, y)[0] ?? null,
  });
  return { document, innerWidth: 400, innerHeight: 800, getComputedStyle };
}

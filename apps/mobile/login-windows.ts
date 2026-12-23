// Reaches every window a page script must guard: this one, and each blank frame
// the page makes. WebKit may not run our scripts in a new blank frame, so the
// page that made it looks after it. Frames on another address refuse this and
// run our scripts themselves.
type View = Window & typeof globalThis;
type Guard = {
  // Listeners on a window. Called again whenever the page wipes them.
  hear: (view: View) => void;
  // Changes to a window's own functions. Called once.
  wrap?: (view: View) => void;
  // Listeners on a shadow root: some events never leave it.
  root: (root: ShadowRoot) => void;
};

export function everyWindow({ hear, wrap, root }: Guard) {
  const seen = new WeakSet<object>();
  const watcher = new MutationObserver((records) => {
    for (const { addedNodes } of records)
      for (const node of addedNodes)
        if (node.nodeType === 1) search(node as Element);
  });

  const loaded = ({ currentTarget }: Event) =>
    visit((currentTarget as HTMLIFrameElement).contentWindow as View | null);

  function search(from: Element) {
    for (const el of [from, ...from.querySelectorAll("*")]) {
      if (/^(IFRAME|FRAME|OBJECT)$/.test(el.tagName)) {
        visit((el as HTMLIFrameElement).contentWindow as View | null);
        el.addEventListener("load", loaded);
      }
      if (el.shadowRoot) enter(el.shadowRoot);
    }
  }

  function enter(shadow: ShadowRoot) {
    if (seen.has(shadow)) return;
    seen.add(shadow);
    root(shadow);
    watcher.observe(shadow, { childList: true, subtree: true });
    for (const el of shadow.children) search(el);
  }

  function visit(view: View | null) {
    try {
      if (!view) return;
      // Throws for a frame on another address.
      const element = view.Element.prototype;
      hear(view);
      watcher.observe(view.document, { childList: true, subtree: true });
      if (seen.has(element)) return;
      seen.add(element);
      wrap?.(view);

      const attach = element.attachShadow;
      element.attachShadow = function (this: Element, init) {
        const shadow = attach.call(this, init);
        enter(shadow);
        return shadow;
      };
      // Opening a document anew takes every listener off its window.
      const page = view.Document.prototype;
      for (const name of ["open", "write", "writeln"] as const) {
        const real = page[name] as (...args: unknown[]) => unknown;
        (page as unknown as Record<string, unknown>)[name] = function (
          this: Document,
          ...args: unknown[]
        ) {
          const result = real.apply(this, args);
          visit(this.defaultView as View | null);
          return result;
        };
      }
      const frame = view.HTMLIFrameElement.prototype;
      for (const name of ["contentWindow", "contentDocument"] as const) {
        const real = Object.getOwnPropertyDescriptor(frame, name);
        if (!real?.get) continue;
        const get = real.get;
        Object.defineProperty(frame, name, {
          ...real,
          get(this: HTMLIFrameElement) {
            const inner = get.call(this);
            const made = name === "contentWindow" ? inner : inner?.defaultView;
            if (made) visit(made);
            return inner;
          },
        });
      }
    } catch {
      // Another address: its own copy of our scripts guards it.
    }
  }
  visit(window as View);
  return { enter };
}

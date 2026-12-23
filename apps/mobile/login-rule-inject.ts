// The content rule: the browser itself holds the sign-in frame to the few
// addresses the saved sign-in page needs. It asks nothing of the page, so it
// also reaches what a script can't: workers, image and script tags, form posts
// and frames the page makes. It is put in before the page's first script.
import { RULE, SIGN_IN_ORIGIN } from "./login-dom.ts";

// Says which way the rule went in, for the tests. On the document, not the
// window: a frame may keep its window when it loads.
declare const document: Document & { __thrifttoLoginRule?: string };

function put() {
  const head = document.createElement("head");
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = RULE;
  head.append(meta);
  document.documentElement.prepend(head);
}

// self.origin, not location.origin: a blank frame has its maker's origin.
if (!document.__thrifttoLoginRule && self.origin === SIGN_IN_ORIGIN) {
  if (document.documentElement) {
    document.__thrifttoLoginRule = "at once";
    put();
  } else {
    document.__thrifttoLoginRule = "first element";
    new MutationObserver((_, observer) => {
      if (!document.documentElement) return;
      observer.disconnect();
      put();
    }).observe(document, { childList: true });
  }
}

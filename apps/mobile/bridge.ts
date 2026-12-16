import { navigationDecision } from "./capture.ts";
import { capturePath } from "./paths.ts";
export const canInspect = capturePath;
export function visibleDecision(href: string, top?: boolean) {
  const decision = navigationDecision(href, true);
  return top === false && decision === "external" ? "block" : decision;
}

export function bridge(operation: string, href: string, product?: string) {
  let committed = false;
  let closed = false;
  const origin = URL.parse(href)?.origin;
  return {
    commit(url: string) {
      if (closed || committed || url !== href || !canInspect(href)) {
        closed = true;
        return false;
      }
      committed = true;
      return true;
    },
    invalidate() {
      closed = true;
    },
    script(code: string) {
      if (!committed || closed) return "";
      const payload = JSON.stringify({ operation, href, product });
      return `(()=>{if(window!==top||location.href!==${JSON.stringify(href)})return;
        const documentAtStart=document;
        const send=window.ReactNativeWebView.postMessage.bind(window.ReactNativeWebView);
        const context=${payload};
        ((window)=>{${code}
        })({ReactNativeWebView:{postMessage(data){
          if(location.href===context.href&&document===documentAtStart)send(JSON.stringify({...context,data}));
        }}});
      })();true;`;
    },
    accept(sender: string, data: string) {
      if (!committed || closed || !origin || data.length > 2_000_000) return;
      if (sender !== href && sender !== origin && sender !== `${origin}/`)
        return;
      try {
        const envelope: unknown = JSON.parse(data);
        if (
          !envelope ||
          typeof envelope !== "object" ||
          !("operation" in envelope) ||
          envelope.operation !== operation ||
          !("href" in envelope) ||
          envelope.href !== href ||
          ("product" in envelope ? envelope.product : undefined) !== product ||
          !("data" in envelope) ||
          typeof envelope.data !== "string"
        )
          return;
        if (
          product &&
          envelope.data.length <= 2048 &&
          envelope.data.startsWith("{")
        ) {
          const report: unknown = JSON.parse(envelope.data);
          if (
            report &&
            typeof report === "object" &&
            "type" in report &&
            report.type === "thriftto-cart" &&
            "status" in report &&
            report.status === "progress"
          )
            return envelope.data;
        }
        closed = true;
        return envelope.data;
      } catch {
        return;
      }
    },
  };
}

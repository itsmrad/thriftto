import { readAmazonNow } from "./parsers/amazon-now.js";
import { readBigbasket } from "./parsers/bigbasket.js";
import { readBlinkit } from "./parsers/blinkit.js";
import type { Candidate, CaptureFlag } from "./parsers/common.js";
import {
  hostProvider,
  noteSkuMapping,
  redactPageSample,
} from "./parsers/common.js";
import { readFlipkartMinutes } from "./parsers/flipkart-minutes.js";
import { readInstamart } from "./parsers/instamart.js";
import { readJiomart } from "./parsers/jiomart.js";
import { readZepto } from "./parsers/zepto.js";

declare global {
  interface Window {
    __thrifttoCapture: () => Candidate[];
    __thrifttoCaptureFlags: CaptureFlag[];
    __thrifttoRedactSample: () => string;
  }
}

const readers = {
  blinkit: readBlinkit,
  zepto: readZepto,
  instamart: readInstamart,
  bigbasket: readBigbasket,
  "amazon-now": readAmazonNow,
  "flipkart-minutes": readFlipkartMinutes,
  jiomart: readJiomart,
} as const;

function capture(): Candidate[] {
  try {
    const url = new URL(location.href);
    const provider = hostProvider(url);
    if (!provider) {
      window.__thrifttoCaptureFlags = [
        { code: "hostMismatch", detail: "Open a supported store product page" },
      ];
      return [];
    }
    const report = readers[provider](document, url);
    window.__thrifttoCaptureFlags = noteSkuMapping(
      report.flags,
      report.candidates.length,
    );
    return report.candidates;
  } catch {
    window.__thrifttoCaptureFlags = [
      { code: "notProduct", detail: "Could not read this page" },
    ];
    return [];
  }
}

window.__thrifttoCapture = capture;
window.__thrifttoRedactSample = () => redactPageSample(document);

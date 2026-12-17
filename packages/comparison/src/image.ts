import type { Provider } from "./types.js";

const mediaHosts: Record<Provider, readonly string[]> = {
  blinkit: ["cdn.grofers.com", "cdn.blinkit.com"],
  zepto: ["cdn.zeptonow.com", "cdn.zepto.com"],
  instamart: ["media-assets.swiggy.com", "instamart-media-assets.swiggy.com"],
  bigbasket: ["www.bbassets.com"],
  "amazon-now": ["m.media-amazon.com", "images-eu.ssl-images-amazon.com"],
  "flipkart-minutes": [
    "rukminim3.flixcart.com",
    "rukminim2.flixcart.com",
    "rukminim1.flixcart.com",
  ],
  jiomart: ["www.jiomart.com", "cdn1.jiomartjcp.com"],
};

export function mediaUrl(provider: Provider | undefined, value: unknown) {
  if (
    !provider ||
    !Object.hasOwn(mediaHosts, provider) ||
    typeof value !== "string" ||
    value.length > 2048 ||
    /[\s\\\p{Cc}]/u.test(value)
  )
    return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !mediaHosts[provider].includes(url.hostname) ||
    (url.hostname === "instamart-media-assets.swiggy.com" &&
      !url.pathname.startsWith("/swiggy/image/upload/")) ||
    (url.hostname === "rukminim3.flixcart.com" &&
      !/^\/image\/\d+\/\d+\//.test(url.pathname)) ||
    (provider === "jiomart" &&
      !(url.hostname === "www.jiomart.com"
        ? url.pathname.startsWith("/images/")
        : /^\/v2\/catalog-cloud\/jiomar\/(?:t\.resize\(w:\d+\)|original)\/images\//.test(
            url.pathname,
          ))) ||
    /\.svgz?$/i.test(url.pathname)
  )
    return;
  return url.origin + url.pathname;
}

import { ownHosts } from "./bridge.ts";
import type { Provider } from "./capture.ts";
import {
  type Area,
  type Coordinates,
  indianPin,
  indiaPoint,
} from "./location.ts";

type Geocoder = {
  geocodeAsync: (query: string) => Promise<Coordinates[]>;
  reverseGeocodeAsync: (
    point: Coordinates,
  ) => Promise<{ isoCountryCode: string | null; postalCode: string | null }[]>;
};

// The typed area last asked for: its point once found, however late, the lookup that stores
// still wait for, and how often this setup looked it up.
let cached:
  | {
      key: string;
      tries: number;
      point?: Coordinates;
      waiting?: Promise<Coordinates | undefined> | undefined;
    }
  | undefined;
let nextLookup = 0;
const lookupKey = (locality: string, pin: string) =>
  `${locality.trim()}, ${pin}, India`;

/** The stores that ask for this point before their page opens. */
export const pointStores: readonly string[] = [
  "bigbasket",
  "jiomart",
  "instamart",
];

/**
 * A store's own call looks up only an area nobody looked up yet. After an empty or hung lookup
 * it gets no point and doesn't wait: only a new setup, or once a second try, asks again.
 */
export function storePoint(
  area: Area,
  device: Geocoder,
  ask?: "setup" | "retry",
) {
  const point = indiaPoint(area.point);
  if (point || !area.locality || !indianPin.test(area.pin))
    return Promise.resolve(point);
  const key = lookupKey(area.locality, area.pin);
  if (cached?.key !== key) cached = { key, tries: 0 };
  const entry = cached;
  if (ask === "setup") entry.tries = entry.waiting ? 1 : 0;
  if (entry.point) return Promise.resolve(entry.point);
  if (entry.waiting) return entry.waiting;
  if (entry.tries > (ask === "retry" ? 1 : 0))
    return Promise.resolve(undefined);
  entry.tries++;
  let late = false;
  const lookup = async () => {
    try {
      const found = await device.geocodeAsync(key);
      const match = found.length === 1 && indiaPoint(found[0]);
      // Nothing new goes out after 6 s, so a match that late stays unchecked and unused.
      if (match && !late) {
        const addresses = await device.reverseGeocodeAsync(match);
        if (
          addresses.length &&
          addresses.every(
            (a) => a.isoCountryCode === "IN" && a.postalCode === area.pin,
          )
        )
          return match;
      }
    } catch {}
    if (late || Date.now() < nextLookup) return;
    nextLookup = Date.now() + 1500;
    const response = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(key)}&limit=3&lang=en`,
      { credentials: "omit", redirect: "error" },
    );
    if (!response.ok) return;
    const { features } = await response.json();
    if (!Array.isArray(features)) return;
    const matches = features.filter(
      (f) =>
        f?.properties?.countrycode === "IN" &&
        f.properties.postcode === area.pin &&
        f.geometry?.type === "Point",
    );
    if (matches.length !== 1) return;
    const [longitude, latitude] = matches[0].geometry.coordinates;
    return indiaPoint({ latitude, longitude });
  };
  let timer: ReturnType<typeof setTimeout>;
  const answer = lookup()
    .catch(() => undefined)
    .then((found) => {
      if (found) entry.point = found;
    });
  // Stores wait 6 s at most. An answer to a request already out serves the stores after them.
  entry.waiting = Promise.race([
    answer,
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        late = true;
        resolve();
      }, 6000);
    }),
  ]).then(() => {
    clearTimeout(timer);
    entry.waiting = undefined;
    return entry.point;
  });
  return entry.waiting;
}

/** The stores that may learn the chosen map point, as the README says. The others get only the area and its PIN. */
const toldPoint: readonly string[] = [...pointStores, "flipkart-minutes"];

/** The point of the chosen area, if it is known by now. This looks nothing up. */
function knownPoint(area: Area) {
  return (
    indiaPoint(area.point) ??
    (area.locality && cached?.key === lookupKey(area.locality, area.pin)
      ? cached.point
      : undefined)
  );
}

/**
 * For every page opened for a store: it never gets the phone's own position, also not when the user taps "Allow" there.
 * With `area` it gets the point chosen in thriftto, if there is one and the store may learn it; otherwise the answer is "denied".
 */
export function ownPosition(provider: Provider, area?: Area | null) {
  return {
    injectedJavaScriptBeforeContentLoaded: positionScript(
      provider,
      area && toldPoint.includes(provider) ? knownPoint(area) : undefined,
    ),
    injectedJavaScriptBeforeContentLoadedForMainFrameOnly: false,
    geolocationEnabled: false,
  };
}

/** Runs in every frame, but does nothing in one of another host, such as a check or a payment. */
function positionScript(provider: Provider, point?: Coordinates) {
  return `(()=>{
    // A frame without an address, such as about:blank, belongs to the page that made it.
    const host=/^https:\\/\\/([^/:]+)/.exec(location.origin==="null"?window.origin:location.origin)?.[1];
    if(!host||!${JSON.stringify(ownHosts(provider))}.some(own=>host===own||host.endsWith("."+own)))return;
    if(!navigator.geolocation)return;
    const point=${JSON.stringify(point ?? null)};
    let asked=false,id=0;const watches=new Map();
    const answer=(success,error)=>{asked=true;return setTimeout(()=>{
      if(point)success({coords:{...point,accuracy:250,altitude:null,altitudeAccuracy:null,heading:null,speed:null},timestamp:Date.now()});
      else if(typeof error==="function")error({code:1,message:"User denied Geolocation",PERMISSION_DENIED:1,POSITION_UNAVAILABLE:2,TIMEOUT:3});
    },0)};
    // Only the functions change, so a page can still wrap them. The browser's own are gone from it.
    const give=(success,error)=>{answer(success,error)};
    // The place step presses a store's location question only where this mark shows our point stands in.
    if(point)give.thrifttoPoint=true;
    Object.assign(Object.getPrototypeOf(navigator.geolocation),{
      getCurrentPosition:give,
      watchPosition(success,error){watches.set(++id,answer(success,error));return id},
      clearWatch(key){clearTimeout(watches.get(key));watches.delete(key)},
    });
    if(!navigator.permissions)return;
    const permissions=Object.getPrototypeOf(navigator.permissions),{query}=permissions;
    permissions.query=function(wanted){return wanted?.name==="geolocation"
      ?Promise.resolve(Object.assign(new EventTarget(),{name:"geolocation",state:!point?"denied":asked?"granted":"prompt",onchange:null}))
      :query.call(this,wanted)};
  })();true;`;
}

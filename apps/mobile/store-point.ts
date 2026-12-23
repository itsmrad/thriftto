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
  const key = `${area.locality.trim()}, ${area.pin}, India`;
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

export const minutesAddressMap =
  "https://www.flipkart.com/address-map/changeShippingAddress/add";

export function storePositionScript(url: string, value: Coordinates) {
  const point = indiaPoint(value);
  if (
    !point ||
    ![
      "https://www.bigbasket.com/",
      "https://www.jiomart.com/",
      "https://www.swiggy.com/instamart",
      minutesAddressMap,
    ].includes(url)
  )
    return "";
  return `(()=>{const page=location.href;
    if(window!==top||${url === minutesAddressMap ? 'page.split("?")[0]' : "page"}!==${JSON.stringify(url)})return;
    const point=${JSON.stringify(point)};
    ${url === minutesAddressMap ? 'window.dispatchEvent(new Event("thriftto-location-finished"));' : ""}
    const previous=Object.getOwnPropertyDescriptor(navigator,"geolocation");
    let active=true;
    let id=0;const watches=new Map();
    function stop(){
      if(!active)return;
      active=false;
      for(const timer of watches.values())clearTimeout(timer);
      watches.clear();
      if(navigator.geolocation===geo){
        if(previous)Object.defineProperty(navigator,"geolocation",previous);
        else delete navigator.geolocation;
      }
    }
    function read(success){return setTimeout(()=>{
      if(!active||location.href!==page)return stop();
      success({coords:{...point,accuracy:250,altitude:null,altitudeAccuracy:null,heading:null,speed:null},timestamp:Date.now()});
    },0)}
    const geo={getCurrentPosition(success){read(success)},watchPosition(success){const key=++id;watches.set(key,read(success));return key},clearWatch(key){clearTimeout(watches.get(key));watches.delete(key)}};
    Object.defineProperty(navigator,"geolocation",{value:geo,configurable:true});
    for(const event of ["pagehide","popstate","hashchange","thriftto-location-finished"])
      window.addEventListener(event,stop,{once:true});
  })();true;`;
}

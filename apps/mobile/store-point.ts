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

let cached:
  | { key: string; result: Promise<Coordinates | undefined>; expires: number }
  | undefined;
let nextLookup = 0;

export function storePoint(area: Area, device: Geocoder) {
  const point = indiaPoint(area.point);
  if (point || !area.locality || !indianPin.test(area.pin))
    return Promise.resolve(point);
  const key = `${area.locality.trim()}, ${area.pin}, India`;
  if (cached?.key === key && cached.expires > Date.now()) return cached.result;
  const controller = new AbortController();
  const lookup = async () => {
    try {
      const found = await device.geocodeAsync(key);
      const match = found.length === 1 && indiaPoint(found[0]);
      if (match && !controller.signal.aborted) {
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
    if (controller.signal.aborted || Date.now() < nextLookup) return;
    nextLookup = Date.now() + 1500;
    const response = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(key)}&limit=3&lang=en`,
      {
        credentials: "omit",
        redirect: "error",
        signal: controller.signal,
      },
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
  const result = Promise.race([
    lookup().catch(() => undefined),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(undefined);
      }, 6000);
    }),
  ]).finally(() => clearTimeout(timer));
  cached = { key, result, expires: Date.now() + 60000 };
  return result;
}

export function storePositionScript(url: string, value: Coordinates) {
  const point = indiaPoint(value);
  if (!point) return "";
  const origin = new URL(url).origin;
  return `(()=>{if(location.origin!==${JSON.stringify(origin)})return;
    const point=${JSON.stringify(point)};
    let id=0;const watches=new Map();
    function read(success){return setTimeout(()=>success({coords:{...point,accuracy:250,altitude:null,altitudeAccuracy:null,heading:null,speed:null},timestamp:Date.now()}),0)}
    const geo={getCurrentPosition(success){read(success)},watchPosition(success){const key=++id;watches.set(key,read(success));return key},clearWatch(key){clearTimeout(watches.get(key));watches.delete(key)}};
    Object.defineProperty(navigator,"geolocation",{value:geo,configurable:true});
  })();true;`;
}

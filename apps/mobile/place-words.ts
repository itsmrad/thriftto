import { indianPin } from "./location.ts";

export function words(value: string) {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}
/** Stores still use the older names of these cities. */
export function sameCity(value: string) {
  return value
    .replace(/\bbangalore\b/g, "bengaluru")
    .replace(/\bgurgaon\b/g, "gurugram")
    .replace(/\bnew delhi\b/g, "delhi");
}
// shortcut: loading and error headers are known only by their words, as no markup for
// them has been seen; add to the list what the live page turns out to say. An old area
// with its delivery time in one text node also reads as a new line.
export const unsettled =
  /\b(?:loading|fetching|detecting|locating|please wait|something went wrong|try again|retry|unserviceable|not serviceable|not here yet|coming soon)\b/i;
// India Post, PA Induction Ready Reckoner, Annexure X, and All India Pincode Directory.
// Multiple states can share a postal circle and even the same two digits.
export const statePrefixes: Record<string, number[]> = {
  delhi: [11],
  haryana: [12, 13],
  punjab: [14, 15, 16],
  chandigarh: [16],
  "himachal pradesh": [17],
  "jammu kashmir": [18, 19],
  ladakh: [19],
  "uttar pradesh": [20, 21, 22, 23, 24, 25, 26, 27, 28],
  uttarakhand: [24, 26],
  rajasthan: [30, 31, 32, 33, 34],
  gujarat: [36, 37, 38, 39],
  "dadra nagar haveli": [39],
  "daman diu": [36, 39],
  "dadra nagar haveli daman diu": [36, 39],
  maharashtra: [40, 41, 42, 43, 44],
  goa: [40],
  "madhya pradesh": [45, 46, 47, 48],
  chhattisgarh: [49],
  telangana: [50],
  "andhra pradesh": [51, 52, 53],
  karnataka: [56, 57, 58, 59],
  "tamil nadu": [60, 61, 62, 63, 64],
  puducherry: [53, 60, 67],
  kerala: [67, 68, 69],
  lakshadweep: [68],
  "west bengal": [70, 71, 72, 73, 74],
  sikkim: [73],
  "andaman nicobar islands": [74],
  odisha: [75, 76, 77],
  assam: [78],
  meghalaya: [78, 79],
  "arunachal pradesh": [79],
  manipur: [79],
  mizoram: [79],
  nagaland: [79],
  tripura: [79],
  bihar: [80, 81, 82, 84, 85],
  jharkhand: [81, 82, 83],
};
export const region = /^(?:india|bharat|ncr|delhi ncr)$/;
export const alsoCity = /^(?:delhi|chandigarh|puducherry)$/;
export function stateName(part: string) {
  const name = part
    .replace(/^orissa$/, "odisha")
    .replace(/^(jammu|andaman|dadra|daman) and /, "$1 ")
    .replace(
      /^dadra nagar haveli (?:and )?daman (?:and )?diu$/,
      "dadra nagar haveli daman diu",
    );
  return Object.hasOwn(statePrefixes, name) ? name : "";
}

/** Aliases apply to a whole city only, never to words inside the area. */
export function cityName(value: string) {
  return /^(?:bangalore|gurgaon|new delhi)$/.test(value)
    ? sameCity(value)
    : value;
}

/** The PIN lies in this state, by its first two digits. */
export function pinFits(state: string, pin: string) {
  return (
    indianPin.test(pin) &&
    !!statePrefixes[state]?.includes(Number(pin.slice(0, 2)))
  );
}

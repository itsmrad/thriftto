import assert from "node:assert/strict";
import test from "node:test";
import { PROVIDERS, type Provider } from "../capture.ts";
import {
  asksUser,
  BY_HAND,
  CUT,
  citiesByState,
  comparedText,
  type Header,
  parseHeader,
  placeOf,
  withCity,
} from "../confirm-area.ts";
import { pinFits } from "../place-words.ts";

const area = { locality: "Sector 5, Gurugram, Haryana", pin: "122009" };
const header = (...parts: string[]): Header => ({
  text: parts.join("\n"),
  label: "",
  parts,
});
const says = (text: string | Header | null, place = area, at?: Provider) =>
  (at ? [at] : PROVIDERS).map((provider) =>
    placeOf(
      provider,
      typeof text === "string" ? header(...text.split("\n")) : text,
      place,
    ),
  );

/** Every part that may be left out of the comparison, per store. Nothing else may. */
const cutParts: Record<Provider, string[]> = {
  blinkit: ["Delivery in 8 minutes", "Delivery in 16 mins"],
  zepto: [
    "8 mins",
    "1 min",
    "12 MINS",
    "Delivery in 8 minutes",
    "Delivery in 16 mins",
  ],
  instamart: ["8 mins", "1 min", "12 MINS"],
  bigbasket: [
    "Delivers in 9 mins",
    "Delivers in 2 hrs",
    "8 mins",
    "1 min",
    "12 MINS",
  ],
  jiomart: [],
  "amazon-now": [],
  "flipkart-minutes": ["In 8 mins", "8 mins", "1 min", "12 MINS"],
};
test("only the listed delivery times are left out when two headers are compared", () => {
  const some = [
    ...new Set(Object.values(cutParts).flat()),
    "Delivery in 8 minutes to Sector 5",
    "8 mins away",
    "Home",
    "25 - 30 mins",
    "8",
    "mins",
    "Delivery in",
  ];
  for (const provider of PROVIDERS) {
    assert.equal(!!CUT[provider], cutParts[provider].length > 0, provider);
    const plain = comparedText(provider, header("Home", "Sector 5"));
    for (const part of some)
      assert.equal(
        comparedText(provider, header("Home", part, "Sector 5")) === plain,
        cutParts[provider].includes(part),
        `${provider}: ${part}`,
      );
  }
});

test("BigBasket: the line that names another block is a place to ask about, and the yes to it outlasts its minutes", () => {
  const place = { locality: "DLF Phase 3-U Block, Gurugram", pin: "122002" };
  const line = "Block E, Sector 26A, Gurgaon - 122002";
  const at = (time: string, text = line) => header(time, text);
  assert.deepEqual(says(at("Delivers in 9 mins"), place, "bigbasket"), [
    { says: "place", text: `Delivers in 9 mins\n${line}` },
  ]);
  const yes = comparedText("bigbasket", at("Delivers in 9 mins"));
  assert.equal(comparedText("bigbasket", at("Delivers in 14 mins")), yes);
  assert.equal(comparedText("bigbasket", at("Delivers in 2 hrs")), yes);
  assert.notEqual(
    comparedText(
      "bigbasket",
      at("Delivers in 9 mins", "Block F, Sector 26A, Gurgaon - 122002"),
    ),
    yes,
  );
});

test("a cut part never holds a place, and every other letter counts", () => {
  for (const provider of PROVIDERS) {
    for (const part of cutParts[provider])
      assert.deepEqual(says(part, area, provider), [{ says: "nothing" }]);
    const plain = comparedText(provider, header("Home", "Sector 5"));
    for (const changed of [
      header("Home", "Sector 6"),
      header("Home", "sector 5"),
      header("Home", "Sector 5 "),
      header("Home", "Sector 5."),
      header("Work", "Sector 5"),
      header("Home Sector 5"),
      { ...header("Home", "Sector 5"), label: "Sector 5" },
    ])
      assert.notEqual(comparedText(provider, changed), plain, provider);
  }
});

test("a header that names a place and speaks against nothing can be asked about, whole and unchanged", () => {
  for (const text of [
    "Home\nSector 5",
    "8 mins\nHome - Flat 1, Sample Heights",
    "Deliver to\nDLF Phase 5",
    "Sector 5, Gurgaon",
    "Sector 5, Gurugram, Haryana, India",
    "Sector 5, Delhi NCR",
    "Sample Colony 122009",
    "Sample Colony 122 009",
    "Sample Colony 122-009",
    "Flat 122\n560 Sample Road",
    // Names that hold a word of a label.
    "Office Colony, Test City",
    "Home Town, Test City",
    "8 mins\nHome\nExpress Heights",
    "Express Delivery\nSample Heights",
    "Delivery to Map House Road",
    "Location Nagar",
    "Outside Sample Gate",
    "Flat 1, Sample Street",
    "सेक्टर 5",
    "घर\nसेक्टर 5",
  ])
    for (const place of says(text))
      assert.deepEqual(place, { says: "place", text }, text);
});

test("no yes without a place in the header", () => {
  for (const text of [
    "Select Location",
    "Delivery Location",
    "Delivery Address",
    "Home Address",
    "Office Address",
    "Home 2",
    "Express Delivery",
    "Setup your precise location",
    "Set up your location\nSample Colony",
    "Setup your location\nSample Colony",
    "Provide your address\nSample Colony",
    "Please provide your delivery location",
    "Choose on map",
    "Where to deliver?",
    "We are not delivering here",
    "We don’t deliver here",
    "Currently unavailable",
    "Store closed",
    "Temporarily closed\nSample Colony",
    "Location access denied",
    "Delivering to you",
    "Where should we deliver?",
    "Outside delivery area",
    "Delivery not possible here",
    "Delivery paused",
    "Locate me",
    "Getting your location",
    "Unknown location",
    "No address found",
    "We are currently not accepting orders",
    "Tap to pick a spot",
    "Flat / House No.",
    "Search for area, street name",
    "Outside our delivery area\nSample Colony",
    "Getting your location\nSample Colony",
    "लोकेशन चुनें",
    "अपना पता चुनें",
    "पता जोड़ें",
    "पता जो\u095cें\nSample Colony",
    "घर",
    "डिलीवरी का पता",
    "हम यहाँ डिलीवरी नहीं करते",
    "अभी उपलब्ध नहीं",
    "Deliver to",
    "Delivery in 25 - 30 mins",
    "Delivery tomorrow, 7 am",
    "Detecting your location",
    "Something went wrong",
    "Not here yet\nSample Colony",
    "Sample Colony\nLog in",
    "Please select your delivery address",
    "Add your location\nTo see items in your area",
    "India",
    "Sample Colony १२२००९",
  ])
    for (const place of [...says(text), ...says(`8 mins\n${text}`)])
      assert.deepEqual(place, { says: "nothing" }, text);
  // Our PIN with no name beside it is asked about only where the user is asked after their Done.
  for (const text of ["122009", "Home 122009"])
    for (const provider of PROVIDERS)
      assert.equal(
        says(text, area, provider)[0]?.says,
        asksUser(provider) ? "place" : "nothing",
        provider,
      );
  // Hidden text names nothing, and pieces that touch on the page are still seen.
  const parts = ["8 mins", "Home", "Chevron down", "Change"];
  for (const provider of PROVIDERS)
    if (!BY_HAND.includes(provider))
      assert.deepEqual(
        says({ text: "8 mins Home", label: "", parts }, area, provider),
        [{ says: "nothing" }],
      );
  // A saved address by its label alone: a place where the user has just chosen it, and nowhere else.
  for (const text of ["Home", "Work", "Other"])
    for (const provider of PROVIDERS)
      assert.equal(
        placeOf(provider, header(text), area).says,
        BY_HAND.includes(provider) ? "place" : "nothing",
        `${provider} ${text}`,
      );
  for (const text of ["HomeSample Heights", "HOMESAMPLE HEIGHTS"])
    for (const place of says({
      text,
      label: "",
      parts: ["Home", "Sample Heights"],
    }))
      assert.deepEqual(place, { says: "place", text });
  for (const place of says(null)) assert.deepEqual(place, { says: "nothing" });
  assert.deepEqual(
    placeOf("zepto", header("Sample Colony"), { pin: "122009" }),
    { says: "nothing" },
  );
});

test("another PIN, city or state never gets a yes, also when only a part of it shows", () => {
  for (const [text, shown, ours] of [
    ["Sector 5 560001", "560001", "122009"],
    ["Sector 5, Gurugram 560 001", "560001", "122009"],
    ["122009\n560001", "560001", "122009"],
    ["Sector 5 560-001", "560001", "122009"],
    ["Sector 5 560\u00a0001", "560001", "122009"],
    ["Sector 5 560  001", "560001", "122009"],
    ["Sector 5 560 – 001", "560001", "122009"],
    ["Sector 5, Noida", "Noida", "Gurugram"],
    ["Sector 5 Greater Noida", "Greater Noida", "Gurugram"],
    ["Sector 5, Gurugram\nNew Delhi", "New Delhi", "Gurugram"],
    ["Sector 5, Kerala", "Kerala", "122009"],
    ["Sector 5, Orissa", "Odisha", "122009"],
    [
      "Sector 5, Andaman and Nicobar Islands",
      "Andaman Nicobar Islands",
      "122009",
    ],
    ["Sector 5, Daman and Diu", "Daman Diu", "122009"],
  ] as const)
    for (const place of says(text)) {
      assert.ok(place.says === "other", text);
      assert.deepEqual([place.shown, place.ours], [shown, ours], text);
    }
  const hidden = { ...header("Sector 5"), label: "Sector 5, Noida" };
  for (const place of says(hidden)) assert.equal(place.says, "other");
});

test("cities with two names and areas named after a city are no contradiction", () => {
  for (const [locality, pin, text] of [
    ["Indiranagar, Bangalore", "560038", "Indiranagar, Bengaluru"],
    ["Karol Bagh, New Delhi", "110005", "Karol Bagh, Delhi"],
    ["Karol Bagh", "110005", "Karol Bagh, New Delhi"],
    ["Delhi Gate, Ajmer", "305001", "Delhi Gate, Ajmer"],
    ["Sector 17, Chandigarh", "160017", "Sector 17, Chandigarh, Punjab"],
    ["Vashi, Navi Mumbai", "400703", "Vashi, Navi Mumbai"],
    ["Lalbagh, Mysuru", "570001", "Lalbagh, Mysore"],
    [
      "Sample Chowk, Srinagar",
      "190001",
      "Sample Chowk, Srinagar, Jammu and Kashmir",
    ],
    ["Sample Chowk", "190001", "Sample Chowk, Jammu & Kashmir"],
    ["Sample Nagar, Jammu", "180001", "Sample Nagar, Jammu"],
  ] as const)
    for (const place of says(text, { locality, pin }))
      assert.equal(place.says, "place", text);
  for (const [locality, pin, text] of [
    ["Delhi Gate, Ajmer", "305001", "Delhi Gate, Delhi"],
    ["Vashi, Navi Mumbai", "400703", "Vashi, Mumbai"],
    ["Mumbai Naka, Nashik", "422001", "Mumbai Naka, Mumbai"],
    ["Mumbai, Maharashtra", "400001", "Navi Mumbai"],
    [
      "Sample Chowk, Srinagar, Jammu and Kashmir",
      "190001",
      "Sample Chowk, Jammu",
    ],
    [
      "Sample Chowk, Jammu, Jammu and Kashmir",
      "180001",
      "Sample Chowk, Srinagar, Jammu and Kashmir",
    ],
  ] as const)
    for (const place of says(text, { locality, pin }))
      assert.equal(place.says, "other", text);
});

/** Whether the store's prices count nowhere, as its page surely shows another place. */
const sure = (locality: string | undefined, pin: string, text: string) =>
  PROVIDERS.map((provider) => {
    const place = placeOf(
      provider,
      header(...text.split("\n")),
      locality ? { locality, pin } : { pin },
    );
    return place.says === "other" && place.sure;
  });
const bagh = "Delivery in 8 minutes\nKarol Bagh, New Delhi, Delhi, India";
test("another PIN, a whole city between commas or a state that doesn't fit is surely another place", () => {
  for (const [locality, pin, text] of [
    ["DLF Phase 5", "122009", bagh],
    ["DLF Phase 5, Gurugram", "122009", bagh],
    // An area saved with only its PIN: the state doesn't fit.
    [undefined, "122009", bagh],
    [undefined, "122009", "Sample Colony 560001"],
    ["DLF Phase 5, Gurugram", "122009", "Sector 5, Gurugram 560 001"],
    ["DLF Phase 5, Gurugram", "122009", "Sector 5, Jaipur"],
    ["DLF Phase 5, Gurugram", "122009", "Sector 5, Kerala, India"],
    // The own city beside it doesn't help a PIN or a state.
    ["DLF Phase 5, Gurugram", "122009", "Gurugram, Kerala"],
    // The doubtful city comes first, the sure one counts.
    ["DLF Phase 5, Gurugram", "122009", "Jaipur Road, Mumbai"],
    ["DLF Phase 5, Gurugram", "122009", "Mumbai Road, Jaipur"],
    ["Karol Bagh, New Delhi", "110005", "DLF Phase 5, Gurgaon"],
    // What stands before a place on its line, or after it, is no part of its name.
    [
      "Kothrud, Pune",
      "411038",
      "Delivery in 8 minutes\nMumbai, Maharashtra, India",
    ],
    ["DLF Phase 5", "122009", "Delivery in 8 minutes\nNew Delhi"],
    ["Kothrud, Pune", "411038", "Home - Mumbai, Maharashtra"],
    ["Kothrud, Pune", "411038", "8 mins\nHome\nMumbai"],
    ["Kothrud, Pune", "411038", "Work\nMumbai ⌄"],
    ["Kothrud, Pune", "411038", "Deliver to\nMumbai"],
    ["Kothrud, Pune", "411038", "Delivering to Mumbai"],
    ["Kothrud, Pune", "411038", "Andheri West | Mumbai"],
    ["Kothrud, Pune", "411038", "Andheri West • Mumbai"],
    ["Kothrud, Pune", "411038", "Andheri West · Mumbai"],
    ["Kothrud, Pune", "411038", "Andheri West - Mumbai"],
    ["Kothrud, Pune", "411038", "Andheri West – Mumbai"],
    ["Vijay Nagar, Indore", "452010", "8 mins\nBhopal, Madhya Pradesh"],
    ["Lalbagh, Mysuru", "570001", "8 mins\nBengaluru, Karnataka"],
    [undefined, "122009", "8 mins\nKerala, India"],
    // An area typed without a comma ends in its city.
    ["Indiranagar Bengaluru", "560038", "Lalbagh, Mysuru"],
    // A PIN at the end of its part.
    ["DLF Phase 5", "122009", "Deliver to New Delhi 110005"],
    ["DLF Phase 5", "122009", "Deliver to 110005"],
    ["DLF Phase 5", "122009", "Sample Colony - 110005"],
    ["DLF Phase 5", "122009", "Sample Colony 110005, India"],
    ["DLF Phase 5", "122009", "Sample Colony 110005 India"],
    // A doubtful number hides neither a city nor a state.
    ["DLF Phase 5, Gurugram", "122009", "SCO 121-122, Sector 5, Jaipur"],
    ["DLF Phase 5, Gurugram", "122009", "SCO 121-122, Kerala"],
  ] as const)
    assert.ok(sure(locality, pin, text).every(Boolean), text);
});

test("a number that may be a house's, or that the page doesn't show, is never surely another PIN", () => {
  for (const text of [
    "SCO 121-122, Sector 43, Gurugram, Haryana",
    "Flat 301-302, Sample Heights, Gurugram",
    "Tower 104 105, Sample Heights, Gurugram",
    "Tower B 104 105, Sample Heights",
    "Plot 123456, Sample Road",
    "Plot No. 123456, Sample Road",
    "House 123456",
    "Plot - 123456",
    "Sample Colony 012345",
    "Sample Colony 110-005",
    // Two houses: no PIN of that city.
    "Mumbai 121-122",
    "Flat Mumbai 400-053",
    "Sample Colony 110005 Sample Road, Gurugram",
    "Sample Colony 122009, Sample Road 110005",
  ])
    for (const place of says(text, { locality: "DLF Phase 5", pin: "122009" }))
      assert.ok(place.says === "other" && !place.sure, text);
  for (const place of says({
    ...header("Sector 5"),
    parts: ["Sector 5", "Sample Colony 110005"],
  }))
    assert.ok(place.says === "other" && !place.sure);
  // An old label beside what the user sees is a doubt, no more.
  for (const place of says({ ...header("Sector 5"), label: "Agra 282001" }))
    assert.ok(place.says === "other" && !place.sure);
});

test("right prices are never thrown away over the user's own PIN, a cut-off name or a number that is no PIN", () => {
  for (const text of [
    // As a store shows it: a sector between area and city, and the state cut off by the page.
    "DLF Phase 5, Sector 43, Gurugram, Hary…",
    "Delivery in 8 minutes\nDLF Phase 5, Sector 43, Gurugram, Hary...",
    "DLF Phase 5, Sector 43, Gurugram, Haryana, India",
    "122009, Sample Colony, Faridabad",
    "Sample Colony, Mumbai, Maharashtra 122009",
    "Sample Colony, Kerala\n122 009",
    "Flat 1, Delhi…",
    "Flat 1, Delhi...",
    "Sample Colony 1100 05…",
    "H.No. 110 005, DLF Phase 5",
    "8 mins • Order 482913",
    "Help 1800 123 456",
    "You saved ₹100500",
    "Apartment 110005, DLF Phase 5",
    "8 mins • Ticket #482913",
    "Your order 482913",
    "110005, DLF Phase 5",
    "Sample Heights 110005, DLF Phase 5",
    "Rohan 110005",
    // The name of who gets it.
    "Deliver to Salem, DLF Phase 5",
    "Deliver to Salem, DLF Pha…",
    "Deliver to Salem, DLF Phase 5, Gurugram",
    "Sector 43, Gurugram, Haryana",
    "DLF Phase 5, Haryana",
    "Sample Colony 110005\n122009",
    "Gurugram, Delhi NCR",
    "DLF Phase 5, Gurgaon",
  ])
    assert.ok(
      !sure("DLF Phase 5, Gurugram", "122009", text).some(Boolean),
      text,
    );
  for (const text of [
    "Karol Bagh, New Delhi, Delhi, India",
    "Deliver to New Delhi 110005",
    "DLF Phase 5, Noida",
    "DLF Phase 5, Sector 43, Noida, Utt…",
    // The neighbour's PIN is another place, as in the set-up.
    "Deliver to Gurugram 122099",
    "Example Park 500001",
    "Deliver to 500-001",
    "Mumbai 400-053",
    "Andheri West, Mumbai 400-053",
    "Sample Colony, Hyderabad, Telangana 500-001",
    "Deliver to 500001 Change",
    "Deliver to Example Park 500001\nChange",
    "Delivering to Example Park 500001 Update location",
    "Deliver to Salem - 636001",
    "PIN code: 500001",
    "Example Park 500001 • 8 mins",
    "Example Park 500001, Telangana, India",
    "Kerala 670001",
    "Sample Colony\nMumbai",
  ])
    assert.ok(
      sure("DLF Phase 5, Gurugram", "122009", text).every(Boolean),
      text,
    );
  // The user's own PIN counts only where it can be seen.
  for (const place of says({
    ...header("Sample Colony 110005"),
    parts: ["Sample Colony 110005", "122009"],
  }))
    assert.ok(place.says === "other" && place.sure);
});

test("a border typed wrong and a state's old name are doubts, a city in no state of the PIN isn't", () => {
  for (const [locality, pin, text] of [
    ["DLF Phase 5, Delhi", "122009", "DLF Phase 5, Gurugram"],
    [
      "Sample Colony, Hyderabad",
      "500099",
      "Sample Colony, Hyderabad, Andhra Pradesh",
    ],
  ] as const)
    assert.ok(!sure(locality, pin, text).some(Boolean), text);
  for (const [locality, pin, text] of [
    // PINs with 60 are in two states, and Bengaluru is in neither.
    ["Sample Colony", "600099", "Sample Colony, Bengaluru"],
    ["DLF Phase 5, Delhi", "122009", "DLF Phase 5, Mumbai"],
    ["Sample Colony, Hyderabad", "500099", "Sample Colony, Andhra Pradesh"],
  ] as const)
    assert.ok(sure(locality, pin, text).every(Boolean), text);
});

test("a road, a landmark or a second name is never surely another place", () => {
  for (const [locality, pin, text] of [
    ["Sector 14, Gurugram", "122001", "Old Delhi Road"],
    ["Sector 14, Gurugram", "122001", "Old Delhi Road, Gurugram, Haryana"],
    ["Sector 14, Gurugram", "122001", "Delhi Road, Gurgaon"],
    ["Sector 14, Gurugram", "122001", "8 mins\nHome\nDelhi\nRoad, Gurugram"],
    ["Sector 14", "122001", "Near Jaipur House, Sector 14"],
    ["Sample Nagar, Meerut", "250001", "Delhi Road, Meerut"],
    ["Delhi Road", "250001", "Delhi Road, Meerut"],
    ["Sample Chowk, Nashik", "422001", "Mumbai Naka, Nashik"],
    ["Sample Nagar, Pune", "411001", "Goa Street, Pune"],
    ["Rajbagh, Srinagar", "190008", "Rajbagh, Srinagar, Jammu and Kashmir"],
    ["Rajbagh, Srinagar", "190008", "Srinagar, Jammu & Kashmir, India"],
    ["Rajbagh", "190008", "Rajbagh, Jammu and Kashmir"],
    ["Lalbagh, Mysuru", "570001", "Lalbagh, Mysore, Karnataka"],
    ["Lalbagh, Mysore", "570001", "Lalbagh, Mysuru"],
    ["DLF Phase 5, Gurgaon", "122009", "DLF Phase 5, Gurugram"],
    ["Karol Bagh", "110005", "Karol Bagh, New Delhi, Delhi, India"],
    ["Sample Beach, Goa", "403001", "Sample Beach, Goa, India"],
    ["Sample Beach", "403001", "Sample Beach, Goa, India"],
    ["Sector 17, Chandigarh", "160017", "Sector 17, Chandigarh, Punjab"],
    // Without the user's own city, or beside it, another one proves nothing.
    ["HSR Layout", "560102", "HSR Layout, Bengaluru"],
    ["Ghansoli, Navi Mumbai", "400701", "Ghansoli, Navi Mumbai, Thane"],
    [undefined, "560102", "HSR Layout, Bengaluru"],
    ["Sector 14, Gurugram", "122001", "Sector 14, Gurugram, Delhi"],
    ["Sector 14, Gurugram", "122001", "Sector 14, Gurugram, New Delhi"],
    // A road between two cities.
    ["Wakad, Pune", "411057", "Mumbai - Pune Highway, Wakad"],
  ] as const)
    assert.ok(!sure(locality, pin, text).some(Boolean), text);
});

/** A real PIN of every city that has a state in the list. */
const cityPins: Record<string, Record<string, string>> = {
  delhi: { Delhi: "110001" },
  haryana: {
    Faridabad: "121001",
    Gurugram: "122001",
    Panchkula: "134109",
    Panipat: "132103",
  },
  punjab: {
    Amritsar: "143001",
    Jalandhar: "144001",
    Ludhiana: "141001",
    Mohali: "160055",
    Zirakpur: "140603",
  },
  chandigarh: { Chandigarh: "160017" },
  "jammu kashmir": { Jammu: "180001" },
  "uttar pradesh": {
    Agra: "282001",
    Aligarh: "202001",
    Bareilly: "243001",
    Ghaziabad: "201001",
    "Greater Noida": "201310",
    Jhansi: "284001",
    Kanpur: "208001",
    Lucknow: "226001",
    Meerut: "250001",
    Moradabad: "244001",
    Noida: "201301",
    Prayagraj: "211001",
    Varanasi: "221001",
  },
  uttarakhand: { Dehradun: "248001", Haridwar: "249401" },
  rajasthan: {
    Ajmer: "305001",
    Bikaner: "334001",
    Jaipur: "302001",
    Jodhpur: "342001",
  },
  gujarat: {
    Ahmedabad: "380001",
    Rajkot: "360001",
    Surat: "395003",
    Vadodara: "390001",
  },
  maharashtra: {
    Kolhapur: "416001",
    Mumbai: "400001",
    Nagpur: "440001",
    Nashik: "422001",
    "Navi Mumbai": "400703",
    Pune: "411001",
    Thane: "400601",
  },
  goa: { Goa: "403001" },
  "madhya pradesh": {
    Bhopal: "462001",
    Gwalior: "474001",
    Indore: "452001",
    Jabalpur: "482001",
  },
  telangana: { Hyderabad: "500001", Warangal: "506002" },
  "andhra pradesh": {
    Guntur: "522002",
    Vijayawada: "520001",
    Visakhapatnam: "530001",
  },
  karnataka: {
    Belagavi: "590001",
    Bengaluru: "560001",
    Hubballi: "580020",
    Mangaluru: "575001",
    Mysuru: "570001",
  },
  "tamil nadu": {
    Chennai: "600001",
    Coimbatore: "641001",
    Madurai: "625001",
    Salem: "636001",
    Tiruchirappalli: "620001",
  },
  puducherry: { Puducherry: "605001" },
  kerala: {
    Kochi: "682001",
    Kozhikode: "673001",
    Thiruvananthapuram: "695001",
  },
  "west bengal": { Asansol: "713301", Kolkata: "700001", Siliguri: "734001" },
  odisha: { Bhubaneswar: "751001", Cuttack: "753001" },
  assam: { Guwahati: "781001" },
  bihar: { Patna: "800001" },
  jharkhand: { Dhanbad: "826001", Jamshedpur: "831001", Ranchi: "834001" },
};
/** Cities of more than one state, or maybe so: their name tells no state. */
const stateless = [
  "Aurangabad",
  "Durgapur",
  "Kota",
  "Raipur",
  "Secunderabad",
  "Srinagar",
  "Udaipur",
];
/** An area without a city, in a PIN that only one state has. */
const far = { "madhya pradesh": "302001", other: "462001" };

test("every city of the list has its state and a real PIN there, or no state", () => {
  const listed = Object.entries(citiesByState).flatMap(([state, names]) =>
    names.split(";").map((names) => `${state}: ${names.split(",")[0]}`),
  );
  const expected = [
    ...Object.entries(cityPins).flatMap(([state, names]) =>
      Object.keys(names).map((name) => `${state}: ${name}`),
    ),
    ...stateless.map((name) => `: ${name}`),
  ];
  assert.deepEqual(listed.sort(), expected.sort());
});

for (const [state, names] of Object.entries(cityPins))
  test(`without a city in the area, cities of ${state} are another place only where the PIN isn't theirs`, () => {
    for (const [name, pin] of Object.entries(names)) {
      assert.ok(pinFits(state, pin), name);
      const text = `8 mins\nSector 5, ${name}`;
      assert.ok(!sure("Sector 5", pin, text).some(Boolean), name);
      const away = state === "madhya pradesh" ? far[state] : far.other;
      assert.ok(sure("Sector 5", away, text).every(Boolean), name);
      assert.ok(sure(undefined, away, text).every(Boolean), name);
      // Only as a whole part, as ever.
      assert.ok(!sure("Sector 5", away, `${name} Road`).some(Boolean), name);
    }
  });

test("for an area without a city, a city is another place only in a state whose PINs never begin like it", () => {
  for (const [pin, city, other] of [
    ["110005", "Noida", true],
    ["110005", "Gurugram", true],
    ["110005", "New Delhi", false],
    ["122009", "Noida", true],
    ["122009", "New Delhi", true],
    ["122009", "Gurugram", false],
    ["201301", "Gurugram", true],
    ["201301", "New Delhi", true],
    ["201301", "Noida", false],
    // Known limit: two cities of one state.
    ["122009", "Faridabad", false],
    ["560001", "Mysuru", false],
    // 24 is in Uttar Pradesh and Uttarakhand, 40 in Maharashtra and Goa, 16 in Punjab and Chandigarh.
    ["244001", "Jaipur", true],
    ["400001", "Jaipur", true],
    ["160017", "Jaipur", true],
    ["244001", "Dehradun", false],
    ["244001", "Meerut", false],
    ["160017", "Ludhiana", false],
  ] as const)
    for (const locality of ["Sector 5", "Sector 5, Sample Road"])
      assert.ok(
        sure(locality, pin, `8 mins\nSector 5, ${city}`).every(
          (is) => is === other,
        ),
        `${pin} ${city}`,
      );
  // Beside a city that may be the user's own, another one proves nothing.
  for (const city of ["Noida", "Delhi"])
    assert.ok(
      !sure("Sector 5", "122009", `Gurugram, ${city}`).some(Boolean),
      city,
    );
});

test("a city whose name is in two states tells nothing about a PIN", () => {
  for (const name of stateless)
    for (const pin of [...Object.values(far), "110005", "560001"])
      assert.ok(
        !sure("Sector 5", pin, `Sector 5, ${name}`).some(Boolean),
        name,
      );
});

const neighbours = [
  ["Hyderabad", "500001", "Secunderabad", "500003"],
  ["Mumbai", "400001", "Navi Mumbai", "400703"],
  ["Mumbai", "400001", "Thane", "400601"],
  ["Navi Mumbai", "400703", "Thane", "400601"],
  ["Noida", "201301", "Greater Noida", "201310"],
  ["Chandigarh", "160017", "Mohali", "160055"],
  ["Mohali", "160055", "Zirakpur", "140603"],
  // Here the PIN tells: 140603 is none of Chandigarh's.
  ["Chandigarh", "160017", "Zirakpur", "140603"],
] as const;
test("a neighbour city that addresses use too is doubtful, but its PIN or another state isn't", () => {
  for (const [a, pinA, b, pinB] of neighbours)
    for (const [city, pin, shown, otherPin] of [
      [a, pinA, b, pinB],
      [b, pinB, a, pinA],
    ] as const) {
      const from = `Sector 5, ${city}`;
      const why = `${city} reads ${shown}`;
      for (const text of [`Sector 5, ${shown}`, `8 mins\n${shown}`])
        assert.ok(!sure(from, pin, text).some(Boolean), why);
      for (const text of [
        `Sector 5, ${shown} ${otherPin}`,
        `Sector 5, ${shown}, Kerala`,
        `${shown}, Jaipur`,
      ])
        assert.ok(sure(from, pin, text).every(Boolean), `${why}: ${text}`);
    }
});

test("a neighbour city stays in doubt whatever the PIN says, also without a city in the area", () => {
  for (const [a, pinA, b, pinB] of neighbours)
    for (const [pin, shown] of [
      [pinA, b],
      [pinB, a],
    ] as const)
      assert.ok(
        !sure("Sector 5", pin, `Sector 5, ${shown}`).some(Boolean),
        `${pin} reads ${shown}`,
      );
});

test("cities that are only near each other stay different", () => {
  const near = [
    ["Delhi", "110005"],
    ["Gurugram", "122009"],
    ["Faridabad", "121001"],
    ["Noida", "201301"],
    ["Ghaziabad", "201001"],
  ] as const;
  for (const [city, pin] of near)
    for (const [shown] of near)
      assert.ok(
        sure(`Sector 5, ${city}`, pin, `Sector 5, ${shown}`).every(
          (is) => is === (shown !== city),
        ),
        `${city} reads ${shown}`,
      );
  assert.ok(sure("Sector 5, Chandigarh", "160017", "Panchkula").every(Boolean));
  assert.ok(sure("Sector 5, Panchkula", "134109", "Chandigarh").every(Boolean));
});

test("only a whole answer of the page is a header", () => {
  const good = { text: " Sector 5 ", label: "", parts: ["Sector 5"] };
  assert.deepEqual(parseHeader(JSON.stringify(good)), {
    ...good,
    text: "Sector 5",
  });
  for (const bad of [
    "",
    "null",
    "{",
    "[]",
    JSON.stringify({ ...good, text: " " }),
    JSON.stringify({ ...good, parts: "Sector 5" }),
    JSON.stringify({ ...good, parts: [1] }),
    JSON.stringify({ ...good, label: undefined }),
  ])
    assert.equal(parseHeader(bad), null, bad);
});

test("a missing city is added behind the typed area, and nothing typed is changed", () => {
  assert.equal(withCity("DLF Phase 5", "Gurugram"), "DLF Phase 5, Gurugram");
  assert.equal(withCity("DLF Phase 5, ", "Gurugram"), "DLF Phase 5, Gurugram");
  assert.equal(withCity("Main Market", "Smalltown"), "Main Market, Smalltown");
  for (const [text, city] of [
    // The same city, also under its other name, and another one: the user's word stays.
    ["DLF Phase 5, Gurugram", "Gurugram"],
    ["DLF Phase 5 Gurgaon", "Gurugram"],
    ["DLF Phase 5, gurugram", "Gurgaon"],
    ["Sector 18, Noida", "Gurugram"],
    // A city that isn't in the list.
    ["Main Market, smalltown", "Smalltown"],
    ["DLF Phase 5", ""],
    ["", "Gurugram"],
    ["122002", "Gurugram"],
    // Longer than the box takes.
    ["A".repeat(75), "Gurugram"],
  ] as const)
    assert.equal(withCity(text, city), text);
  assert.equal(withCity("A".repeat(70), "Gurugram").length, 80);
});

test("a city's other names are the same city, and never another place", () => {
  for (const [state, entries] of Object.entries(citiesByState))
    for (const entry of entries.split(";")) {
      const names = entry.split(",");
      const pin = cityPins[state]?.[names[0] ?? ""] ?? "431001";
      for (const typed of names)
        for (const shown of names)
          assert.ok(
            !sure(
              `Sample Colony, ${typed}`,
              pin,
              `Sample Colony, ${shown}`,
            ).some(Boolean),
            `${typed}: ${shown}`,
          );
    }
});

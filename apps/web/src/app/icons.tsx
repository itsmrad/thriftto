const paths = {
  bag: "M4 7h16l1 14H3L4 7Zm4 3V6a4 4 0 0 1 8 0v4",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  phone: "M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2ZM11 18h2",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  check: "m4 12 5 5L20 6",
  back: "m15 18-6-6 6-6",
  next: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  close: "M6 6l12 12M6 18 18 6",
  list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  store:
    "M3 9.5 4.5 4h15L21 9.5M3 9.5a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12v8h14v-8M10 20v-5h4v5",
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      className={`icon icon-${name}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

/** Wordmark initial on the store's brand colour; one squircle shape for every store. */
const initials = {
  blinkit: "b",
  zepto: "z",
  instamart: "i",
  bigbasket: "bb",
  "amazon-now": "a",
  "flipkart-minutes": "f",
  jiomart: "j",
};

export function Store({
  id,
  size = "m",
}: {
  id: keyof typeof initials;
  size?: "s" | "m" | "l";
}) {
  return (
    <span className={`store ${id} ${size}`} aria-hidden="true">
      {initials[id]}
    </span>
  );
}

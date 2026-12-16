const paths = {
  bag: "M4 7h16l1 14H3L4 7Zm4 3V6a4 4 0 0 1 8 0v4",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  phone: "M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2ZM11 18h2",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  check: "m4 12 5 5L20 6",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      className={`icon ${name}`}
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

const initials = {
  blinkit: "b",
  zepto: "Z",
  instamart: "i",
  bigbasket: "bb",
  "amazon-now": "a",
  "flipkart-minutes": "F",
  jiomart: "J",
};

export function Store({ id }: { id: keyof typeof initials }) {
  return (
    <span className={`store ${id}`} aria-hidden="true">
      {initials[id]}
    </span>
  );
}

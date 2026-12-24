/** A company's row and its page exist only while its own switch is true. The Rides tab has another. */
// Either one alone lets taps reach the real company: these pages don't pass `UNCOVER` (../build.ts).
// Both stay false until a phone has shown the page.
export const UBER_ON: boolean = false;
export const OLA_ON: boolean = false;

/** Flipkart Minutes' map page, "Set Delivery location": the only one where its "Confirm" is pressed. */
export const minutesMapPage = (href: string) =>
  /^https:\/\/www\.flipkart\.com\/address-map\/changeShippingAddress\/add(?:[?#]|$)/.test(
    href,
  );

/** What the card there says besides the place. */
export const mapCardWords = new Set([
  "set delivery location",
  "deliver to",
  "change",
  "confirm",
]);

/** Anywhere on that page these make "Confirm" more than a place: the user's to press. */
export const mapAsks =
  /\b(?:terms?|conditions?|policy|policies|privacy|agree\w*|accept\w*|consent\w*|allow\w*|notif\w*|whatsapp|sms|orders?|ordering|pay|pays|paying|payments?|buy|buying|purchas\w*|check ?out|sav(?:e|es|ed|ing|ings)|subscri\w*|log ?in|sign ?(?:in|up)|otp|phone|mobile|charges?|fees?|install|download|(?:not|\w+n['’ ]t|(?:do|does|is|are|wo|ca)nt|unable to|cannot) (?:\w+ )?deliver\w*|not here yet|un ?serviceable|not (?:yet )?serviceable|not available|coming soon|be there soon)\b/i;

/**
 * The store's own sentence in place of that card (seen 23 Dec 2026): it brings nothing to the place on the map.
 * Only these words say so to the user; `mapAsks` also stops at words that merely sound like it.
 */
export const mapAway = /\bwe currently do not deliver at this location\b/i;

/** What may stand beside a single suggestion in Minutes' window. Any other word may make it a saved address. */
export const windowWords = [
  "select delivery address",
  "use my current location",
];

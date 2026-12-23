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
  /\b(?:terms?|conditions?|policy|policies|privacy|agree\w*|accept\w*|consent\w*|allow\w*|notif\w*|whatsapp|sms|orders?|ordering|pay|pays|paying|payments?|buy|buying|purchas\w*|check ?out|sav(?:e|es|ed|ing|ings)|subscri\w*|log ?in|sign ?(?:in|up)|otp|phone|mobile|charges?|fees?|install|download|not deliver|not here yet)\b/i;

/** What may stand beside a single suggestion in Minutes' window. Any other word may make it a saved address. */
export const windowWords = [
  "select delivery address",
  "use my current location",
];

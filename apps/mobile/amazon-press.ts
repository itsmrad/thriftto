/** The place control in the header of Now and of amazon.in. */
export const AMAZON_PLACE =
  '[data-testid="address-selection"],[data-testid="delivery-address"],#nav-global-location-popover-link,#glow-ingress-line2,#glow-ingress-block,#nav-global-location-data-modal-action,#nav-greeting-location';

/** The two pages Amazon Now's place is set on. Amazon may add a query or "#x" of its own: only host and path count.
 * A route after "#" is a page of its own. */
export function amazonPlacePage(href: string): "home" | "front" | undefined {
  const path =
    /^https:\/\/www\.amazon\.in(\/|\/tez\/browse\/home)(?:\?[^#]*)?(?:#(?!!?\/).*)?$/.exec(
      href,
    )?.[1];
  if (path) return path === "/" ? "front" : "home";
}

/** The same address, or the same one of those two pages. */
export const samePlacePage = (a: string, b: string) =>
  a === b ||
  (!!amazonPlacePage(a) && amazonPlacePage(a) === amazonPlacePage(b));

const said = (el: Element) =>
  (el.getAttribute("aria-label") || el.textContent || "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Every control thriftto presses to set Amazon Now's place, by its own marks. Anything else is not pressed there,
 * whatever it looks like. The search field, "Add" and "Go to cart" have their marks where they are pressed.
 */
export function amazonKnows(control: Element, href: string) {
  const page = amazonPlacePage(href);
  if (!page) return false;
  const pressed = control.matches("button,[role=button]");
  // On both pages: what opens the place.
  if (
    control.matches(AMAZON_PLACE) ||
    (pressed &&
      (!!control.querySelector(AMAZON_PLACE) ||
        /^(?:select|choose|set|change|enter|update) (?:your )?(?:delivery )?(?:location|address|pin ?code)$/i.test(
          said(control),
        )))
  )
    return true;
  // amazon.in, for a guest: the PIN link and the button beside the PIN field.
  if (page === "front")
    return control.matches(
      "#GLUXMobilePostalCodeLink,#GLUXMobilePostalCodeLink a,#GLUXZipUpdate input[type=submit],#GLUXZipUpdate input[type=button],div.GLUX_Full_Width_Mobile_Zip input[type=submit]",
    );
  // Now's home: a saved address, and the button that confirms it.
  return (
    control.matches(
      '[data-testid="saved-address"],[data-testid="saved-address-option"],#GLUXAddressList [data-address-id],[id^="GLUXAddressBlock-"],[role=dialog] [role=radio],[data-testid="address-bottom-sheet"] [role=option]',
    ) ||
    (pressed &&
      !!control.closest("[role=dialog],[aria-modal=true],dialog[open]") &&
      /^(?:confirm location|use this location|deliver here)$/i.test(
        said(control),
      ))
  );
}

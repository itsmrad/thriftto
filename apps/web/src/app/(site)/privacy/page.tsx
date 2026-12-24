import type { Metadata } from "next";
import { ReportLink } from "../report";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What the thriftto app and this website do with your information today.",
};

// Every statement here describes code in this repository. Change the two together.
export default function Privacy() {
  return (
    <main id="content" className="wrap" tabIndex={-1}>
      <h1>Privacy</h1>
      <p className="lead">
        What the thriftto app and this website do with your information today.
        Last updated 23 December 2026.
      </p>

      <section>
        <h2>In short</h2>
        <ul className="bullets">
          <li>
            There are no thriftto accounts. It doesn’t ask for your name, phone
            number or email address.
          </li>
          <li>
            The app and this website have no advertising and no analytics or
            tracking code of their own.
          </li>
          <li>thriftto doesn’t sell anything.</li>
        </ul>
      </section>

      <section>
        <h2>What the app saves on your phone</h2>
        <ul className="bullets">
          <li>
            Your delivery location (the map point, area, PIN code, label and
            house or flat number you entered), in the phone’s secure storage.
            The house or flat number isn’t sent to anyone.
          </li>
          <li>
            Your cart with its PIN code, saved items, recent searches and recent
            items, which stores you connected, and which of those didn’t confirm
            your area or showed another place (only the store, not the place it
            showed). If your saved cart can’t be read in full, the app keeps a
            copy of it on your phone only, until you empty the cart or delete
            the app.
          </li>
          <li>
            If you confirm yourself that a store shows your area, or the store
            names it when the app sets it: that answer, your PIN code and a
            check value made from the text the store showed. The text itself,
            which can hold your address, isn’t saved.
          </li>
          <li>Each store’s sign-in cookies, in the app’s browser storage.</li>
          <li>If you use AI help, a random ID for it.</li>
        </ul>
      </section>

      <section>
        <h2>Stores</h2>
        <p>
          Store pages open inside thriftto, and the app reads prices from them
          on your phone. When you sign in, your password and one-time code go to
          the store on its own page. thriftto doesn’t save them or send them to
          itself.
        </p>
        <p>
          When you set a delivery location, the app opens the pages of all seven
          grocery stores, also ones you haven’t connected, and gives them your
          area and PIN code, and some of them the map point. (On first use,
          Instamart waits until you open it.)
        </p>
        <p>
          To show the stores’ icons, the app asks Apple’s picture server for
          them, also before you connect a store, and keeps them on your phone.
          That server sees your phone’s internet address, as with any picture.
          Nothing about you, your location or your searches is sent with the
          request.
        </p>
        <p>
          A store also sees what you search there and what you add to its cart.
          Its own privacy policy applies. Disconnecting a store in thriftto
          doesn’t sign you out of it.
        </p>
      </section>

      <section>
        <h2>Maps and location</h2>
        <p>
          Your phone’s location is used only when you ask for it, to place the
          map or suggest a PIN code, and thriftto asks for an approximate one.
          You can type your area instead.
        </p>
        <p>
          Map pictures come from OpenStreetMap. Area searches, PIN codes and map
          points can go to Photon (run by Komoot), to Nominatim (run by
          OpenStreetMap), and to your phone’s own location service from Apple or
          Google.
        </p>
      </section>

      <section>
        <h2>thriftto’s own server</h2>
        <p>
          The release settings give the app no thriftto server, so a release
          build sends thriftto nothing. A test version connected to a thriftto
          server sends it your PIN code and the words you search, to fetch
          recorded prices. In a development build, you can also tap “Send to
          thriftto” and confirm. That sends the prices and product details you
          saved from store pages, when you saw them, and your PIN code, and the
          server keeps them.
        </p>
        <p>
          AI help works only with a server set up for it, and the app asks
          before using it. If you allow it, the list line you ask about, or
          product names from your search results, go through thriftto’s server
          to Anthropic, an AI company. To explain a basket plan, only stores,
          counts and amounts go to Anthropic; item names go to thriftto’s server
          but not to Anthropic. The server tells app installs apart by a random
          ID, to limit requests.
        </p>
      </section>

      <section>
        <h2>This website</h2>
        <ul className="bullets">
          <li>
            These pages have no forms and load nothing from other websites.
          </li>
          <li>They set no cookies.</li>
          <li>
            The website’s code keeps no log of visits. Any computer that serves
            a website sees your network address.
          </li>
          <li>
            Two older pages, /search and /list, are still on this site, though
            nothing here links to them. The PIN code and item names you enter
            there go to thriftto’s server. On /search they are also part of the
            page address, so your browser history keeps them.
          </li>
        </ul>
      </section>

      <section>
        <h2>Removing what is saved</h2>
        <p>
          Deleting the app removes what it saved, including store sign-ins. On
          an iPhone the saved delivery location can stay in the keychain, so
          remove it first: tap “Deliver to”, then “Enter address manually”, then
          “Forget saved location”. If you install thriftto again, it deletes
          that location when it first starts. Forgetting it doesn’t sign you out
          of the stores, and items already in your cart keep their PIN code.
        </p>
      </section>

      <section>
        <h2>Questions</h2>
        <p>
          thriftto’s code is public, so you can check all of this. Ask in an
          issue on GitHub. Issues are public, so leave out anything private.
        </p>
        <ReportLink />
      </section>
    </main>
  );
}

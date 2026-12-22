import { answerPage, embeddedCounts } from "../../engine/page.ts";

// A small made-up store, for the engine and contract tests only.
answerPage(
  (context) => {
    const text = document.body.textContent ?? "";
    if (/access denied/i.test(text)) return { state: "blocked" };
    if (/prove you are human/i.test(text))
      return { state: "needs-user", why: "check" };
    if (/log in to continue/i.test(text))
      return { state: "needs-user", why: "sign-in" };
    if (/nothing found/i.test(text)) return { state: "empty" };
    const pin = document.querySelector("header")?.getAttribute("data-pin");
    if (context.place && pin !== context.place.pin)
      return { state: "changed", code: "wrong-place" };
    const embedded = document.querySelector("#data")?.textContent;
    if (embedded) {
      const data = JSON.parse(embedded);
      return embeddedCounts(context, { pin: data.pin })
        ? { state: "ok", data: data.prices }
        : { state: "changed", code: "old-data" };
    }
    const cards = [...document.querySelectorAll(".card")];
    const prices = cards
      .map((card) => Number(card.getAttribute("data-paise")))
      .filter((paise) => paise > 0);
    if (prices.length) return { state: "ok", data: prices };
    return { state: "changed", code: cards.length ? "no-offers" : "no-cards" };
  },
  {
    book: () => document.querySelector<HTMLButtonElement>("#book")?.click(),
  },
);

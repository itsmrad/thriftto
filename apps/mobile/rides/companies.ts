import type {
  RidePlace,
  RideTrip,
} from "../../../packages/capture/src/rides/answer.ts";
import { pageScripts } from "../capture.bundle.ts";
import { madeUp } from "./build.ts";
import { OLA_ON, olaUrl } from "./ola.ts";
import { placeLine } from "./places.ts";

export type Company = {
  id: string;
  name: string;
  /** Its page with this trip. Absent: thriftto neither reads nor opens it yet. */
  url?: (trip: RideTrip) => string;
  /** Whether thriftto reads a fare from that page. */
  reads: boolean;
  /** The script that reads it. Empty when the page answers by itself, as a made-up one does. */
  script: string;
  /** Said on its row instead of a fare. */
  note: string;
  /** Said when it wants a sign-in. Its row then opens its page for that. */
  signIn?: string;
};

const none = (id: string, name: string): Company => ({
  id,
  name,
  reads: false,
  script: "",
  note: `${name} fares aren't available in thriftto yet.`,
});

/** Its page takes a place only as "name,city": its own script has no place for a point. */
const words = ({ name, city }: RidePlace) =>
  encodeURIComponent(`${name.replace(/[,/\\]+/g, " ")},${city}`);

const rapido: Company = {
  id: "rapido",
  name: "Rapido",
  reads: true,
  script: pageScripts.rapido ?? "",
  note: "",
  url: ({ pickup, drop }) =>
    `https://m.rapido.bike/unup-home/seo/${words(pickup)}/${words(drop)}?version=v3`,
};

const ola: Company = {
  id: "ola",
  name: "Ola",
  reads: true,
  script: pageScripts.ola ?? "",
  note: "",
  signIn: "Sign in to Ola to see its fares.",
  url: olaUrl,
};

/**
 * A build with a made-up server shows the made-up companies and loads no real company's page;
 * every other build has none of them.
 */
export function companies(origin = madeUp, olaOn = OLA_ON): Company[] {
  if (!origin)
    return [rapido, olaOn ? ola : none("ola", "Ola"), none("uber", "Uber")];
  const demo = (id: string, name: string): Company => ({
    id,
    name,
    reads: true,
    // Alder's page is drawn as Rapido's is, so the real reader is tried on it.
    script: id === "alder" ? (pageScripts.rapido ?? "") : "",
    note: "",
    // The trip rides in the fragment, which no server is sent.
    url: ({ pickup, drop }) =>
      `${origin}/c/${id}#${encodeURIComponent(JSON.stringify([placeLine(pickup), placeLine(drop)]))}`,
  });
  return [
    demo("alder", "Alder"),
    demo("birch", "Birch"),
    demo("cedar", "Cedar"),
    none("ola", "Ola"),
    none("uber", "Uber"),
  ];
}

/** "Compare" only when thriftto reads fares of two companies or more. */
export function screenWords(all: readonly Company[]) {
  const [first, ...more] = all.filter(({ reads }) => reads);
  return more.length
    ? { title: "Compare fares for one trip", button: "Compare fares" }
    : {
        title: first ? `${first.name}'s fares for one trip` : "Ride fares",
        button: "See fares",
      };
}

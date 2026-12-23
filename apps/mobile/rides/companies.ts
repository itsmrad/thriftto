import type { RideTrip } from "../../../packages/capture/src/rides/answer.ts";
import { madeUp } from "./build.ts";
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
};

const none = (id: string, name: string): Company => ({
  id,
  name,
  reads: false,
  script: "",
  note: `${name} fares aren't available in thriftto yet.`,
});

/**
 * A build with a made-up server shows the made-up companies and loads no company's page; every
 * other build has none of them.
 */
export function companies(origin = madeUp): Company[] {
  if (!origin)
    return [none("rapido", "Rapido"), none("ola", "Ola"), none("uber", "Uber")];
  const demo = (id: string, name: string): Company => ({
    id,
    name,
    reads: true,
    script: "",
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
  ];
}

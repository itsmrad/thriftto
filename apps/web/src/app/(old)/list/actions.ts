"use server";

import { z } from "zod";
import { prices } from "../../prices";
import type { Match } from "./basket";

export async function checkItems(
  pin: string,
  queries: string[],
): Promise<Match[]> {
  if (
    !z
      .string()
      .regex(/^[1-9]\d{5}$/)
      .safeParse(pin).success ||
    !z.array(z.string().min(2).max(80)).min(1).max(12).safeParse(queries)
      .success
  )
    throw new Error("Invalid list");
  const checks = new Map<string, Promise<Match>>();
  for (const query of queries) {
    if (checks.has(query)) continue;
    checks.set(
      query,
      prices(pin, query).then((data) => {
        if (typeof data === "string")
          return { pin, groups: [], note: data, unchecked: true };
        return {
          pin,
          groups: data.groups,
          note: data.truncated
            ? "More packs exist. Refine your search."
            : data.groups.length
              ? ""
              : "No matching pack",
        };
      }),
    );
  }
  return Promise.all(
    queries.map((query) => checks.get(query) as Promise<Match>),
  );
}

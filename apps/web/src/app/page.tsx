import { createDemoSearch } from "@swiftto/comparison/demo";
import Comparison from "./comparison";

export const dynamic = "force-dynamic";

export default function Home() {
  const initial = createDemoSearch()({ pin: "560001", query: "milk" });
  return <Comparison initial={initial} />;
}

import Comparison from "./comparison";

export const dynamic = "force-dynamic";

export default function Home() {
  return <Comparison demoTime={Date.now()} />;
}

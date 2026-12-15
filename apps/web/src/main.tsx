import { createRoot } from "react-dom/client";

function App() {
  return null;
}

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing root element");
}
createRoot(root).render(<App />);

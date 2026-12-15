import "@fontsource-variable/manrope";
import "@fontsource-variable/newsreader";
import "./styles.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Swift To — Compare grocery prices",
  description:
    "Compare sample grocery prices, availability and price history by PIN in India.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}

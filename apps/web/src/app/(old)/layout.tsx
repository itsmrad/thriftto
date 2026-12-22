import "@fontsource-variable/manrope";
import "./styles.css";
import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Header, ShoppingList } from "./shopping";

export const metadata: Metadata = {
  title: "thriftto — Compare grocery prices",
  description:
    "Compare grocery prices, availability and price history by PIN in India.",
  robots: { index: false, follow: false },
};

export default async function Layout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en-IN">
      <body>
        <ShoppingList>
          <a className="skip" href="#content">
            Skip to content
          </a>
          <Header />
          {children}
        </ShoppingList>
      </body>
    </html>
  );
}

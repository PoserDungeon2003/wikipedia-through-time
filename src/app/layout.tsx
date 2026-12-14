import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Wikipedia Through Time — ask Finnish history, grounded in Wikipedia",
  description:
    "Semantic search, cited answers, fact-checking and cross-language comparison over Wikipedia's History of Finland articles, powered by MariaDB Vector.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

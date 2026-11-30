import type { Metadata } from "next";
import "./globals.css";
import "./dashboard.css";
import "./trust.css";
import "./auth.css";
import { AppProvider } from "@/lib/store";
import { Header } from "@/components/header";

export const metadata: Metadata = {
  title: "Vacante — Parking, reimagined",
  description: "Affordable parking in unused commercial spaces across Vancouver.",
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body><AppProvider><Header />{children}</AppProvider></body>
    </html>
  );
}

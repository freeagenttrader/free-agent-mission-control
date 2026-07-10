import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Free Agent Mission Control",
  description: "TradingView signals. Market intelligence. Broker execution. You stay in control.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

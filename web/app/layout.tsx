import "./globals.css";
import type { Metadata, Viewport } from "next";
import Shell from "./_ui/Shell";

export const metadata: Metadata = {
  title: "Haqdaar",
  description: "Fair aid, from request to delivery",
  manifest: "/manifest.json",
  icons: { icon: "/icon.svg" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0c3b33" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head><link rel="preload" href="/fonts/anek-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" /></head>
      <body><Shell>{children}</Shell></body>
    </html>
  );
}

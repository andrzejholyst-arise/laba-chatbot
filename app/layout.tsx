import localFont from "next/font/local";
import type { Metadata, Viewport } from "next";
import { siteUrl } from "../lib/site-url";
import "./globals.css";
import SessionGuard from "./session-guard";

const nunito = localFont({
  src: "./fonts/NunitoSans.ttf", display: "swap", variable: "--font-nunito", weight: "200 900",
});

const description = "Dla osób, które pracują na etacie i uczą się wieczorami. Wklej listę zadań, a Plan Tygodnia ułoży ją w wolne wieczory, po trzy najważniejsze sprawy na dzień.";

export const metadata: Metadata = {
  // Pełne adresy obrazu podglądu: https://agent.holyst.pl albo NEXT_PUBLIC_SITE_URL.
  metadataBase: siteUrl(),
  applicationName: "Plan Tygodnia",
  title: { default: "Plan Tygodnia — trzy najważniejsze sprawy na każdy dzień", template: "%s · Plan Tygodnia" },
  description,
  openGraph: { type: "website", locale: "pl_PL", siteName: "Plan Tygodnia", title: "Plan Tygodnia — trzy najważniejsze sprawy na każdy dzień", description },
  twitter: { card: "summary_large_image", title: "Plan Tygodnia — trzy najważniejsze sprawy na każdy dzień", description },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eceef2" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0d12" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pl" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: `(function(){try{var t=localStorage.getItem('studio-nova-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;}catch(e){}})();` }} /></head>
      <body className={nunito.variable}>
        <SessionGuard />
        {children}
      </body>
    </html>
  );
}

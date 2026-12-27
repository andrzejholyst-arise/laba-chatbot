import type { Metadata } from "next";
import { siteUrl } from "../../lib/site-url";
import Reel from "./reel";

// Publiczna, statyczna rolka (15 s) do nagrania i wysłania. Bez danych, bez modelu, bez sesji.
export const metadata: Metadata = {
  title: "Rolka",
  robots: { index: false, follow: false },
};

// Sam host, bez https:// (agent.holyst.pl albo NEXT_PUBLIC_SITE_URL).
function siteAddress() { return siteUrl().host; }

export default function ReelPage() {
  return <Reel address={siteAddress()} />;
}

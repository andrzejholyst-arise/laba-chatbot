import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../lib/auth";
import { czasPL } from "../../lib/briefing-format";
import { listBriefings, type StoredBriefing } from "../../lib/briefing-store";
import ThemeToggle from "../theme-toggle";
import styles from "./briefings.module.css";

export const metadata: Metadata = { title: "Briefingi" };

// Zamienia adresy https:// w treści na linki; reszta jest zwykłym tekstem.
function withLinks(text: string) {
  return text.split(/(https:\/\/[^\s)]+)/g).map((part, index) => index % 2
    ? <a key={index} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part);
}

// Etykiety wyzwalaczy (w bazie „ręcznie” zapisane z polskim znakiem).
const TRIGGERS: Record<string, string> = { cron: "cron", "ręcznie": "ręcznie", webhook: "webhook" };
const triggerLabel = (trigger: string) => TRIGGERS[trigger] ?? trigger;
// Pierwszy niepusty wiersz treści jako podgląd w zwiniętym wpisie.
const firstLine = (text: string) => text.split("\n").find(line => line.trim())?.trim() ?? "";

async function ProtectedBriefings() {
  await connection();
  // Najpierw ktoś musi być zalogowany; dopiero potem czytamy tabelę kluczem secret.
  await requirePageUser();
  let items: StoredBriefing[] = [], error = "";
  try { items = await listBriefings(20); }
  // Szczegóły błędu tylko w logu serwera; na stronie zwykły komunikat.
  catch (cause) { console.error("[briefings] odczyt nieudany", cause instanceof Error ? cause.message : cause); error = "Nie udało się wczytać briefingów. Odśwież stronę za chwilę."; }
  return <main className={`app-page ${styles.page}`}>
    <header className="app-header"><div><p className="page-eyebrow">Plan Tygodnia</p><h1>Briefingi</h1></div><ThemeToggle variant="plain" /></header>
    <nav className="app-nav"><Link href="/" prefetch={false}>Wróć do czatu</Link><Link href="/misje" prefetch={false}>Misje</Link></nav>
    <p className="app-lead">Ostatnie 20 raportów porannych i reakcji na zdarzenia, wspólne dla wszystkich zalogowanych. Godziny w czasie polskim. Kliknij wpis, żeby zobaczyć pełną treść.</p>
    {error && <p className="app-error" role="alert">{error}</p>}
    {!error && !items.length && <p className="app-empty"><strong>Nie ma jeszcze żadnych briefingów.</strong>Pierwszy pojawi się tu po porannym automacie albo po zdarzeniu z webhooka.</p>}
    <ol className={styles.list} aria-label="Briefingi">{items.map(item => <li key={item.id} className={styles.card}>
      <details>
        <summary className={styles.summary}>
          <time dateTime={item.createdAt} className={styles.time}>{czasPL(item.createdAt)}</time>
          <span className={`${styles.badge} ${styles.trigger}`} data-trigger={item.trigger}>{triggerLabel(item.trigger)}</span>
          <span className={styles.badge} data-status={item.status}>{item.status}</span>
          <span className={styles.preview}>{firstLine(item.content)}</span>
        </summary>
        <div className={styles.content}>{withLinks(item.content)}</div>
      </details>
    </li>)}</ol>
  </main>;
}

export default function BriefingsPage() {
  return <Suspense fallback={<p className="page-loading" role="status">Wczytuję…</p>}><ProtectedBriefings /></Suspense>;
}

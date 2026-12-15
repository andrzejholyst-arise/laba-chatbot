import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../../lib/auth";
import { czasPL } from "../../../lib/briefing-format";
import { securityPanelFor } from "../../../lib/security-panel";
import ThemeToggle from "../../theme-toggle";
import styles from "./security.module.css";

export const metadata: Metadata = { title: "Bezpieczeństwo — Studio Nova" };

const tokens = (value: number) => value.toLocaleString("pl-PL");
const godzina = new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" });
function remaining(ms: number) {
  const minutes = Math.ceil(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

async function ProtectedSecurity() {
  await connection();
  const user = await requirePageUser();
  // Uprawnienie sprawdza securityPanelFor na serwerze, zanim cokolwiek odczyta kluczem secret.
  const panel = await securityPanelFor(user);
  if (panel.status !== "ok") {
    return <main className={styles.page}>
      <h1>Brak dostępu</h1>
      <p>Ta strona jest dostępna tylko dla administratorów.</p>
      <Link href="/" prefetch={false}>Wróć do czatu</Link>
    </main>;
  }
  const { events, overview, error } = panel;

  return <main className={styles.page}>
    <header className={styles.header}><div><p>STUDIO NOVA</p><h1>Bezpieczeństwo</h1></div><ThemeToggle /></header>
    <nav className={styles.navigation}><Link href="/" prefetch={false}>Wróć do czatu</Link><Link href="/briefings" prefetch={false}>Briefingi</Link></nav>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {overview && <p className={styles.dayInfo}>
      Bieżący dzień liczony od <strong>{czasPL(overview.startUtc)}</strong> (północ czasu polskiego).
      Limit dzienny odnowi się <strong>{czasPL(overview.endUtc)}</strong> — zostało <strong>{remaining(overview.msToReset)}</strong> (stan z {godzina.format(new Date())}).
    </p>}

    {overview && <section aria-labelledby="alerts">
      <h2 id="alerts">Alerty — dziś ({overview.day})</h2>
      <p className={styles.muted}>Osoby, które dziś przekroczyły limit (dzienny: {tokens(overview.limit)} tokenów; godzinowy: 50 wywołań) albo zużyły co najmniej 80% limitu dziennego ({tokens(Math.ceil(overview.limit * 0.8))} tokenów).</p>
      {!overview.alerts.length ? <p>Nikt dziś nie przekroczył limitu ani 80% limitu dziennego.</p> :
        <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th scope="col">Osoba</th><th scope="col">Limit</th><th scope="col">Tokeny dziś</th><th scope="col">% limitu</th><th scope="col">Ostatnia blokada</th></tr></thead>
          <tbody>{overview.alerts.map(alert => <tr key={alert.userId}>
            <td>{alert.email ?? alert.userId}</td><td>{alert.kinds.map(kind => <span key={kind} className={styles.badge} data-kind={kind}>{kind}</span>)}</td>
            <td className={styles.number}>{tokens(alert.tokensToday)}</td><td className={styles.number}>{alert.percent}%</td><td>{alert.lastAt ? czasPL(alert.lastAt) : "—"}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>}

    {overview && <section aria-labelledby="top">
      <h2 id="top">Top użytkowników — tokeny dziś</h2>
      {!overview.topUsers.length ? <p>Dziś nikt nie wywołał modelu.</p> :
        <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th scope="col">#</th><th scope="col">Osoba</th><th scope="col">Wywołania</th><th scope="col">Wejście</th><th scope="col">Wyjście</th><th scope="col">Razem</th></tr></thead>
          <tbody>{overview.topUsers.map((entry, index) => <tr key={entry.userId}>
            <td>{index + 1}</td><td>{entry.email ?? entry.userId}</td><td className={styles.number}>{entry.calls}</td>
            <td className={styles.number}>{tokens(entry.inputTokens)}</td><td className={styles.number}>{tokens(entry.outputTokens)}</td>
            <td className={styles.number}><strong>{tokens(entry.total)}</strong></td>
          </tr>)}</tbody>
        </table></div>}
    </section>}

    {!error && <section aria-labelledby="logs">
      <h2 id="logs">Logi — 50 ostatnich zdarzeń</h2>
      {!events.length ? <p>Brak zdarzeń.</p> :
        <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th scope="col">Czas (PL)</th><th scope="col">Rodzaj</th><th scope="col">Osoba</th><th scope="col">Powód</th></tr></thead>
          <tbody>{events.map(event => <tr key={event.id}>
            <td><time dateTime={event.createdAt}>{czasPL(event.createdAt)}</time></td>
            <td><span className={styles.badge} data-kind={event.kind}>{event.kind}</span></td>
            <td>{event.email ?? "—"}</td><td>{event.reason}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>}
  </main>;
}

export default function SecurityPage() {
  return <Suspense fallback={<p role="status">Sprawdzam dostęp…</p>}><ProtectedSecurity /></Suspense>;
}

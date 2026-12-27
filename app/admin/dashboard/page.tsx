import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../../lib/auth";
import { adminDashboardFor, parsePeriod, PERIODS, TOP_SPENDERS } from "../../../lib/admin-dashboard";
import { PRICE_CURRENCY } from "../../../lib/model-prices";
import AdminNav, { AdminDenied } from "../admin-nav";
import Charts from "./charts";
import styles from "../admin.module.css";

export const metadata: Metadata = { title: "Panel — liczby" };

type Search = Promise<{ [key: string]: string | string[] | undefined }>;
const n = (value: number) => value.toLocaleString("pl-PL");
const money = (value: number) => `${value.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${PRICE_CURRENCY}`;
const calls = (value: number) => `${n(value)} ${value === 1 ? "wywołania" : "wywołań"}`;

async function ProtectedDashboard({ searchParams }: { searchParams: Search }) {
  await connection();
  const user = await requirePageUser();
  const period = parsePeriod((await searchParams).okres);
  // Uprawnienie sprawdzane na serwerze przed jakimkolwiek odczytem danych (adminDashboardFor).
  const panel = await adminDashboardFor(user, period);
  if (panel.status !== "ok") return <AdminDenied />;
  const { data, error } = panel;
  const range = data ? `${data.from} – ${data.to} (${data.period} dni, czas polski, z dzisiejszym)` : "";
  return <main className={styles.page}>
    <AdminNav current="/admin/dashboard" title={`Ostatnie ${period} dni`} />
    <nav className={styles.periods} aria-label="Okres">
      {PERIODS.map(value => <Link key={value} href={value === 7 ? "/admin/dashboard" : `/admin/dashboard?okres=${value}`} prefetch={false}
        aria-current={value === period ? "page" : undefined}>{value} dni</Link>)}
    </nav>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {data && <>
      <section className={styles.tiles} aria-label="Podsumowanie">
        <article className={styles.tile}>
          <h2>Aktywni użytkownicy</h2>
          <p className={styles.value}>{n(data.totals.users)}</p>
          <p className={styles.source}>Różne konta z co najmniej jednym wywołaniem modelu. Tabela api_usage · {range}</p>
        </article>
        <article className={styles.tile}>
          <h2>Rozmowy</h2>
          <p className={styles.value}>{n(data.totals.conversations)}</p>
          <p className={styles.source}>Nowe rozmowy. Tabela conversations (created_at) · {range}</p>
        </article>
        <article className={styles.tile}>
          <h2>Tokeny</h2>
          <p className={styles.value}>{n(data.totals.tokens)}</p>
          <p className={styles.split}><span><i className={styles.dotIn} />wejściowe {n(data.totals.inputTokens)}</span><span><i className={styles.dotOut} />wyjściowe {n(data.totals.outputTokens)}</span></p>
          <p className={styles.source}>Kolumny input_tokens i output_tokens. Tabela api_usage · {range}</p>
        </article>
        <article className={styles.tile}>
          <h2>Koszt <span className={styles.badge}>szacunek</span></h2>
          <p className={styles.value}>{data.totals.cost === null ? "brak danych" : money(data.totals.cost)}</p>
          {data.totals.unpricedCalls > 0 && <p className={styles.warning}>
            {data.totals.cost === null ? `Brak ceny dla wszystkich ${calls(data.totals.unpricedCalls)}.` : `Bez kosztu: ${calls(data.totals.unpricedCalls)} z ${n(data.totals.calls)} — kwota jest zaniżona.`}
          </p>}
          <p className={styles.source}>
            Tokeny z api_usage × ceny z lib/model-prices.ts · {range}
            {data.unpricedModels.length > 0 && <> · bez ceny: {data.unpricedModels.join(", ")}</>}
          </p>
        </article>
      </section>
      <section className={styles.top5} aria-labelledby="top5">
        <h2 id="top5">{TOP_SPENDERS} osób z największym kosztem <span className={styles.badge}>szacunek</span></h2>
        {data.rankedBy === "tokens" && data.topSpenders.length > 0 && <p className={styles.warning}>Brak cen modeli w lib/model-prices.ts — koszt nieznany, kolejność według tokenów.</p>}
        {!data.topSpenders.length ? <p className={styles.muted}>W tym okresie nikt nie wywołał modelu.</p> :
          <div className={styles.scroll}><table className={styles.table}>
            <thead><tr><th scope="col">#</th><th scope="col">Osoba</th><th scope="col">Koszt</th><th scope="col">Tokeny wejściowe</th><th scope="col">Tokeny wyjściowe</th><th scope="col">Wywołania</th><th scope="col">Bez ceny</th></tr></thead>
            <tbody>{data.topSpenders.map((person, index) => <tr key={person.userId}>
              <td>{index + 1}</td><td>{person.email ?? person.userId}</td>
              <td className={styles.number}><strong>{person.cost === null ? "brak danych" : money(person.cost)}</strong></td>
              <td className={styles.number}>{n(person.inputTokens)}</td><td className={styles.number}>{n(person.outputTokens)}</td>
              <td className={styles.number}>{n(person.calls)}</td>
              <td className={styles.number}>{person.unpricedCalls ? calls(person.unpricedCalls) : "—"}</td>
            </tr>)}</tbody>
          </table></div>}
        <p className={styles.source}>Tabela api_usage (user_email, model, input_tokens, output_tokens) × ceny z lib/model-prices.ts · {range}. Koszt z wywołaniami bez ceny jest zaniżony.</p>
      </section>
      {data.truncated && <p className={styles.error}>Danych jest więcej niż 50 000 wierszy; liczby mogą być zaniżone.</p>}
      <Charts days={data.days} currency={PRICE_CURRENCY} />
    </>}
  </main>;
}

export default function AdminDashboardPage({ searchParams }: { searchParams: Search }) {
  return <Suspense fallback={<p className="page-loading" role="status">Wczytuję…</p>}><ProtectedDashboard searchParams={searchParams} /></Suspense>;
}

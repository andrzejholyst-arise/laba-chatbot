"use client";

import { Bar, BarChart, CartesianGrid, Legend, Tooltip, XAxis, YAxis } from "recharts";
import type { DayPoint } from "../../../lib/admin-dashboard";
import styles from "../admin.module.css";

// Wykresy dzień po dniu (Recharts działa w przeglądarce). Dostają gotowe liczby z serwera,
// tylko dla administratora — strona przekazuje je dopiero po sprawdzeniu ADMIN_EMAILS.
type Series = { key: keyof DayPoint; name: string; fill: string };
const charts: { id: string; title: string; series: Series[]; money?: boolean }[] = [
  { id: "users", title: "Aktywni użytkownicy", series: [{ key: "users", name: "Użytkownicy", fill: "var(--pt-navy-chart)" }] },
  { id: "conversations", title: "Rozmowy", series: [{ key: "conversations", name: "Rozmowy", fill: "var(--pt-navy-chart)" }] },
  { id: "tokens", title: "Tokeny: wejściowe i wyjściowe", series: [
    { key: "inputTokens", name: "Wejściowe", fill: "var(--pt-navy-chart)" },
    { key: "outputTokens", name: "Wyjściowe", fill: "var(--pt-yellow)" },
  ] },
  { id: "cost", title: "Koszt (szacunek)", money: true, series: [{ key: "cost", name: "Koszt", fill: "var(--pt-navy-chart)" }] },
];

export default function Charts({ days, currency }: { days: DayPoint[]; currency: string }) {
  const format = (money: boolean | undefined, value: unknown) => value === null || value === undefined ? "brak danych"
    : money ? `${Number(value).toLocaleString("pl-PL", { maximumFractionDigits: 4 })} ${currency}` : Number(value).toLocaleString("pl-PL");
  return <section className={styles.charts} aria-label="Wykresy dzień po dniu">
    {charts.map(chart => <figure key={chart.id} className={styles.chart}>
      <figcaption>{chart.title}</figcaption>
      <BarChart responsive style={{ width: "100%", height: 230 }} data={days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--pt-line)" />
        <XAxis dataKey="label" interval="preserveStartEnd" minTickGap={14} tick={{ fill: "var(--pt-ink-soft)", fontSize: 12 }} tickLine={false} axisLine={{ stroke: "var(--pt-line)" }} />
        <YAxis allowDecimals={!!chart.money} width={56} tick={{ fill: "var(--pt-ink-soft)", fontSize: 12 }} tickLine={false} axisLine={false}
          tickFormatter={value => Number(value).toLocaleString("pl-PL", { notation: "compact" })} />
        <Tooltip cursor={{ fill: "var(--pt-yellow-soft)" }} formatter={(value, name) => [format(chart.money, value), name]}
          contentStyle={{ background: "var(--pt-card)", border: "1px solid var(--pt-line)", borderRadius: 12, color: "var(--pt-ink)" }} />
        {chart.series.length > 1 && <Legend wrapperStyle={{ fontSize: 13 }} />}
        {chart.series.map((series, index) => <Bar key={series.key} dataKey={series.key} name={series.name} fill={series.fill} stackId={chart.id}
          radius={index === chart.series.length - 1 ? [6, 6, 0, 0] : undefined} maxBarSize={44} />)}
      </BarChart>
      {/* Tabela dla czytników ekranu: te same liczby co na wykresie. */}
      <table className={styles.visuallyHidden}>
        <caption>{chart.title} dzień po dniu</caption>
        <tbody>{days.map(day => <tr key={day.date}><th scope="row">{day.date}</th>
          {chart.series.map(series => <td key={series.key}>{series.name}: {format(chart.money, day[series.key])}</td>)}</tr>)}</tbody>
      </table>
    </figure>)}
  </section>;
}

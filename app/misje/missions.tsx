"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { missionAsText } from "../../lib/mission-text";
import type { MissionResponse, publicMissions } from "../../lib/missions";
import type { SavedRun } from "../../lib/mission-runs";
import ThemeToggle from "../theme-toggle";
import styles from "./missions.module.css";

const executedFormat = new Intl.DateTimeFormat("pl-PL", { dateStyle: "long", timeStyle: "medium", timeZone: "Europe/Warsaw" });
type PublicMission = ReturnType<typeof publicMissions>[number];

export default function Missions({ missions }: { missions: PublicMission[] }) {
  const [selectedId, setSelectedId] = useState(missions[0]?.id ?? "");
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<MissionResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [runs, setRuns] = useState<SavedRun[]>([]);
  const [runsError, setRunsError] = useState("");
  const [openedRun, setOpenedRun] = useState<string | null>(null);
  const pending = useRef(false);
  const mission = missions.find(item => item.id === selectedId);
  async function loadRuns(missionId: string) {
    setRunsError("");
    try {
      const response = await fetch(`/api/misje/wykonania?mission=${encodeURIComponent(missionId)}`);
      if (response.status === 401) { window.location.replace("/login"); return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) { setRuns([]); setRunsError(body?.error?.message || "Nie udało się wczytać historii wykonań."); return; }
      setRuns(body.runs);
    } catch { setRuns([]); setRunsError("Nie udało się wczytać historii wykonań."); }
  }
  useEffect(() => {
    setRuns([]); setRunsError(""); setOpenedRun(null);
    if (mission?.saveRuns) void loadRuns(mission.id);
  }, [mission?.id, mission?.saveRuns]);

  async function run() {
    if (!mission || pending.current) return;
    pending.current = true; setBusy(true); setError(""); setResult(null); setCopied(false); setOpenedRun(null);
    try {
      const response = await fetch("/api/misje", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mission: mission.id, values: Object.fromEntries(mission.fields.map(field => [field.name, values[field.name] ?? ""])) }) });
      if (response.status === 401) { window.location.replace("/login"); return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) { setError(body?.error?.message || "Nie udało się wykonać misji. Spróbuj ponownie."); return; }
      setResult(body);
      if (body.saved) void loadRuns(mission.id);
    } catch { setError("Nie udało się połączyć z serwerem. Spróbuj ponownie."); }
    finally { pending.current = false; setBusy(false); }
  }
  async function copyText(result: MissionResponse) {
    const name = missions.find(item => item.id === result.mission)?.name ?? "Misja";
    try {
      await navigator.clipboard.writeText(missionAsText(result, name, executedFormat.format(new Date(result.executedAt))));
      setCopied(true);
    } catch { setError("Nie udało się skopiować. Zaznacz wynik i skopiuj go ręcznie."); }
  }
  return <main className={`app-page ${styles.page}`}>
    <header className="app-header"><div><p className="page-eyebrow">Plan Tygodnia</p><h1>Misje</h1></div><ThemeToggle variant="plain" /></header>
    <nav className="app-nav"><Link href="/" prefetch={false}>Wróć do czatu</Link><Link href="/history" prefetch={false}>Historia</Link></nav>
    <p className="app-lead">Misja to zadanie, które agent wykonuje od danych wejściowych do gotowego raportu na ekranie. Niczego nie zapisuje i niczego nie wysyła.</p>
    <ul className={styles.list} aria-label="Dostępne misje">{missions.map(item => <li key={item.id}>
      <button type="button" aria-pressed={item.id === selectedId} disabled={busy} onClick={() => { setSelectedId(item.id); setResult(null); setError(""); }}>
        <strong>{item.name}</strong><span>{item.description}</span>
      </button>
      <details className={styles.guide}><summary>Cel, narzędzia, format wyniku i co sprawdzić</summary>
        <dl>
          <dt>Cel</dt><dd>{item.guide.goal}</dd>
          <dt>Dostępne narzędzia</dt><dd>{item.guide.tools}</dd>
          <dt>Format wyniku</dt><dd>{item.guide.format}</dd>
          <dt>Co sprawdzić przed użyciem wyniku</dt><dd><ul>{item.guide.check.map(point => <li key={point}>{point}</li>)}</ul></dd>
        </dl>
      </details></li>)}</ul>
    {mission && <form noValidate aria-busy={busy} onSubmit={event => { event.preventDefault(); void run(); }}>
      {mission.fields.map(field => <div key={field.name} className={styles.field}>
        <label htmlFor={`field-${field.name}`}>{field.label}</label>
        <input id={`field-${field.name}`} value={values[field.name] ?? ""} maxLength={field.maxLength} placeholder={field.placeholder} disabled={busy} onChange={event => setValues({ ...values, [field.name]: event.target.value })} />
        <small>{field.hint ? `${field.hint} ` : ""}{(values[field.name] ?? "").length} / {field.maxLength} znaków</small>
      </div>)}
      <button type="submit" disabled={busy || !mission}>Uruchom misję</button>
      {busy && <p className="app-status" role="status">Agent pracuje… (to może potrwać nawet do {Math.ceil((mission?.timeLimitSeconds ?? 60) / 60)} min)</p>}
      {error && <p className="app-error" role="alert">{error}</p>}
    </form>}
    {mission?.saveRuns && <section className={styles.runs} aria-labelledby="runs-heading">
      <h2 id="runs-heading">Ostatnie wykonania</h2>
      {runsError && <p className="app-error" role="alert">{runsError}</p>}
      {!runsError && !runs.length && <p className="app-empty"><strong>Brak zapisanych wykonań.</strong>Uruchom misję powyżej — wynik pojawi się tutaj.</p>}
      <ul>{runs.map(run => <li key={run.id}><button type="button" aria-pressed={openedRun === run.id} disabled={busy} onClick={() => { setResult(run.result); setOpenedRun(run.id); setError(""); setCopied(false); }}>
        <time dateTime={run.createdAt}>{executedFormat.format(new Date(run.createdAt))}</time>
        <span>{mission.fields.map(field => run.input[field.name]).filter(Boolean).join(" · ")}</span>
      </button></li>)}</ul>
    </section>}
    {result && <article className={styles.report} aria-label="Wynik misji">
      {result.needsInput ? <div role="status"><h2>Agent potrzebuje więcej danych</h2><p>Nie zgaduję. Uzupełnij poniższe i uruchom misję ponownie:</p><ul>{result.needsInput.map(issue => <li key={issue}>{issue}</li>)}</ul></div>
      : result.noResults ? <p role="status">Brak danych: wyszukiwanie w internecie nic nie zwróciło, więc nie przygotowałem wyniku. Spróbuj innego lub węższego tematu.</p> : <>
        {result.sections.map(section => <section key={section.title}>
          <h2>{section.title}</h2>
          {section.text && <p>{section.text}</p>}
          {section.table && <div className={styles.tableWrap}><table><thead><tr><th scope="col">{section.table.corner ?? "Kryterium"}</th>{section.table.columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
            <tbody>{section.table.rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th>{row.cells.map((cell, index) => typeof cell === "string" ? <td key={index} className={cell === "brak danych" ? styles.nodata : undefined}>{cell}</td> : <td key={index}><a href={cell.href} target="_blank" rel="noopener noreferrer">{cell.text}</a></td>)}</tr>)}</tbody></table></div>}
          {section.facts && <ul>{section.facts.map((fact, index) => <li key={index}>{fact.text} [{fact.source}]</li>)}</ul>}
          {section.items && (section.items.length ? <ul>{section.items.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className={styles.nodata}>Agent nie zgłosił braków.</p>)}
        </section>)}
        <section><h2>Źródła</h2><ul className={styles.sources}>{result.sources.map((source, index) => <li key={source.url}>[{index + 1}] <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul></section>
      </>}
      {!result.noResults && !result.needsInput && <p><button type="button" className="btn-secondary" onClick={() => void copyText(result)}>Kopiuj jako tekst</button>{copied && <span role="status"> Skopiowano.</span>}</p>}
      {result.saved === false && result.saveError && <p className="app-error" role="alert">{result.saveError}</p>}
      {result.saved && <p className={styles.executed}>Wynik zapisano w historii wykonań.</p>}
      {openedRun && <p className={styles.executed}>To zapisany wynik z historii.</p>}
      <p className={styles.executed}>Wykonano: <time dateTime={result.executedAt}>{executedFormat.format(new Date(result.executedAt))}</time></p>
    </article>}
  </main>;
}

"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { MAX_EMAILS, MAX_TRIAGE_TEXT, priorityCounts, sortItems, splitEmails, type TriageItem } from "../../lib/email-triage";
import ThemeToggle from "../theme-toggle";
import styles from "./email-triage.module.css";

export default function EmailTriage() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [items, setItems] = useState<TriageItem[]>([]);
  const [copied, setCopied] = useState<number | null>(null);
  const pending = useRef(false);
  const count = splitEmails(text).length;
  const counts = priorityCounts(items);

  async function sort() {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(""); setItems([]); setCopied(null);
    try {
      const response = await fetch("/api/email-triage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      if (response.status === 401) { window.location.replace("/login"); return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) { setError(body?.error?.message || "Nie udało się posortować maili. Spróbuj ponownie."); return; }
      setItems(sortItems(body.results));
    } catch { setError("Nie udało się połączyć z serwerem. Spróbuj ponownie."); }
    finally { pending.current = false; setBusy(false); }
  }
  async function copy(index: number, draft: string) {
    try { await navigator.clipboard.writeText(draft); setCopied(index); }
    catch { setError("Nie udało się skopiować. Zaznacz szkic i skopiuj go ręcznie."); }
  }
  return <main className={`app-page ${styles.page}`}>
    <header className="app-header"><div><p className="page-eyebrow">Plan Tygodnia</p><h1>Triage maili</h1></div><ThemeToggle variant="plain" /></header>
    <nav className="app-nav"><Link href="/" prefetch={false}>Wróć do czatu</Link><Link href="/history" prefetch={false}>Historia</Link></nav>
    <p className="app-lead">Wklej maile oddzielone linią z samymi trzema myślnikami (<code>---</code>). Najwyżej {MAX_EMAILS} naraz. Agent niczego nie wysyła — szkice kopiujesz i wysyłasz sam.</p>
    <form noValidate aria-busy={busy} onSubmit={event => { event.preventDefault(); void sort(); }}>
      <label htmlFor="emails">Maile</label>
      <textarea id="emails" rows={16} value={text} maxLength={MAX_TRIAGE_TEXT} disabled={busy} onChange={event => setText(event.target.value)} />
      <small>Wykryte maile: {count}{count > MAX_EMAILS ? ` — za dużo, najwyżej ${MAX_EMAILS}` : ""}</small>
      <button type="submit" disabled={busy || count === 0 || count > MAX_EMAILS}>Posortuj</button>
      {busy && <p className="app-status" role="status">Sortuję maile…</p>}
      {error && <p className="app-error" role="alert">{error}</p>}
    </form>
    {items.length > 0 && <p className={styles.summary} role="status">Wysoki: <strong>{counts.wysoki}</strong> · Średni: <strong>{counts["średni"]}</strong> · Niski: <strong>{counts.niski}</strong>{counts.bledy > 0 && <> · Błędy: <strong>{counts.bledy}</strong></>}</p>}
    <ol className={styles.cards} aria-label="Wyniki">{items.map(item => <li key={item.index} className={styles.card}>
      {item.ok ? <>
        <h2>{item.result.temat}</h2>
        <p className={styles.sender}>Od: {item.result.nadawca}</p>
        <p><span className={styles.badge}>Kategoria: {item.result.kategoria}</span> <span className={`${styles.badge} ${styles[item.result.priorytet === "wysoki" ? "high" : item.result.priorytet === "średni" ? "medium" : "low"]}`}>Priorytet: {item.result.priorytet}</span></p>
        <p>{item.result.uzasadnienie}</p>
        <pre className={styles.draft}>{item.result.szkic.split(/(\[DO UZUPEŁNIENIA: [^\]]+\])/).map((part, i) => part.startsWith("[DO UZUPEŁNIENIA:") ? <mark key={i} className={styles.missing}>{part}</mark> : part)}</pre>
        {item.result.zrodla.map(title => <p key={title} className={styles.source}>📎 Źródło: {title}</p>)}
        <button type="button" className="btn-secondary" onClick={() => void copy(item.index, item.result.szkic)}>Kopiuj szkic</button>
        {copied === item.index && <span role="status"> Skopiowano.</span>}
      </> : <>
        <h2>Mail {item.index + 1}</h2>
        <p className="app-error" role="alert">{item.error.message}</p>
      </>}
    </li>)}</ol>
  </main>;
}

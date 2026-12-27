"use client";

import Link from "next/link";
import ThemeToggle from "../theme-toggle";
import { useEffect, useRef, useState } from "react";
import { MAX_SETTINGS_TEXT, MAX_TASKS_TEXT, planDays, type PlanSettings, type WeekPlan as Plan } from "../../lib/week-plan";
import styles from "./plan.module.css";

const example = "Mam 12 zadań i 3 wolne wieczory. Ułóż mi plan na ten tydzień.";

export default function WeekPlan() {
  const [zadania, setZadania] = useState("");
  const [wolnyCzas, setWolnyCzas] = useState("");
  const [ustawienia, setUstawienia] = useState<PlanSettings>({ godzinyPracy: "", staleTerminy: "" });
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const pending = useRef(false);
  const names = new Map(planDays().map(d => [d.data, d.nazwa]));

  useEffect(() => {
    let active = true;
    fetch("/api/plan").then(async response => {
      if (response.status === 401) { window.location.replace("/login?next=/plan"); return; }
      const body = await response.json().catch(() => null);
      if (active && response.ok && body?.ustawienia) setUstawienia(body.ustawienia);
    }).catch(() => { /* Bez zapisanych terminów strona nadal działa. */ });
    return () => { active = false; };
  }, []);

  async function call(method: "POST" | "PUT", payload: unknown) {
    const response = await fetch("/api/plan", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    if (response.status === 401) { window.location.replace("/login?next=/plan"); return null; }
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error?.message || "Coś poszło nie tak. Spróbuj ponownie.");
    return body;
  }
  async function save() {
    setError(""); setSaved("");
    try { if (await call("PUT", ustawienia)) setSaved("Zapisano. Następnym razem te dane będą już wpisane."); }
    catch (e) { setError(e instanceof Error ? e.message : "Nie udało się zapisać."); }
  }
  async function makePlan() {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(""); setSaved(""); setPlan(null);
    try { const body = await call("POST", { zadania, wolnyCzas, ustawienia }); if (body) setPlan(body.plan); }
    catch (e) { setError(e instanceof Error ? e.message : "Nie udało się połączyć z serwerem. Spróbuj ponownie."); }
    finally { pending.current = false; setBusy(false); }
  }
  const field = (key: keyof PlanSettings) => ({
    value: ustawienia[key], maxLength: MAX_SETTINGS_TEXT, disabled: busy,
    onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setUstawienia(current => ({ ...current, [key]: event.target.value })),
  });

  return <main className={styles.page}>
    <header className={styles.header}>
      <p className={styles.kicker}>Plan Tygodnia</p>
      <h1>Trzy najważniejsze sprawy na każdy dzień</h1>
      <p className={styles.lead}>Dla osób, które pracują na etacie i uczą się wieczorami. Wklej wszystkie zadania jednym ciągiem, a agent ułoży z nich plan na najbliższe siedem dni.</p>
      <nav className={styles.navigation}><Link href="/" prefetch={false}>Wróć do czatu</Link><ThemeToggle variant="plain" /></nav>
    </header>

    <form className={styles.form} noValidate aria-busy={busy} onSubmit={event => { event.preventDefault(); void makePlan(); }}>
      <section className={styles.block}>
        <h2>Stałe rzeczy</h2>
        <p className={styles.hint}>Wpisz raz i zapisz. Agent nie planuje niczego w tych godzinach.</p>
        <label htmlFor="work">Godziny pracy</label>
        <textarea id="work" rows={2} placeholder="np. pon–pt 8:00–16:00, dojazd 40 minut" {...field("godzinyPracy")} />
        <label htmlFor="fixed">Stałe terminy</label>
        <textarea id="fixed" rows={3} placeholder="np. wtorek 18:00–21:00 zajęcia, sobota 9:00 basen" {...field("staleTerminy")} />
        <div className={styles.row}>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => void save()}>Zapisz stałe rzeczy</button>
          {saved && <span role="status">{saved}</span>}
        </div>
      </section>

      <section className={styles.block}>
        <h2>Ten tydzień</h2>
        <label htmlFor="free">Wolny czas</label>
        <textarea id="free" rows={2} placeholder="np. wolne wieczory: poniedziałek, środa, czwartek od 19:00; niedziela przedpołudnie" value={wolnyCzas} maxLength={MAX_SETTINGS_TEXT} disabled={busy} onChange={event => setWolnyCzas(event.target.value)} />
        <label htmlFor="tasks">Zadania</label>
        <textarea id="tasks" rows={8} placeholder="Wklej listę jednym ciągiem, np. raport kwartalny do piątku, rozdział 3 do egzaminu, zapłacić rachunki, oddać książki…" value={zadania} maxLength={MAX_TASKS_TEXT} disabled={busy} onChange={event => setZadania(event.target.value)} />
        <p className={styles.hint}>Przykład pytania: „{example}”</p>
        <div className={styles.row}>
          <button type="submit" disabled={busy || !zadania.trim()}>Ułóż plan</button>
          {busy && <span role="status">Układam plan…</span>}
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </section>
    </form>

    {plan && <section className={styles.result} aria-label="Plan tygodnia">
      <ol className={styles.days}>{plan.dni.map(day => <li key={day.data} className={styles.day}>
        <h3>{names.get(day.data) ?? day.data}</h3>
        {day.zadania.length ? <ol className={styles.tasks}>{day.zadania.map((task, i) => <li key={i}>
          <strong>{task.tytul}</strong>
          <span className={styles.when}>{task.kiedy}</span>
          <span className={styles.why}>{task.dlaczego}</span>
        </li>)}</ol> : <p className={styles.free}>Bez zadań. Czas na odpoczynek.</p>}
      </li>)}</ol>
      {plan.pozaPlanem.length > 0 && <div className={styles.block}>
        <h2>Nie zmieściło się w tym tygodniu</h2>
        <ul>{plan.pozaPlanem.map((task, i) => <li key={i}>{task}</li>)}</ul>
      </div>}
      {plan.uwaga && <p className={styles.note}>{plan.uwaga}</p>}
    </section>}
  </main>;
}

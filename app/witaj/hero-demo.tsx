"use client";

import { useEffect, useState } from "react";
import styles from "./landing.module.css";

// Zwykły tekst na stronie, nie wywołanie modelu. Pokazuje, jak wygląda rozmowa w aplikacji.
const QUESTION = "Mam 12 zadań i 3 wolne wieczory. Ułóż mi plan na ten tydzień.";
const ANSWER = "Wklej listę jednym ciągiem. Rozłożę ją na trzy wieczory, najwyżej po trzy sprawy, a resztę wypiszę osobno.";
const PLAN = [
  { day: "Poniedziałek", items: ["Rozdział 3 do egzaminu", "Szkic raportu", "Opłacić rachunki"] },
  { day: "Środa", items: ["Raport — wersja końcowa", "Ćwiczenia do zajęć"] },
  { day: "Czwartek", items: ["Prezentacja na piątek", "Oddać książki"] },
];
const TOTAL = QUESTION.length + ANSWER.length;

export default function HeroDemo() {
  // -1: jeszcze bez JS (cały tekst widoczny), potem liczba wpisanych znaków.
  const [typed, setTyped] = useState(-1);
  const [planShown, setPlanShown] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setTyped(TOTAL); setPlanShown(true); return; }
    let count = 0;
    let timer: ReturnType<typeof setTimeout>;
    setTyped(0);
    const tick = () => {
      count += 1;
      setTyped(count);
      if (count < TOTAL) timer = setTimeout(tick, count === QUESTION.length ? 650 : count < QUESTION.length ? 34 : 20);
      else timer = setTimeout(() => setPlanShown(true), 350);
    };
    timer = setTimeout(tick, 700);
    return () => clearTimeout(timer);
  }, []);

  const all = typed < 0;
  const q = all ? QUESTION.length : Math.min(typed, QUESTION.length);
  const a = all ? ANSWER.length : Math.max(0, typed - QUESTION.length);
  const showAnswer = all || typed >= QUESTION.length;
  const showPlan = all || planShown;
  // Pełny tekst zajmuje miejsce od początku (niewidoczna reszta), więc nic nie skacze.
  const write = (text: string, count: number) => <>
    <span>{text.slice(0, count)}</span>
    {count < text.length && <span className={styles.caret} />}
    <span className={styles.ghostText}>{text.slice(count)}</span>
  </>;

  return <figure className={styles.demo}>
    <figcaption className={styles.demoLabel}>Przykład</figcaption>
    <p className={styles.visuallyHidden}>Ty: {QUESTION} Plan Tygodnia: {ANSWER} {PLAN.map(d => `${d.day}: ${d.items.join(", ")}.`).join(" ")}</p>
    <div className={styles.demoBody} aria-hidden="true">
      <div className={styles.bubbleUser}><b>Ty</b>{write(QUESTION, q)}</div>
      <div className={styles.bubbleAgent} data-on={showAnswer}><b>Plan Tygodnia</b>{write(ANSWER, a)}</div>
      <ol className={styles.demoPlan} data-on={showPlan}>
        {PLAN.map((day, index) => <li key={day.day} style={{ "--delay": `${index * 140}ms` } as React.CSSProperties}>
          <span>{day.day}</span>
          <ol>{day.items.map(item => <li key={item}>{item}</li>)}</ol>
        </li>)}
      </ol>
    </div>
  </figure>;
}

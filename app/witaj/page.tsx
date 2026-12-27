import type { Metadata } from "next";
import Link from "next/link";
import ThemeToggle from "../theme-toggle";
import HeroDemo from "./hero-demo";
import Reveal from "./reveal";
import styles from "./landing.module.css";
import { features } from "../../lib/landing-content";

// Strona powitalna dla osób niezalogowanych. proxy.ts pokazuje ją pod adresem /.
// Statyczna treść: bez modelu, bez bazy i bez sprawdzania sesji.
export const metadata: Metadata = {
  title: { absolute: "Plan Tygodnia — trzy najważniejsze sprawy na każdy dzień" },
  description: "Dla osób, które pracują na etacie i uczą się wieczorami. Wklej listę zadań, a Plan Tygodnia ułoży ją w wolne wieczory, po trzy sprawy na dzień.",
};

const SIGNUP = "/login?konto=nowe";


const steps = [
  { title: "Załóż konto", text: "E-mailem albo przez Google." },
  { title: "Kliknij przykład", text: "W czacie czeka gotowe pytanie o plan tygodnia." },
  { title: "Zadaj własne pytanie", text: "Wklej swoje zadania i wolne wieczory." },
];

const people = [
  { day: "pon–pt", text: "Pracujesz do szesnastej, a wieczorem masz zajęcia albo kurs." },
  { day: "sesja", text: "Przed egzaminem lista spraw jest dłuższa niż tydzień." },
  { day: "wt · czw", text: "Masz stałe terminy, na przykład trening lub dojazdy, i plan ma je omijać." },
];

const questions = [
  { q: "Czy muszę coś instalować?", a: "Nie. Plan Tygodnia działa w przeglądarce, także na telefonie. Logujesz się e-mailem albo kontem Google." },
  { q: "Co dzieje się z moimi danymi?", a: "Rozmowy i zapisane terminy są przypisane do Twojego konta i baza pokazuje je tylko Tobie. Żeby ułożyć plan, treść Twoich zadań trafia do modelu językowego." },
  { q: "Czy są limity?", a: "Tak: dzienny limit użycia, liczony od północy, i najwyżej 50 zapytań na godzinę. Po przekroczeniu zobaczysz, o której limit się odnowi." },
  { q: "Czy agent sam coś zapisuje w kalendarzu?", a: "Nie. Dostajesz plan do przeczytania. Niczego nie dodaje do kalendarza i nikomu niczego nie wysyła." },
];

export default function Landing() {
  return <div className={styles.landing}>
    <Reveal />
    <a className={styles.skip} href="#tresc">Przejdź do treści</a>

    <header className={styles.hero}>
      <div className={styles.backdrop} aria-hidden="true">
        <svg className={styles.shapes} viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice">
          <circle className={styles.orbA} cx="980" cy="160" r="220" />
          <circle className={styles.orbB} cx="160" cy="700" r="260" />
          <rect className={styles.orbC} x="640" y="520" width="190" height="190" rx="36" />
        </svg>
        <div className={styles.grid} />
      </div>
      <nav className={styles.topbar} aria-label="Główna">
        <span className={styles.logo}><span className={styles.logoMark} aria-hidden="true" />Plan Tygodnia</span>
        <span className={styles.topActions}><ThemeToggle variant="navy" /><Link className={styles.topLink} href="/login" prefetch={false}>Zaloguj się</Link></span>
      </nav>
      <div className={styles.heroInner}>
        <div className={styles.heroCopy}>
          <p className={styles.kicker}>Dla osób, które pracują na etacie i uczą się wieczorami</p>
          <h1>Trzy najważniejsze sprawy na&nbsp;każdy dzień <span className={styles.accent}>tygodnia.</span></h1>
          <p className={styles.lead}>Wklejasz wszystkie zadania jednym ciągiem. Plan Tygodnia rozkłada je na wolne wieczory, z dala od godzin pracy.</p>
          <div className={styles.actions}>
            <Link className={styles.cta} href={SIGNUP} prefetch={false}>Zacznij za darmo</Link>
            <Link className={styles.ghost} href="/login" prefetch={false}>Mam już konto</Link>
          </div>
        </div>
        <HeroDemo />
      </div>
    </header>

    <main id="tresc">
      <section className={styles.contrast} aria-labelledby="problem">
        <h2 id="problem" className={styles.visuallyHidden}>Problem i rezultat</h2>
        <div className={styles.before} data-reveal="left">
          <p className={styles.tag}>Dziś</p>
          <p className={styles.big}>Dwanaście zadań, trzy wolne wieczory i&nbsp;żadnego pomysłu, od czego zacząć.</p>
          <p>Każdy wieczór zaczyna się od przeglądania listy, a kończy na tym, co było najłatwiejsze.</p>
        </div>
        <div className={styles.after} data-reveal="right">
          <p className={styles.tag}>Z Planem Tygodnia</p>
          <p className={styles.big}>Na każdy dzień najwyżej trzy sprawy, ułożone od najważniejszej.</p>
          <p>Siadasz wieczorem i wiesz, co robisz. Reszta czeka na swój dzień.</p>
        </div>
      </section>

      <section className={styles.features} aria-labelledby="funkcje">
        <div className={styles.sectionHead} data-reveal="up">
          <p className={styles.eyebrow}>Co potrafi</p>
          <h2 id="funkcje">Mniej układania, więcej robienia.</h2>
        </div>
        <ul className={styles.bento}>
          {features.map((feature, index) => <li key={feature.title} className={styles[`tile${index + 1}`]} data-reveal={index === 0 ? "up" : "rise"} style={{ "--delay": `${index * 120}ms` } as React.CSSProperties}>
            <span className={styles.tileNumber} aria-hidden="true">0{index + 1}</span>
            <h3>{feature.title}</h3>
            <p>{feature.text}</p>
            {index === 0 && <div className={styles.paste} aria-hidden="true">
              <span>raport do piątku, rozdział 3, rachunki, oddać książki, prezentacja…</span>
              <span className={styles.pasteArrow}>↓</span>
              <span className={styles.pasteDays}><b>pon</b><b>śr</b><b>czw</b></span>
            </div>}
            {index === 1 && <div className={styles.week} aria-hidden="true">
              {["pon", "wt", "śr", "czw", "pt"].map((day, i) => <span key={day} className={i === 1 || i === 3 ? styles.busy : undefined}><b>{day}</b>{i === 1 || i === 3 ? "zajęcia" : "wolne"}</span>)}
            </div>}
          </li>)}
        </ul>
      </section>

      <section className={styles.steps} aria-labelledby="kroki">
        <div className={styles.sectionHead} data-reveal="up">
          <p className={styles.eyebrow}>Jak to działa</p>
          <h2 id="kroki">Trzy kroki do pierwszego planu.</h2>
        </div>
        <ol className={styles.timeline}>
          {steps.map((step, index) => <li key={step.title} data-reveal="down" style={{ "--delay": `${index * 160}ms` } as React.CSSProperties}>
            <span className={styles.stepNumber} aria-hidden="true">{index + 1}</span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </li>)}
        </ol>
      </section>

      <section className={styles.people} aria-labelledby="dla-kogo">
        <div className={styles.peopleHead} data-reveal="left">
          <p className={styles.eyebrow}>Dla kogo</p>
          <h2 id="dla-kogo">Dla Ciebie, jeśli…</h2>
        </div>
        <ul className={styles.situations}>
          {people.map((person, index) => <li key={person.day} data-reveal="right" style={{ "--delay": `${index * 120}ms` } as React.CSSProperties}>
            <span className={styles.chip}>{person.day}</span>
            <p>{person.text}</p>
          </li>)}
        </ul>
      </section>

      <section className={styles.faq} aria-labelledby="pytania">
        <div className={styles.faqHead} data-reveal="up">
          <p className={styles.eyebrow}>Pytania</p>
          <h2 id="pytania">Zanim zaczniesz.</h2>
        </div>
        <div className={styles.faqList} data-reveal="fade">
          {questions.map(item => <details key={item.q}>
            <summary>{item.q}</summary>
            <p>{item.a}</p>
          </details>)}
        </div>
      </section>
    </main>

    <footer className={styles.footer}>
      <div className={styles.finalCta} data-reveal="up">
        <h2>Ułóż pierwszy tydzień jeszcze dziś wieczorem.</h2>
        <Link className={styles.cta} href={SIGNUP} prefetch={false}>Zacznij za darmo</Link>
      </div>
      <p className={styles.footnote}><span className={styles.logoMark} aria-hidden="true" />Plan Tygodnia</p>
    </footer>
  </div>;
}

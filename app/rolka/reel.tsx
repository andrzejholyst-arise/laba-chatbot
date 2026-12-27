"use client";

import { useEffect, useState } from "react";
import { features, HEADLINE, PROBLEM, PRODUCT_NAME } from "../../lib/landing-content";
import styles from "./reel.module.css";

// Cała animacja to CSS z opóźnieniami (0–15 s). Ponowne odtworzenie = nowy klucz,
// czyli świeże elementy, w których animacje startują od zera.
export default function Reel({ address }: { address: string | null }) {
  const [run, setRun] = useState(0);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "r" && !event.ctrlKey && !event.metaKey && !event.altKey) setRun(value => value + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return <main className={styles.stage} onClick={() => setRun(value => value + 1)} title="Kliknij albo naciśnij R, żeby odtworzyć od początku">
    <p className={styles.visuallyHidden}>Rolka {PRODUCT_NAME}, 15 sekund. Kliknij albo naciśnij R, żeby odtworzyć od początku.</p>
    <div key={run} className={styles.frame}>
      <div className={styles.backdrop} aria-hidden="true">
        <svg className={styles.shapes} viewBox="0 0 900 1600" preserveAspectRatio="xMidYMid slice">
          <circle className={styles.orbA} cx="760" cy="220" r="260" />
          <circle className={styles.orbB} cx="120" cy="1380" r="300" />
          <rect className={styles.orbC} x="520" y="1040" width="220" height="220" rx="44" />
        </svg>
        <div className={styles.grid} />
      </div>
      <div className={styles.progress} aria-hidden="true"><span /></div>

      <section className={`${styles.scene} ${styles.problem}`}>
        <p className={styles.eyebrow}>Dla osób, które pracują i uczą się wieczorami</p>
        <h1>{PROBLEM}</h1>
      </section>

      <section className={`${styles.scene} ${styles.features}`}>
        <p className={styles.eyebrow}>{PRODUCT_NAME} potrafi</p>
        <ol>
          {features.map((feature, index) => <li key={feature.title} className={styles[`f${index + 1}`]}>
            <span className={styles.number}>0{index + 1}</span>
            <h2>{feature.title}</h2>
            <p>{feature.short}</p>
          </li>)}
        </ol>
      </section>

      <section className={`${styles.scene} ${styles.final}`}>
        <p className={styles.logo}><span className={styles.logoMark} aria-hidden="true" />{PRODUCT_NAME}</p>
        <h2>{HEADLINE.replace(" tygodnia.", "")} <span className={styles.accent}>tygodnia.</span></h2>
        {address && <p className={styles.address}>{address}</p>}
      </section>
    </div>
  </main>;
}

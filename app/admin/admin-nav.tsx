import Link from "next/link";
import ThemeToggle from "../theme-toggle";
import styles from "./admin.module.css";

const links = [
  { href: "/admin/dashboard", label: "Liczby" },
  { href: "/admin/users", label: "Użytkownicy" },
  { href: "/admin/security", label: "Bezpieczeństwo" },
];

// Wspólny nagłówek i menu panelu. Pokazywany dopiero po sprawdzeniu administratora.
export default function AdminNav({ current, title }: { current: string; title: string }) {
  return <header className={styles.top}>
    <div className={styles.brand}>
      <p className={styles.logo}><span className={styles.logoMark} aria-hidden="true" />Plan Tygodnia · panel</p>
      <h1>{title}</h1>
    </div>
    <nav className={styles.nav} aria-label="Panel administratora">
      {links.map(link => <Link key={link.href} href={link.href} prefetch={false} aria-current={link.href === current ? "page" : undefined}>{link.label}</Link>)}
      <Link href="/" prefetch={false} className={styles.back}>Wróć do aplikacji</Link>
      <ThemeToggle variant="plain" />
    </nav>
  </header>;
}

export function AdminDenied() {
  return <main className={styles.page}>
    <h1>Brak dostępu</h1>
    <p>Ta strona jest dostępna tylko dla administratorów.</p>
    <p><Link href="/" prefetch={false}>Wróć do aplikacji</Link></p>
  </main>;
}

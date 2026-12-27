"use client";

import { useMemo, useState } from "react";
import type { AdminUserRow } from "../../../lib/admin-users";
import styles from "../admin.module.css";

const n = (value: number) => value.toLocaleString("pl-PL");
const date = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", dateStyle: "short", timeStyle: "short" });
const when = (iso: string | null) => iso ? date.format(new Date(iso)) : "—";
type SortKey = "tokens7d" | "tokensToday" | "conversations" | "blockedAttempts" | "createdAt";

export default function UsersTable({ users: initial, selfId }: { users: AdminUserRow[]; selfId: string }) {
  const [users, setUsers] = useState(initial);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("tokens7d");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter(user => !q || (user.email ?? "").toLowerCase().includes(q))
      .sort((a, b) => sort === "createdAt" ? b.createdAt.localeCompare(a.createdAt) : b[sort] - a[sort]);
  }, [users, query, sort]);

  async function toggle(user: AdminUserRow) {
    const action = user.banned ? "unblock" : "block";
    const question = action === "block"
      ? `Zablokować konto ${user.email ?? user.id}? Ta osoba od razu straci dostęp do aplikacji.`
      : `Odblokować konto ${user.email ?? user.id}?`;
    if (!window.confirm(question)) return;
    setBusy(user.id); setMessage("");
    try {
      const response = await fetch("/api/admin/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: user.id, action }) });
      if (response.status === 401) { window.location.replace("/login?next=/admin/users"); return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) { setMessage(body?.error?.message ?? "Nie udało się zmienić stanu konta."); return; }
      setUsers(list => list.map(item => item.id === user.id ? { ...item, banned: !!body.banned } : item));
      setMessage(`${action === "block" ? "Zablokowano" : "Odblokowano"}: ${user.email ?? user.id}.`);
    } catch { setMessage("Nie udało się połączyć z serwerem."); }
    finally { setBusy(""); }
  }

  return <section aria-label="Konta">
    <div className={styles.toolbar}>
      <label>Szukaj po e-mailu<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="np. anna@" /></label>
      <label>Sortuj<select value={sort} onChange={event => setSort(event.target.value as SortKey)}>
        <option value="tokens7d">Tokeny z 7 dni</option>
        <option value="tokensToday">Tokeny dziś</option>
        <option value="conversations">Liczba rozmów</option>
        <option value="blockedAttempts">Zablokowane próby</option>
        <option value="createdAt">Najnowsze konta</option>
      </select></label>
      <p className={styles.count}>Kont: {shown.length} z {users.length}</p>
    </div>
    {message && <p role="status" className={styles.notice}>{message}</p>}
    <div className={styles.scroll}><table className={styles.table}>
      <thead><tr>
        <th scope="col">E-mail</th><th scope="col">Założone</th><th scope="col">Ostatnie logowanie</th>
        <th scope="col">Rozmowy</th><th scope="col">Tokeny 7 dni</th><th scope="col">Tokeny dziś</th>
        <th scope="col">Zablokowane próby</th><th scope="col">Stan</th><th scope="col"><span className={styles.visuallyHidden}>Akcja</span></th>
      </tr></thead>
      <tbody>{shown.map(user => <tr key={user.id}>
        <td>{user.email ?? "—"}{user.protected && <span className={styles.badge}>admin</span>}</td>
        <td>{when(user.createdAt)}</td><td>{when(user.lastSignInAt)}</td>
        <td className={styles.number}>{n(user.conversations)}</td><td className={styles.number}>{n(user.tokens7d)}</td>
        <td className={styles.number}>{n(user.tokensToday)}</td><td className={styles.number}>{n(user.blockedAttempts)}</td>
        <td><span className={user.banned ? styles.stateBlocked : styles.stateActive}>{user.banned ? "zablokowane" : "aktywne"}</span></td>
        <td>{user.id === selfId || (user.protected && !user.banned) ? <span className={styles.muted}>—</span> :
          <button type="button" className={user.banned ? styles.secondary : styles.danger} disabled={busy === user.id} onClick={() => void toggle(user)}>
            {busy === user.id ? "Chwileczkę…" : user.banned ? "Odblokuj" : "Zablokuj"}
          </button>}</td>
      </tr>)}</tbody>
    </table></div>
    {!shown.length && <p>Brak kont pasujących do wyszukiwania.</p>}
  </section>;
}

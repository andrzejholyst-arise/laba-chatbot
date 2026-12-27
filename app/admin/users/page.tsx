import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../../lib/auth";
import { adminGate } from "../../../lib/admin";
import { adminUsers, type AdminUserRow } from "../../../lib/admin-users";
import AdminNav, { AdminDenied } from "../admin-nav";
import UsersTable from "./users-table";
import styles from "../admin.module.css";

export const metadata: Metadata = { title: "Panel — użytkownicy" };

async function ProtectedUsers() {
  await connection();
  const user = await requirePageUser();
  // Uprawnienie sprawdzane na serwerze przed odczytem listy kont.
  const gate = await adminGate(user, "/admin/users");
  if (gate.status !== "ok") return <AdminDenied />;
  let data: { users: AdminUserRow[]; from: string; today: string } | null = null, error = "";
  try { data = await adminUsers(); } catch (cause) { error = cause instanceof Error ? cause.message : "Nie udało się wczytać kont."; }
  return <main className={styles.page}>
    <AdminNav current="/admin/users" title="Użytkownicy" />
    {error && <p className={styles.error} role="alert">{error}</p>}
    {data && <>
      <p className={styles.source}>Konta: Supabase Auth. Rozmowy: tabela conversations (wszystkie). Tokeny: api_usage od {data.from} i dziś ({data.today}, od północy czasu polskiego). Zablokowane próby: security_events od {data.from} (limity, brak dostępu). Blokada konta działa od razu.</p>
      <UsersTable users={data.users} selfId={gate.admin.id} />
    </>}
  </main>;
}

export default function AdminUsersPage() {
  return <Suspense fallback={<p className="page-loading" role="status">Wczytuję…</p>}><ProtectedUsers /></Suspense>;
}

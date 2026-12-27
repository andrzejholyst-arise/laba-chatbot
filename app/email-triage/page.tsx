import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../lib/auth";
import EmailTriage from "./email-triage";

export const metadata: Metadata = { title: "Triage maili" };
async function ProtectedTriage() {
  await connection();
  await requirePageUser();
  return <EmailTriage />;
}
export default function EmailTriagePage() {
  return <Suspense fallback={<p className="page-loading" role="status">Wczytuję…</p>}><ProtectedTriage /></Suspense>;
}

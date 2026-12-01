import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../lib/auth";
import EmailTriage from "./email-triage";

export const metadata: Metadata = { title: "Triage maili — Studio Nova" };
async function ProtectedTriage() {
  await connection();
  await requirePageUser();
  return <EmailTriage />;
}
export default function EmailTriagePage() {
  return <Suspense fallback={<p role="status">Sprawdzam dostęp…</p>}><ProtectedTriage /></Suspense>;
}

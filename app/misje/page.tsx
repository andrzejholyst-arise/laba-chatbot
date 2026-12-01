import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../lib/auth";
import { publicMissions } from "../../lib/missions";
import Missions from "./missions";

export const metadata: Metadata = { title: "Misje — Studio Nova" };
async function ProtectedMissions() {
  await connection();
  await requirePageUser();
  return <Missions missions={publicMissions()} />;
}
export default function MissionsPage() {
  return <Suspense fallback={<p role="status">Sprawdzam dostęp…</p>}><ProtectedMissions /></Suspense>;
}

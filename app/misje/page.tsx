import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../lib/auth";
import { publicMissions } from "../../lib/missions";
import Missions from "./missions";

export const metadata: Metadata = { title: "Misje" };
async function ProtectedMissions() {
  await connection();
  await requirePageUser();
  return <Missions missions={publicMissions()} />;
}
export default function MissionsPage() {
  return <Suspense fallback={<p className="page-loading" role="status">Wczytuję…</p>}><ProtectedMissions /></Suspense>;
}

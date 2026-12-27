import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requirePageUser } from "../../lib/auth";
import WeekPlan from "./week-plan";

export const metadata: Metadata = { title: "Ułóż plan" };
async function ProtectedPlan() {
  await connection();
  await requirePageUser();
  return <WeekPlan />;
}
export default function PlanPage() {
  return <Suspense fallback={<p className="page-loading" role="status">Wczytuję…</p>}><ProtectedPlan /></Suspense>;
}

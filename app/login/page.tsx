import type { Metadata } from "next";
import { Suspense } from "react";
import LoginForm from "./login-form";

export const metadata: Metadata = { title: "Logowanie" };
export default function LoginPage() {
  return <Suspense fallback={<p className="page-loading" role="status">Wczytuję logowanie…</p>}><LoginForm /></Suspense>;
}

import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

// Sprawdzanie sekretu dla endpointów automatu (cron, webhook) zamiast zalogowanej osoby.
// Nagłówek musi mieć postać "Bearer <wartość zmiennej>". Brak zmiennej oznacza odmowę.
// Porównanie stałoczasowe; skróty SHA-256 mają równą długość.
export function hasAutomationSecret(request: Request, variable: "CRON_SECRET" | "WEBHOOK_SECRET") {
  const secret = process.env[variable]?.trim();
  const given = request.headers.get("authorization");
  if (!secret || given === null) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(`Bearer ${secret}`));
}

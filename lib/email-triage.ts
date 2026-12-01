import { z } from "zod";

export const MAX_EMAILS = 10;
export const MAX_EMAIL_CHARS = 6000;
export const MAX_TRIAGE_TEXT = 60_000;
export const SIGNATURE = "Zespół obsługi";
export const categories = ["oferta i ceny", "problem techniczny", "płatności", "reklamacja", "inne"] as const;
export const priorities = ["wysoki", "średni", "niski"] as const;

// Schemat wysyłany do modelu: bez dodatkowych pól. Dokładniejsze reguły sprawdza checkTriage.
export const triageSchema = z.strictObject({
  nadawca: z.string(),
  temat: z.string(),
  kategoria: z.enum(categories),
  priorytet: z.enum(priorities),
  uzasadnienie: z.string(),
  szkic: z.string(),
  // Identyfikatory fragmentów bazy wiedzy, z których korzysta szkic (pusta lista, gdy z żadnego).
  zrodla: z.array(z.string()),
});
export type Triage = z.infer<typeof triageSchema>;
// Wynik dla przeglądarki: identyfikatory zamieniamy na tytuły dokumentów ustalone na serwerze.
export type TriageResult = Omit<Triage, "zrodla"> & { zrodla: string[] };
export type TriageItem = { index: number } & ({ ok: true; result: TriageResult } | { ok: false; error: { code: string; message: string } });
export const MISSING_MARKER = /\[DO UZUPEŁNIENIA: [^\]]+\]/;

const priorityRank = { wysoki: 0, "średni": 1, niski: 2 } as const;
// Od najwyższego priorytetu; przy równym zostaje kolejność maili. Błędy na końcu.
export function sortItems(items: TriageItem[]) {
  const rank = (item: TriageItem) => item.ok ? priorityRank[item.result.priorytet] : 3;
  return [...items].sort((a, b) => rank(a) - rank(b) || a.index - b.index);
}
export function priorityCounts(items: TriageItem[]) {
  const counts = { wysoki: 0, "średni": 0, niski: 0, bledy: 0 };
  for (const item of items) { if (item.ok) counts[item.result.priorytet]++; else counts.bledy++; }
  return counts;
}

export const triageRequestSchema = z.strictObject({ text: z.string().max(MAX_TRIAGE_TEXT) });

// Mail kończy linia zawierająca wyłącznie trzy myślniki (dopuszczamy spacje na brzegach).
export function splitEmails(text: string) {
  return text.split(/\r?\n[ \t]*---[ \t]*(?=\r?\n|$)/).map(part => part.trim()).filter(Boolean);
}

function sentenceCount(text: string) {
  return (text.match(/[^.!?…]+[.!?…]+(?=\s|$)/g) ?? []).length;
}

// Zwraca opis błędu albo null, gdy wynik spełnia zasady z zamówienia.
export function checkTriage(value: Triage): string | null {
  const text = (field: string, max: number) => field.trim().length > 0 && field.length <= max;
  if (!text(value.nadawca, 200) || !text(value.temat, 300)) return "brak nadawcy lub tematu";
  if (!text(value.uzasadnienie, 400) || sentenceCount(value.uzasadnienie) !== 1) return "uzasadnienie nie jest jednym zdaniem";
  const draft = value.szkic.trim();
  if (draft.length > 1500 || !draft.endsWith(SIGNATURE)) return "szkic bez podpisu";
  const body = draft.replace(/\[DO UZUPEŁNIENIA: [^\]]+\]/g, "").slice(0, -SIGNATURE.length).replace(/[\s,]+$/, "").replace(/(?:Pozdrawiamy|Z poważaniem|Z wyrazami szacunku)$/i, "");
  const count = sentenceCount(body.replace(/(?:Pozdrawiamy|Z poważaniem)[.,!]?\s*$/i, ""));
  if (count < 3 || count > 5) return "szkic nie ma 3–5 zdań";
  // Cena w szkicu bez źródła w bazie wiedzy to wymyślona cena.
  if (/\d[\d\s.,]*\s*(?:zł|pln)(?!\p{L})/iu.test(draft) && !value.zrodla.length && !MISSING_MARKER.test(draft)) return "kwota w szkicu bez źródła";
  return null;
}

import { z } from "zod";

export const MAX_TASKS_TEXT = 6000;
export const MAX_SETTINGS_TEXT = 1500;
export const PLAN_DAYS = 7;
export const TASKS_PER_DAY = 3;

// Stałe terminy i godziny pracy: zapisywane dla zalogowanej osoby, żeby nie wpisywać ich co tydzień.
export const planSettingsSchema = z.strictObject({
  godzinyPracy: z.string().trim().max(MAX_SETTINGS_TEXT),
  staleTerminy: z.string().trim().max(MAX_SETTINGS_TEXT),
});
export type PlanSettings = z.infer<typeof planSettingsSchema>;
export const emptySettings: PlanSettings = { godzinyPracy: "", staleTerminy: "" };

export const planRequestSchema = z.strictObject({
  zadania: z.string().trim().min(1).max(MAX_TASKS_TEXT),
  wolnyCzas: z.string().trim().max(MAX_SETTINGS_TEXT),
  ustawienia: planSettingsSchema,
});

// Schemat wysyłany do modelu. Liczbę dni, daty i limit zadań sprawdza checkPlan.
export const planSchema = z.strictObject({
  dni: z.array(z.strictObject({
    data: z.string(),
    zadania: z.array(z.strictObject({ tytul: z.string(), kiedy: z.string(), dlaczego: z.string() })),
  })),
  pozaPlanem: z.array(z.string()),
  uwaga: z.string(),
});
export type WeekPlan = z.infer<typeof planSchema>;
export type PlanDay = { data: string; nazwa: string };

const weekday = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", weekday: "long", day: "numeric", month: "long" });
const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" });

// Siedem kolejnych dni od dziś według czasu polskiego.
export function planDays(now = new Date()): PlanDay[] {
  return Array.from({ length: PLAN_DAYS }, (_, i) => {
    const day = new Date(now.getTime() + i * 86_400_000);
    return { data: isoDay.format(day), nazwa: weekday.format(day) };
  });
}

// Zwraca opis problemu albo null, gdy plan spełnia zasady.
export function checkPlan(plan: WeekPlan, days: PlanDay[]): string | null {
  if (plan.dni.length !== days.length || plan.dni.some((d, i) => d.data !== days[i].data)) return "zła lista dni";
  if (plan.dni.some(d => d.zadania.length > TASKS_PER_DAY)) return "więcej niż 3 zadania w dniu";
  const texts = [plan.uwaga, ...plan.pozaPlanem, ...plan.dni.flatMap(d => d.zadania.flatMap(t => [t.tytul, t.kiedy, t.dlaczego]))];
  if (texts.some(text => text.includes("!"))) return "wykrzyknik";
  if (plan.dni.some(d => d.zadania.some(t => !t.tytul.trim()))) return "puste zadanie";
  return null;
}

const SETTINGS_PREFIX = "[plan-tygodnia]\n";
export function settingsToNote(settings: PlanSettings) {
  return SETTINGS_PREFIX + JSON.stringify(settings);
}
export function settingsFromNote(content: string | null | undefined): PlanSettings {
  if (!content?.startsWith(SETTINGS_PREFIX)) return emptySettings;
  try {
    const parsed = planSettingsSchema.safeParse(JSON.parse(content.slice(SETTINGS_PREFIX.length)));
    return parsed.success ? parsed.data : emptySettings;
  } catch { return emptySettings; }
}
export const SETTINGS_NOTE_PATTERN = "[plan-tygodnia]%";

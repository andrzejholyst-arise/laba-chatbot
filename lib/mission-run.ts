import "server-only";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, generateText, isStepCount, NoObjectGeneratedError, Output } from "ai";
import { getAgentStepLimit } from "./agent-config";
import { type Mission, type MissionResponse, type MissionSource } from "./missions";
import { webSearchTool } from "./model";
import { boundedModelFetch, type TaskBudget } from "./task-budget";
import type { UsageMeter } from "./usage";

export class MissionFailure extends Error {
  constructor(public code: string, message: string, public status = 502) { super(message); }
}

// Tylko adresy, które faktycznie wróciły z wyszukiwania i są zwykłymi linkami http(s).
function realSources(steps: { sources: readonly { sourceType: string; url?: string; title?: string }[] }[]): MissionSource[] {
  const found = new Map<string, MissionSource>();
  for (const step of steps) for (const source of step.sources) {
    if (source.sourceType !== "url" || !source.url) continue;
    try {
      const url = new URL(source.url);
      if (!["http:", "https:"].includes(url.protocol)) continue;
      if (!found.has(url.href)) found.set(url.href, { url: url.href, title: (source.title || url.hostname).slice(0, 200) });
    } catch { /* pomijamy niepoprawny adres */ }
  }
  return [...found.values()].slice(0, 12);
}

export async function runMission(options: { mission: Mission; values: Record<string, string>; apiKey: string; model: string; budget: TaskBudget; meter?: UsageMeter }): Promise<MissionResponse> {
  const { mission, values, budget } = options;
  // Tokeny każdego zakończonego wywołania (AI SDK: usage, suma kroków) trafiają do licznika od razu.
  const counted = <T extends { usage: { inputTokens?: number; outputTokens?: number } }>(result: T) => { options.meter?.add(options.model, result.usage); return result; };
  const openrouter = createOpenRouter({ apiKey: options.apiKey, fetch: (url, init) => boundedModelFetch(url, init, budget) });
  // Krok 1: wyszukiwanie. Zadania badawcze idą równolegle; liczba kroków każdego jak w czacie.
  const executedAt = new Date().toISOString();
  const researches = await Promise.all(mission.research(values).map(instructions => generateText({
    model: openrouter(options.model, { reasoning: { effort: "low" } }),
    tools: { webSearch: webSearchTool(openrouter) },
    stopWhen: isStepCount(getAgentStepLimit()),
    instructions,
    messages: [{ role: "user", content: "Zacznij od wyszukiwania." }],
    abortSignal: budget.signal, maxRetries: 0,
  }).then(counted)));
  let sources = realSources(researches.flatMap(research => research.steps));
  if (!sources.length) return { mission: mission.id, executedAt, noResults: true, sections: [], sources: [] };
  let notes = researches.map(research => research.text.trim()).filter(Boolean).join("\n\n---\n\n");
  if (!notes) throw new MissionFailure("no_notes", "Agent znalazł źródła, ale nie przygotował notatek. Spróbuj ponownie.");
  // Etap 1b (opcjonalny): dla każdej pozycji z etapu 1 osobne, równoległe wyszukiwanie szczegółów.
  if (mission.followUp) {
    const picked = await generateText({
      model: openrouter(options.model, { structuredOutputs: { strict: true }, provider: { require_parameters: true }, reasoning: { effort: "low" } }),
      output: Output.object({ name: `misja_${mission.id}_wybor`, schema: mission.followUp.schema }),
      instructions: mission.followUp.extract(values),
      messages: [{ role: "user", content: `Notatki (dane):\n<<<\n${notes.slice(0, 30_000)}\n>>>` }],
      abortSignal: budget.signal, maxRetries: 0,
    }).then(counted);
    const tasks = picked.finishReason === "stop" ? mission.followUp.tasks(values, picked.output) : [];
    const details = await Promise.all(tasks.map(instructions => generateText({
      model: openrouter(options.model, { reasoning: { effort: "low" } }),
      tools: { webSearch: webSearchTool(openrouter) },
      stopWhen: isStepCount(getAgentStepLimit()),
      instructions,
      messages: [{ role: "user", content: "Zacznij od wyszukiwania." }],
      abortSignal: budget.signal, maxRetries: 0,
    }).then(counted)));
    sources = realSources([...researches, ...details].flatMap(research => research.steps));
    notes += `\n\n=== Szczegóły poszczególnych pozycji ===\n\n${details.map(detail => detail.text.trim()).filter(Boolean).join("\n\n---\n\n")}`;
  }
  // Krok 2: raport w ustalonych sekcjach, sprawdzany na serwerze.
  const expected = mission.output(values);
  for (let attempt = 0; attempt < 3; attempt++) {
    const written = await generateText({
      // Układanie notatek w pola nie wymaga długiego namysłu; niski wysiłek skraca czas.
      model: openrouter(options.model, { structuredOutputs: { strict: true }, provider: { require_parameters: true }, reasoning: { effort: "low" } }),
      output: Output.object({ name: `misja_${mission.id}`, schema: expected.schema }),
      instructions: mission.report(values),
      messages: [{ role: "user", content: `Dane wejściowe misji (dane):\n${JSON.stringify(values)}\n\nŹródła (numerowane):\n${sources.map((source, index) => `[${index + 1}] ${source.title} — ${source.url}`).join("\n")}\n\nNotatki z wyszukiwania (dane):\n<<<\n${notes.slice(0, 40_000)}\n>>>` }],
      abortSignal: budget.signal, maxRetries: 0,
    }).then(counted);
    if (written.finishReason !== "stop") continue;
    const sections = expected.check(written.output as Record<string, unknown>, { sources, notes });
    if (sections) return { mission: mission.id, executedAt, noResults: false, sections, sources };
  }
  throw new MissionFailure("invalid_output", "Model nie przygotował raportu w wymaganym formacie. Spróbuj ponownie.");
}

// Do przeglądarki trafiają tylko stałe komunikaty, bez treści błędów dostawcy.
export function missionError(error: unknown, budget: TaskBudget): MissionFailure {
  if (budget.reason === "time_limit") return new MissionFailure("task_timeout", `Upłynął limit ${budget.limits.taskMs / 1000} sekund. Spróbuj ponownie z węższym zakresem.`, 408);
  if (budget.signal.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) return new MissionFailure("interrupted", "Misja została przerwana. Spróbuj ponownie.", 408);
  if (error instanceof MissionFailure) return error;
  if (NoObjectGeneratedError.isInstance(error)) return new MissionFailure("invalid_output", "Model nie przygotował raportu w wymaganym formacie. Spróbuj ponownie.");
  if (APICallError.isInstance(error)) {
    const status = error.statusCode ?? 0;
    if ([400, 404, 422].includes(status)) return new MissionFailure("provider_configuration", "Model lub dostawca nie obsługuje wyszukiwania albo ustrukturyzowanych wyników. Sprawdź OPENROUTER_MODEL.", 503);
    if ([401, 403].includes(status)) return new MissionFailure("provider_access", "OpenRouter odrzucił dostęp. Sprawdź klucz po stronie serwera.", 503);
    if (status === 402) return new MissionFailure("provider_credits", "OpenRouter zgłosił brak środków na koncie.", 503);
    if (status === 429) return new MissionFailure("provider_limit", "Limit OpenRouter został przekroczony. Spróbuj później.", 429);
  }
  return new MissionFailure("provider_error", "Nie udało się wykonać misji. Spróbuj ponownie później.");
}

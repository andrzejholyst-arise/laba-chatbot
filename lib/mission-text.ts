import type { MissionResponse } from "./missions";

// Wynik misji jako zwykły tekst do wklejenia (np. do maila lub notatki). Nic nie jest wysyłane.
export function missionAsText(result: MissionResponse, missionName: string, executedAt: string) {
  const lines: string[] = [`${missionName}`, ""];
  for (const section of result.sections) {
    lines.push(section.title.toUpperCase());
    if (section.text) lines.push(section.text);
    if (section.facts) section.facts.forEach(fact => lines.push(`- ${fact.text} [${fact.source}]`));
    if (section.items) lines.push(...(section.items.length ? section.items.map(item => `- ${item}`) : ["(brak)"]));
    if (section.table) {
      for (const row of section.table.rows) {
        lines.push(`${section.table.corner ?? "Kryterium"} ${row.label}:`);
        row.cells.forEach((cell, index) => lines.push(`  ${section.table!.columns[index]}: ${typeof cell === "string" ? cell : `${cell.text} (${cell.href})`}`));
      }
    }
    lines.push("");
  }
  lines.push("ŹRÓDŁA", ...result.sources.map((source, index) => `[${index + 1}] ${source.title} — ${source.url}`), "", `Wykonano: ${executedAt}`);
  return lines.join("\n");
}

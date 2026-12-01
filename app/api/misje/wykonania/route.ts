import { verifiedUser } from "../../../../lib/auth";
import { findMission } from "../../../../lib/missions";
import { listMissionRuns } from "../../../../lib/mission-runs";
import { userDb } from "../../../../lib/user-db";

// Pięć ostatnich wykonań misji zalogowanej osoby (RLS pilnuje, że to jej wiersze).
export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!(await verifiedUser(request))) return Response.json({ error: { code: "unauthorized", message: "Sesja wygasła. Zaloguj się ponownie." } }, { status: 401, headers });
  const mission = findMission(new URL(request.url).searchParams.get("mission") ?? "");
  if (!mission?.saveRuns) return Response.json({ error: { code: "unknown_mission", message: "Ta misja nie zapisuje wykonań." } }, { status: 404, headers });
  try {
    return Response.json({ runs: await listMissionRuns(await userDb(request), mission.id) }, { headers });
  } catch (error) {
    console.error(`[misje] odczyt wykonań nieudany ${String((error as Error)?.message).slice(0, 200)}`);
    return Response.json({ error: { code: "history_unavailable", message: "Nie udało się wczytać historii wykonań. Sprawdź tabelę mission_runs i uprawnienia (RLS)." } }, { status: 503, headers });
  }
}

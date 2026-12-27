import { verifiedUser } from "../../../../lib/auth";
import { sameOrigin } from "../../../../lib/request-origin";
import { adminGate } from "../../../../lib/admin";
import { BanError, banRequestSchema, setUserBan } from "../../../../lib/admin-users";

const headers = { "Cache-Control": "no-store" };
const fail = (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status, headers });

// Blokada / odblokowanie konta. Kolejność: sesja → ADMIN_EMAILS (na serwerze, przed czymkolwiek
// innym) → źródło żądania → walidacja → sprawdzenie konta docelowego w Supabase Auth.
export async function POST(request: Request) {
  const gate = await adminGate(await verifiedUser(request), "/api/admin/users");
  if (gate.status === "login") return fail("unauthorized", "Sesja wygasła. Zaloguj się ponownie.", 401);
  if (gate.status === "denied") return fail("forbidden", "Brak dostępu.", 403);
  if (!sameOrigin(request)) return fail("forbidden", "Niedozwolone źródło żądania.", 403);
  let input;
  try {
    const parsed = banRequestSchema.safeParse(await request.json());
    if (!parsed.success) return fail("invalid_request", "Nieprawidłowe dane: potrzebny identyfikator konta i akcja block albo unblock.", 400);
    input = parsed.data;
  } catch { return fail("invalid_request", "Nieprawidłowy format żądania.", 400); }
  try {
    const result = await setUserBan(gate.admin, input.userId, input.action);
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof BanError) return fail(error.code, error.message, error.status);
    return fail("server_error", "Nie udało się zmienić stanu konta.", 500);
  }
}

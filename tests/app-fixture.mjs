import { mkdtemp, readFile, writeFile, rm, mkdir, readdir } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

// Kompilujemy kod aplikacji, bez Next.js i bez ładowania .env.
export async function loadApp(t, { persistence = false, profile = false, knowledge = false, auth = false, usage = false } = {}) {
  await mkdir(".next", { recursive: true });
  const temp = await mkdtemp(resolve(".next/app-tests-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const files = (await readdir("lib")).filter((name) => name.endsWith(".ts")).map((name) => `lib/${name}`);
  files.push("proxy.ts", "app/auth/callback/route.ts", "app/api/dashboard/route.ts", "app/api/agent/route.ts", "app/api/logout/route.ts", "app/api/conversations/route.ts", "app/api/profile/route.ts", "app/api/knowledge/route.ts", "app/api/cron/morning/route.ts", "app/api/webhook/route.ts", "app/api/plan/route.ts", "app/api/admin/users/route.ts");
  for (const path of files) {
    // server-only jest sprawdzane przez Next.js podczas buildu; testy działają w Node.
    const source = (await readFile(path, "utf8")).replace(/(from ["']next\/(?:headers|navigation|server))(["'])/g, "$1.js$2").replace(/^import "server-only";\s*/m, "").replace(/(from\s+["'])(\.[^"']+)(["'])/g, "$1$2.mjs$3");
    const target = join(temp, path.replace(/\.ts$/, ".mjs"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText);
  }
  if (!auth) {
    // Starsze zestawy izolują logowanie od testów modelu i bazy. Osobny zestaw
    // supabase-auth.test.mjs sprawdza rzeczywistego klienta SSR i odpowiedzi Auth.
    await writeFile(join(temp, "lib/auth.mjs"), `
      import { randomUUID } from "node:crypto";
      const sessions = new Map();
      export function createTestSession(now = Date.now()) { const token = randomUUID(); sessions.set(token, now + 14_400_000); return token; }
      export async function verifiedUser(request) {
        const token = request.headers.get("cookie")?.match(/(?:^|;\\s*)chat-session=([^;]+)/)?.[1];
        return (sessions.get(token) ?? 0) > Date.now() ? { id: "user-" + token, email: "test@example.test", email_confirmed_at: "2026-01-01T00:00:00Z" } : null;
      }
    `);
  }
  // Zapisy rozmów i profilu idą klientem zalogowanej osoby (user-db). W testach to
  // prawdziwy SDK z kluczem „publishable”; nagłówek x-test-user zastępuje auth.uid() dla atrapy RLS.
  await writeFile(join(temp, "lib/user-db.mjs"), `
    import { createClient } from "@supabase/supabase-js";
    export function userDb(request) {
      const token = request.headers.get("cookie")?.match(/(?:^|;\\s*)chat-session=([^;]+)/)?.[1] ?? "";
      return createClient(process.env.SUPABASE_URL, "offline-supabase-secret", {
        db: { retry: false }, auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { "x-test-user": "user-" + token }, fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
      });
    }
  `);
  if (!knowledge) {
    // Pozostałe zestawy izolują dawne narzędzia, historię i UI od wyszukiwania.
    // Testy RAG używają knowledge:true i rzeczywistej klasyfikacji pytań.
    await writeFile(join(temp, "lib/knowledge-intent.mjs"), "export function isCompanyQuestion() { return false; }");
  }
  if (!profile) {
    await writeFile(join(temp, "lib/user-profile.mjs"), `
      export class ProfileError extends Error {}
      export async function loadUserProfile() { return { name: null, preferences: {} }; }
      export async function saveUserProfile() { return { name: null, preferences: {} }; }
    `);
  }
  if (!persistence) {
    // Starsze testy narzędzi izolują model od magazynu. Zapis ma osobne testy
    // z prawdziwym klientem Supabase i atrapą jego HTTP (persistence: true).
    await writeFile(join(temp, "lib/conversation-store.mjs"), `
      export class ConversationError extends Error {}
      export async function prepareConversation(request, messages) {
        return { conversationId: "offline", assistantId: "offline-assistant", user: messages.at(-1), messages, isFirstResponse: process.env.TEST_FIRST_TURN === "1" && messages.length === 1 };
      }
      export async function saveConversationTurn() {}
      export async function saveConversationTitle() {}
      export function messageText() { return "Tekst testowy"; }
      export async function deleteConversation() {}
      export async function loadLatestConversation() { return { conversationId: null, messages: [] }; }
      export async function loadConversation() { return { conversationId: null, messages: [] }; }
      export async function listConversations() { return { conversations: [], nextOffset: null }; }
    `);
  }
  if (!usage) {
    // Starsze zestawy izolują model od rejestru użycia i limitów (tabele z kluczem secret).
    // Limity i zapis do api_usage/security_events sprawdza usage.test.mjs (usage: true).
    await writeFile(join(temp, "lib/usage.mjs"), `
      export class UsageMeter { inputTokens = 0; outputTokens = 0; models = new Set(); add() {} addEmbedding() {} }
      export class UsageError extends Error { constructor(message, status, code) { super(message); this.status = status; this.code = code; } }
      export async function guardUsage() {}
      export async function openUsage() { return { meter: new UsageMeter(), finish: async () => {} }; }
      export async function startUsage() { return { meter: new UsageMeter(), finish: async () => {} }; }
      export function usageErrorResponse(error) { return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status }); }
      export async function recordSecurityEvent() {}
      export function isAdmin() { return false; }
      export function dailyTokenLimit() { return 10000; }
    `);
  }
  return (path) => import(pathToFileURL(join(temp, path.replace(/\.ts$/, ".mjs"))).href);
}

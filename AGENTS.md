<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Wyjątki od zasad dostępu (świadome)

- Tabela `briefings` korzysta z klucza secret (`lib/supabase.ts`, `lib/briefing-store.ts`), bo briefing jest wspólny i zapisuje go automat bez zalogowanej osoby. Strona `/briefings` czyta tę tabelę tym połączeniem dopiero po sprawdzeniu, że ktoś jest zalogowany. Rozmów, wiadomości, profili i bazy wiedzy tym połączeniem nie czytamy; one idą przez klienta zalogowanej osoby (`lib/user-db.ts`) i RLS.
- Endpointy dla automatu (`/api/cron/*`, webhooki) sprawdzają sekret z nagłówka `Authorization` zamiast zalogowanej osoby. Odmowa to 401 i dzieje się przed wywołaniem modelu. `proxy.ts` przepuszcza tylko `/api/cron/` i `/api/webhook`; sekretu nie umieszczamy w adresie URL.

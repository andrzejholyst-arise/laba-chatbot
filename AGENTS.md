<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Wyjątki od zasad dostępu (świadome)

- Tabela `briefings` korzysta z klucza secret (`lib/supabase.ts`, `lib/briefing-store.ts`), bo briefing jest wspólny i zapisuje go automat bez zalogowanej osoby. Strona `/briefings` czyta tę tabelę tym połączeniem dopiero po sprawdzeniu, że ktoś jest zalogowany. Rozmów, wiadomości, profili i bazy wiedzy tym połączeniem nie czytamy; one idą przez klienta zalogowanej osoby (`lib/user-db.ts`) i RLS.
- Endpointy dla automatu (`/api/cron/*`, webhooki) sprawdzają sekret z nagłówka `Authorization` zamiast zalogowanej osoby. Odmowa to 401 i dzieje się przed wywołaniem modelu. `proxy.ts` przepuszcza tylko `/api/cron/` i `/api/webhook`; sekretu nie umieszczamy w adresie URL.

## Rejestr użycia, limity i panel bezpieczeństwa

- Tabele `api_usage` i `security_events` mają RLS bez polityk. Zapis i odczyt idzie wyłącznie przez `lib/supabase.ts` (klucz secret), po sprawdzeniu zalogowanej osoby (`lib/usage.ts`) albo administratora (`/admin/security`). Klient zalogowanej osoby (`userDb`) nie ma do nich dostępu.
- Każde wywołanie modelu przez użytkownika (rozmowa, analiza, triage, misje, dashboard, import do bazy wiedzy) zaczyna się od `startUsage` (albo `guardUsage` + `openUsage` w rozmowie). Ta jedna funkcja sprawdza limit godzinowy (50 wywołań) i dzienny (`DAILY_TOKEN_LIMIT`, domyślnie 10000 tokenów, od północy Europe/Warsaw) i zakłada wiersz `api_usage`. Po zakończeniu `finish()` uzupełnia model i tokeny z `usage` z AI SDK (w rozmowie suma `step.usage` ze wszystkich kroków oraz tytuł, embeddingi i obrazy). Tokenów nie szacujemy. Nowe miejsce z modelem musi przejść przez te funkcje.
- Gdy limitu nie da się sprawdzić, odmawiamy (503); nie przepuszczamy wywołania bez kontroli.
- `security_events` zapisuje: `limit godzinowy`, `limit dzienny` (najwyżej raz na 10 minut na osobę i rodzaj), `brak dostępu` (wejście na `/admin/security` bez uprawnień). Rodzaje `odrzucone wejście`, `odrzucony dokument`, `zatrzymana odpowiedź` są zarezerwowane dla przyszłych warstw filtrów. Nigdy nie zapisujemy treści rozmów ani odrzuconych wiadomości — tylko rodzaj i krótki powód.
- `/admin/security` widzi tylko zalogowana osoba z potwierdzonym e-mailem z `ADMIN_EMAILS` (`isAdmin` w `lib/usage.ts`). Sprawdzenie jest na serwerze przed odczytem danych; pozostali widzą „Brak dostępu”. Link w menu czatu pokazujemy tylko administratorowi, ale to nie jest zabezpieczenie — decyduje sprawdzenie na serwerze.
- Automaty (cron, webhook) nie mają zalogowanej osoby, więc nie trafiają do `api_usage` ani pod limity.

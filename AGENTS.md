<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Wyjątki od zasad dostępu (świadome)

- Tabela `briefings` korzysta z klucza secret (`lib/supabase.ts`, `lib/briefing-store.ts`), bo briefing jest wspólny i zapisuje go automat bez zalogowanej osoby. Strona `/briefings` czyta tę tabelę tym połączeniem dopiero po sprawdzeniu, że ktoś jest zalogowany. Rozmów, wiadomości, profili i bazy wiedzy tym połączeniem nie czytamy; one idą przez klienta zalogowanej osoby (`lib/user-db.ts`) i RLS.
- Endpointy dla automatu (`/api/cron/*`, webhooki) sprawdzają sekret z nagłówka `Authorization` zamiast zalogowanej osoby. Odmowa to 401 i dzieje się przed wywołaniem modelu. `proxy.ts` przepuszcza tylko `/api/cron/` i `/api/webhook`; sekretu nie umieszczamy w adresie URL.

- Strona powitalna: niezalogowana osoba pod `/` dostaje treść `/witaj` (rewrite w `proxy.ts`, adres zostaje `/`). To statyczna strona bez modelu i bez bazy. Sam adres `/witaj` i wszystkie inne strony oraz endpointy nadal wymagają logowania; zalogowana osoba pod `/` widzi czat (`requirePageUser`).

- `/manifest.webmanifest` jest publiczny (lista `publicRoute` w `proxy.ts`): stały opis aplikacji dla przeglądarki, bez danych. Ikony (`/icon.svg`, `/favicon.ico`, `/apple-icon.png`, `/icon-*.png`) i `/opengraph-image.png` to statyczne pliki pomijane przez matcher `proxy.ts`. Tryb offline nie istnieje.
- Adres aplikacji: przekierowania logowania (`/auth/callback`, `/auth/google`, link z e-maila) i `sameOrigin` biorą adres z nagłówka Host bieżącego żądania (`lib/request-origin.ts`), więc działają na każdej domenie dopisanej w Supabase → Redirect URLs. Stały adres (`lib/site-url.ts`) służy tylko do podglądu linku i rolki.
- Rolka `/rolka` jest publiczna (lista `publicRoute` w `proxy.ts`): statyczna animacja 15 s, bez danych, bez modelu i bez linku w menu. Adres na końcu z `lib/site-url.ts` (`NEXT_PUBLIC_SITE_URL`, domyślnie https://agent.holyst.pl).

## Rejestr użycia, limity i panel bezpieczeństwa

- Tabele `api_usage` i `security_events` mają RLS bez polityk. Zapis i odczyt idzie wyłącznie przez `lib/supabase.ts` (klucz secret), po sprawdzeniu zalogowanej osoby (`lib/usage.ts`) albo administratora (`/admin/security`). Klient zalogowanej osoby (`userDb`) nie ma do nich dostępu.
- Każde wywołanie modelu przez użytkownika (rozmowa, analiza, triage, misje, dashboard, plan tygodnia, import do bazy wiedzy) zaczyna się od `startUsage` (albo `guardUsage` + `openUsage` w rozmowie). Ta jedna funkcja sprawdza limit godzinowy (50 wywołań) i dzienny (`DAILY_TOKEN_LIMIT`, domyślnie 10000 tokenów, od północy Europe/Warsaw) i zakłada wiersz `api_usage`. Po zakończeniu `finish()` uzupełnia model i tokeny z `usage` z AI SDK (w rozmowie suma `step.usage` ze wszystkich kroków oraz tytuł, embeddingi i obrazy). Tokenów nie szacujemy. Nowe miejsce z modelem musi przejść przez te funkcje.
- Gdy limitu nie da się sprawdzić, odmawiamy (503); nie przepuszczamy wywołania bez kontroli.
- `security_events` zapisuje: `limit godzinowy`, `limit dzienny` (najwyżej raz na 10 minut na osobę i rodzaj), `brak dostępu` (wejście na `/admin/security` bez uprawnień). Rodzaje `odrzucone wejście`, `odrzucony dokument`, `zatrzymana odpowiedź` są zarezerwowane dla przyszłych warstw filtrów. Nigdy nie zapisujemy treści rozmów ani odrzuconych wiadomości — tylko rodzaj i krótki powód.
- Panel `/admin/*` (`/admin/dashboard`, `/admin/users`, `/admin/security`) i jego akcje (`/api/admin/*`) widzi tylko zalogowana osoba z potwierdzonym e-mailem z `ADMIN_EMAILS` (`isAdmin` w `lib/usage.ts`, bramka `adminGate` w `lib/admin.ts`). Sprawdzenie jest na serwerze na każdej stronie i w każdej akcji, przed odczytem danych; pozostali widzą „Brak dostępu” (i zapisujemy `brak dostępu`). Link „Panel” w menu czatu pokazujemy tylko administratorowi, ale to nie jest zabezpieczenie.
- Panel czyta kluczem secret: `api_usage`, `security_events`, z `conversations` wyłącznie `user_id` i `created_at` (liczniki, bez tytułów i treści) oraz listę kont z Supabase Auth Admin API. Podglądu cudzych rozmów i usuwania kont nie ma.
- Blokada konta to ban w Supabase Auth (`ban_duration`), wykonywany tylko na serwerze (`lib/admin-users.ts`). Działa od razu: `proxy.ts`, `lib/auth.ts` i `guardUsage` traktują konto z `banned_until` w przyszłości jak brak dostępu. Nie można zablokować siebie ani adresu z `ADMIN_EMAILS`. Każda zmiana trafia do `security_events` (`blokada konta` / `odblokowanie konta`, kto w polu reason).
- Koszt w panelu to szacunek: tokeny × ceny z `lib/model-prices.ts`. Model bez ceny daje „brak danych”, nie zero.
- Automaty (cron, webhook) nie mają zalogowanej osoby, więc nie trafiają do `api_usage` ani pod limity.

## Plan Tygodnia (`/plan`)

- Osobna strona obok Studio Nova: lista zadań → plan na 7 dni od dziś (czas polski), najwyżej 3 zadania dziennie. Logika w `lib/week-plan.ts` i `lib/week-plan-run.ts`, endpoint `app/api/plan/route.ts` (sesja, `sameOrigin`, `startUsage`).
- Godziny pracy i stałe terminy zapisujemy w tabeli `notes` jako jedna notatka z prefiksem `[plan-tygodnia]`, przez `userDb` (RLS: tylko własne wiersze). Klucza secret tu nie używamy.
- Plan z wykrzyknikiem, z inną liczbą dni albo z więcej niż 3 zadaniami w dniu jest odrzucany (jedna ponowna próba).

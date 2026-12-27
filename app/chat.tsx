"use client";

import Link from "next/link";
import ThemeToggle from "./theme-toggle";
import { useChat } from "@ai-sdk/react";
import { useEffect, useRef, useState } from "react";
import styles from "./chat.module.css";
import MessageAnalysis from "./analysis";
import PromptDemo from "./prompt-demo";
import type { DemoCase } from "../lib/demo-evaluation";
import type { ChatMessage } from "../lib/chat-message";
import MessageSources from "./message-sources";
import KnowledgeSources from "./knowledge-sources";
import { visibleKnowledgeText } from "../lib/knowledge-sources";
import SpeechResponse from "./speech-response";
import GeneratedImage from "./generated-image";
import { AgentLimit, AgentSteps, AgentStats } from "./agent-progress";
import { onboardingMessage, onboardingQuestions } from "../lib/profile-rules";
import { markInterrupted } from "../lib/interrupted-message";
import { chatTransport } from "../lib/chat-transport";
import { safeImageDataUrl, validatePhotoFile } from "../lib/image-files";

const imageSuggestions = [
  { label: "Konsultacja online", prompt: "Przyjazna ilustracja konsultacji online: osoba przy laptopie, spokojna atmosfera, miękkie światło, nowoczesny styl, bez napisów." },
  { label: "Grafika Studio Nova", prompt: "Minimalistyczna grafika promująca konsultacje online Studio Nova: laptop, delikatne abstrakcyjne kształty, jasne kolory, miejsce na własny tekst, bez cen i dat." },
  { label: "Miejsce do rozmowy", prompt: "Przytulne domowe miejsce do konsultacji online: biurko z laptopem, roślina i notes, naturalne światło, spokojny fotograficzny styl, bez ludzi i napisów." },
];

function setConversationAddress(id?: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete("conversation");
  url.searchParams.delete("new");
  url.searchParams.set(id ? "conversation" : "new", id ?? "1");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

// Avatar z konta albo, gdy go brak lub się nie wczytał, kółko z pierwszą literą imienia.
function AccountAvatar({ url, label }: { url: string | null; label: string }) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    // Zwykły znacznik img: adres pochodzi z konta Google, więc nie przechodzi przez optymalizator obrazów.
    // eslint-disable-next-line @next/next/no-img-element
    return <img className={styles.avatar} src={url} alt="" width={28} height={28} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  }
  return <span className={styles.avatarFallback} aria-hidden="true">{[...label.trim()][0]?.toLocaleUpperCase("pl") ?? "?"}</span>;
}

// Przykładowe pytanie z PRODUKT.md: jeden gotowy przykład do kliknięcia w pustej rozmowie.
const PLAN_EXAMPLE = "Mam 12 zadań i 3 wolne wieczory. Ułóż mi plan na ten tydzień.";

export default function Chat({ demoCases, initialConversationId, startNew = false, userEmail, displayName = null, avatarUrl = null, isAdmin = false }: {
  userEmail: string; isAdmin?: boolean; displayName?: string | null; avatarUrl?: string | null; demoCases: DemoCase[]; initialConversationId?: string; startNew?: boolean;
}) {
  const { messages, setMessages, sendMessage, status, error, clearError, stop } = useChat<ChatMessage>({
    transport: chatTransport,
    onFinish: ({ message }) => {
      if (message.metadata?.persisted && message.metadata.conversationId) setConversationAddress(message.metadata.conversationId);
    },
  });
  const conversationId = useRef<string | null>(null);
  const [historyReady, setHistoryReady] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [greetingName, setGreetingName] = useState<string | null>(null);
  const [greetingReady, setGreetingReady] = useState(false);
  const [firstVisit, setFirstVisit] = useState(false);
  const [greetingError, setGreetingError] = useState("");
  const greetingRequest = useRef(0);
  const [input, setInput] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [mode, setMode] = useState<"chat" | "analysis" | "demo">("chat");
  const conversation = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const messageInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<FileList>();
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState("");
  const [photoValidating, setPhotoValidating] = useState(false);
  const photoValidation = useRef(false);
  const imageGeneration = useRef(false);
  const messageSending = useRef(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const stopping = useRef(false);
  const taskStarted = useRef<number | null>(null);
  const [stopPending, setStopPending] = useState(false);
  const agentWorking = status === "submitted" || status === "streaming";
  const taskBusy = agentWorking || imageBusy || voiceBusy || photoValidating || stopPending;
  const busy = !historyReady || taskBusy;

  async function loadGreeting(signal?: AbortSignal) {
    const version = ++greetingRequest.current;
    setGreetingReady(false); setGreetingError(""); setGreetingName(null); setFirstVisit(false);
    try {
      const response = await fetch("/api/profile", { cache: "no-store", signal });
      if (response.status === 401) { window.location.replace("/login"); return; }
      const body = await response.json();
      if (!response.ok) throw new Error("Nie udało się wczytać powitania z profilu.");
      if (!signal?.aborted && version === greetingRequest.current) {
        setGreetingName(body.name);
        // Pusty profil (bez imienia i preferencji) oznacza pierwsze wejście tej osoby.
        setFirstVisit(!body.name && Object.keys(body.preferences ?? {}).length === 0);
        setGreetingReady(true);
      }
    } catch {
      if (!signal?.aborted && version === greetingRequest.current) setGreetingError("Nie udało się wczytać powitania z profilu.");
    }
  }

  async function loadHistory(signal?: AbortSignal) {
    setHistoryReady(false);
    setHistoryError("");
    try {
      const endpoint = initialConversationId ? `/api/conversations?id=${encodeURIComponent(initialConversationId)}` : "/api/conversations";
      const response = await fetch(endpoint, { cache: "no-store", signal });
      if (response.status === 401) { window.location.replace("/login"); return; }
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || "Nie udało się wczytać rozmowy.");
      if (signal?.aborted) return;
      conversationId.current = body.conversationId ?? crypto.randomUUID();
      setMessages(body.messages);
      setConversationAddress(body.conversationId ?? undefined);
      setHistoryReady(true);
    } catch (error) {
      if (!signal?.aborted) setHistoryError(error instanceof Error ? error.message : "Nie udało się wczytać rozmowy.");
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadGreeting(controller.signal);
    if (startNew) {
      conversationId.current = crypto.randomUUID();
      setMessages([]);
      setHistoryReady(true);
    } else void loadHistory(controller.signal);
    return () => controller.abort();
    // Historia ładowana raz po wejściu, kolejne wiadomości obsługuje useChat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function newConversation() {
    if (busy || leaving || messageSending.current || imageGeneration.current) return;
    conversationId.current = crypto.randomUUID();
    setConversationAddress();
    setMessages([]);
    void loadGreeting();
    setInput(""); setPhoto(undefined); setImageError(""); clearError();
    if (fileInput.current) fileInput.current.value = "";
  }

  async function stopTask() {
    if (!agentWorking || stopping.current) return;
    stopping.current = true;
    setStopPending(true);
    const durationMs = Math.max(0, performance.now() - (taskStarted.current ?? performance.now()));
    try {
      // SDK czeka też na zakończenie kolejki aktualizacji wiadomości.
      await stop();
      clearError();
      setMessages(current => markInterrupted(current, crypto.randomUUID(), durationMs));
    } finally {
      stopping.current = false;
      setStopPending(false);
    }
  }

  useEffect(() => () => { void stop(); }, [stop]);

  async function sendText(responseFormat: "text" | "audio" = "text", preset?: string) {
    const text = (preset ?? input).trim();
    if (!text || busy || leaving || stopping.current || messageSending.current || imageGeneration.current || photoValidation.current) return;
    taskStarted.current = performance.now();
    messageSending.current = true;
    setVoiceBusy(responseFormat === "audio");
    clearError(); setInput(""); setImageError("");
    const files = photo;
    setPhoto(undefined);
    if (fileInput.current) fileInput.current.value = "";
    try { await sendMessage({ text, files }, { body: { responseFormat, conversationId: conversationId.current } }); }
    catch { if (!stopping.current) setImageError("Nie udało się wysłać wiadomości. Spróbuj ponownie."); }
    finally { messageSending.current = false; setVoiceBusy(false); }
  }

  async function generatePicture() {
    const prompt = input.trim();
    // Ref blokuje kolejne kliknięcie również przed następnym renderem Reacta.
    if (!prompt || busy || leaving || stopping.current || messageSending.current || imageGeneration.current || photoValidation.current) return;
    setImageError("");
    if (prompt.length > 500) { setImageError("Opis obrazu może mieć maksymalnie 500 znaków."); return; }
    if (photo?.length) { setImageError("Usuń załączone zdjęcie, aby wygenerować nowy obraz z opisu."); return; }
    taskStarted.current = performance.now();
    imageGeneration.current = true;
    setImageBusy(true);
    clearError();
    setInput("");
    try {
      await sendMessage({ text: `Wygeneruj obraz: ${prompt}` }, { body: { conversationId: conversationId.current } });
    } catch {
      if (!stopping.current) setImageError("Nie udało się uruchomić generowania obrazu. Spróbuj ponownie.");
    } finally {
      imageGeneration.current = false; setImageBusy(false);
    }
  }

  const generatingVoice = voiceBusy || ((status === "submitted" || status === "streaming") &&
    !!messages.at(-1)?.parts.some((part) => part.type === "tool-odpowiedzPoPolsku" &&
      (part.state === "input-streaming" || part.state === "input-available")));

  const generatingImage = imageBusy || ((status === "submitted" || status === "streaming") &&
    !!messages.at(-1)?.parts.some((part) => part.type === "tool-generujObraz" &&
      (part.state === "input-streaming" || part.state === "input-available")));

  useEffect(() => {
    conversation.current?.scrollTo({ top: conversation.current.scrollHeight });
  }, [messages]);

  return (
    <main className={styles.chat}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true" />
          <div><p className={styles.eyebrow}>TWÓJ ASYSTENT</p><h1>Plan Tygodnia</h1>
            {!signedOut && <p className={`${styles.subtitle} ${styles.account}`}>
              <AccountAvatar url={avatarUrl} label={displayName ?? userEmail} />
              <span title={userEmail}>{displayName ?? userEmail}</span>
            </p>}
            <p className={styles.subtitle}>Trzy najważniejsze sprawy na każdy dzień tygodnia.</p></div>
        </div>
      <div className={styles.controls}>
        <ThemeToggle />
        <button type="button" disabled={busy || leaving} onClick={newConversation}>Nowa rozmowa</button>
        <Link className={styles.navLink} href="/history" prefetch={false}>Historia</Link>
        <Link className={styles.navLink} href="/profile" prefetch={false}>Profil</Link>
        <Link className={styles.navLink} href="/upload" prefetch={false}>Baza wiedzy</Link>
        <Link className={styles.navLink} href="/email-triage" prefetch={false}>Triage</Link>
        <Link className={styles.navLink} href="/misje" prefetch={false}>Misje</Link>
        <Link className={styles.navLink} href="/plan" prefetch={false}>Plan tygodnia</Link>
        <Link className={styles.navLink} href="/briefings" prefetch={false}>Briefingi</Link>
        <Link className={styles.navLink} href="/dashboard" prefetch={false}>Podróże ↗</Link>
        {isAdmin && <Link className={styles.navLink} href="/admin/dashboard" prefetch={false}>Panel</Link>}
        <button type="button" disabled={leaving || imageBusy} onClick={async () => {
          setLeaving(true);
          setLogoutError("");
          void stop();
          try {
            const response = await fetch("/api/logout", { method: "POST" });
            if (!response.ok) throw new Error("logout");
            // Czyścimy ekran, zanim przeglądarka przejdzie dalej.
            setMessages([]); setInput(""); setPhoto(undefined); setGreetingName(null); setGreetingReady(false); setSignedOut(true);
            conversationId.current = null;
            window.location.replace("/login");
          } catch {
            setLogoutError("Nie udało się wyjść. Spróbuj ponownie.");
            setLeaving(false);
          }
        }}>Wyloguj</button>
      </div>
      </header>
      {logoutError && <p className={styles.error} role="alert">{logoutError}</p>}
      {!historyReady && !historyError && <p role="status">Wczytuję rozmowę…</p>}
      {historyError && <p className={styles.error} role="alert">{historyError} <button type="button" onClick={() => void loadHistory()}>Spróbuj ponownie</button></p>}
      <div className={`${styles.controls} ${styles.tabs}`} aria-label="Tryb pracy">
        <button type="button" aria-pressed={mode === "chat"} disabled={busy || leaving}
          onClick={() => setMode("chat")}>Zwykły czat</button>
        <button type="button" aria-pressed={mode === "analysis"} disabled={busy || leaving}
          onClick={() => setMode("analysis")}>Analiza JSON</button>
        <button type="button" aria-pressed={mode === "demo"} disabled={busy || leaving}
          onClick={() => setMode("demo")}>Demo instrukcji A/B</button>
      </div>
      {mode === "analysis" && <MessageAnalysis disabled={leaving} />}
      {mode === "demo" && <PromptDemo cases={demoCases} disabled={leaving} />}
      <div hidden={mode !== "chat"} className={styles.chatPane}>
      <section
        className={styles.conversation}
        ref={conversation}
        aria-label="Rozmowa"
        role="log"
        aria-live="polite"
        aria-busy={busy}
      >
        {messages.length === 0 && <div className={styles.emptyState}>
          <span className={styles.emptyIcon} aria-hidden="true" />
          <p className={styles.eyebrow}>PLAN TYGODNIA</p>
          <h2>{greetingReady ? greetingName ? `Dzień dobry, ${greetingName}!` : "Dzień dobry!" : "Od czego zaczniemy?"}</h2>
          {greetingReady && firstVisit && <>
            <p>{onboardingMessage.split(` ${onboardingQuestions.name}`)[0].replace(/^Dzień dobry!\s*/, "")}</p>
            <p><strong>{onboardingQuestions.name}</strong><br /><strong>{onboardingQuestions.color}</strong></p>
          </>}
          {greetingReady && !greetingName && !firstVisit && <p>Jak mam się do Ciebie zwracać?</p>}
          {!greetingReady && !greetingError && <p role="status">Przygotowuję powitanie…</p>}
          {greetingError && <p role="alert">{greetingError} <button type="button" onClick={() => void loadGreeting()}>Spróbuj ponownie</button></p>}
          <button type="button" className={styles.planExample} disabled={busy || leaving} onClick={() => void sendText("text", PLAN_EXAMPLE)}>
            <span>Przykład</span>{PLAN_EXAMPLE}
          </button>
          <p>Przygotuj szkic odpowiedzi dla klienta, zadaj pytanie lub stwórz obraz. Możesz też dodać zdjęcie.</p>
          <small>Ty wybierasz temat. Ja pomagam go rozwinąć.</small>
        </div>}
        {messages.map((message) => (
          <div className={styles.message} data-role={message.role} key={message.id}>
            <strong>{message.role === "user" ? "Ty" : "Chatbot"}</strong>
            <AgentSteps message={message} />
            {message.parts.map((part, index) => {
              if (part.type === "tool-odpowiedzPoPolsku" && part.state === "output-available") return <SpeechResponse key={index} output={part.output} id={`${message.id}-${index}`} />;
              if (part.type === "tool-odpowiedzPoPolsku" && part.state === "output-error") return <p key={index} role="alert" className={styles.error}>Nie udało się przygotować nagrania.</p>;
              if (part.type === "tool-generujObraz" && part.state === "output-available") return <GeneratedImage key={index} output={part.output} id={`${message.id}-${index}`} />;
              if (part.type === "tool-generujObraz" && part.state === "output-error") return <p key={index} role="alert" className={styles.error}>Nie udało się wygenerować obrazu.</p>;
              if (part.type === "text") return <p key={index}>{message.role === "assistant" ? visibleKnowledgeText(part.text) : part.text}</p>;
              if (part.type === "file" && (safeImageDataUrl(part.url, part.mediaType) || (message.metadata?.generatedImage && part.url.startsWith("blob:")))) {
                return <div key={index}>
                  <img src={part.url} alt={part.filename || "Załączone zdjęcie"}
                    className={message.metadata?.generatedImage ? styles.generatedImage : styles.photoThumbnail} />
                  {message.metadata?.generatedImage && <a className={styles.downloadImage} href={part.url}
                    download={`studio-nova-${message.id}.${part.mediaType === "image/jpeg" ? "jpg" : part.mediaType === "image/webp" ? "webp" : "png"}`}>Pobierz</a>}
                </div>;
              }
              return null;
            })}
            <AgentLimit message={message} />
            {message.role === "assistant" && (message.metadata?.vision || message.metadata?.generatedImage) &&
              <small className={styles.modelCaption}>Model: {message.metadata.modelId || "API nie podało identyfikatora użytego modelu."}</small>}
            <MessageSources message={message} />
            <KnowledgeSources message={message} />
            <AgentStats message={message} />
            {message.metadata?.persistenceError && <p className={styles.error} role="alert">{message.metadata.persistenceError}</p>}
            {message.metadata?.titleError && <p className={styles.error} role="alert">{message.metadata.titleError}</p>}
            {message.metadata?.persisted === false && !message.metadata.persistenceError && <small>Nie zapisano nieukończonej odpowiedzi w historii.</small>}
          </div>
        ))}
      </section>
      <div className={styles.composeDock}>
      {taskBusy && <div className={styles.agentActivity}>
        <p className={styles.activity} role="status">
          {stopPending ? "Przerywam…" : generatingVoice ? "Przygotowuję odpowiedź głosową…" : generatingImage ? "Generuję obraz…" : photoValidating ? "Sprawdzam zdjęcie…" : status === "submitted" ? "Czekam na odpowiedź…" : "Chatbot pisze…"}
        </p>
        {agentWorking && <button type="button" className={styles.stopButton} disabled={stopPending} onClick={() => void stopTask()}>Stop</button>}
      </div>}
      {error && (
        <p className={styles.error} role="alert">
          {error.message.startsWith("Failed") ? "Nie udało się połączyć z serwerem. Spróbuj ponownie." : error.message}
        </p>
      )}
      {imageError && <p className={styles.error} role="alert">{imageError}</p>}
      <form
        className={`${styles.composer} ${styles.messageForm}`}
        onSubmit={(event) => {
          event.preventDefault();
          void sendText();
        }}
      >
        <label htmlFor="message">Wiadomość</label>
        <small>Domyślnie odpowiadam tekstem. Aby dostać nagranie, napisz „odpowiedz głosem” lub użyj przycisku.</small>
        <div className={styles.controls}>
          <input
            ref={messageInput}
            id="message"
            name="message"
            type="text"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            disabled={busy || leaving}
            placeholder="Napisz wiadomość…"
          />
          <button type="submit" disabled={busy || leaving || !input.trim()}>Wyślij</button>
        </div>
        <div className={styles.imageSuggestions} aria-label="Podpowiedzi opisów obrazu">
          {imageSuggestions.map((suggestion) => <button key={suggestion.label} type="button" disabled={busy || leaving}
            onClick={() => { setInput(suggestion.prompt); setImageError(""); messageInput.current?.focus(); }}>
            {suggestion.label}
          </button>)}
        </div>
        <small>Styl obrazów Studio Nova: banan, jaskrawe kolory pozostałych elementów i format 800 × 800 px.</small>
        <div className={styles.controls}>
          <input ref={fileInput} type="file" hidden accept="image/jpeg,image/png,image/webp" disabled={busy || leaving}
            onChange={async (event) => {
              const element = event.currentTarget;
              const files = event.target.files;
              const file = files?.[0];
              setImageError("");
              setPhoto(undefined);
              if (!file) return;
              photoValidation.current = true;
              setPhotoValidating(true);
              try {
                const validationError = await validatePhotoFile(file);
                if (validationError) {
                  setImageError(validationError); element.value = ""; return;
                }
                setPhoto(files || undefined);
              } finally {
                photoValidation.current = false;
                setPhotoValidating(false);
              }
            }} />
          <button type="button" disabled={busy || leaving || !input.trim()} onClick={() => void sendText("audio")}>Odpowiedz głosem</button>
          <button type="button" disabled={busy || leaving} onClick={() => fileInput.current?.click()}>Dodaj zdjęcie</button>
          <button type="button" disabled={busy || leaving || !input.trim()} onClick={() => void generatePicture()}>Wygeneruj obraz</button>
        </div>
        {photo?.[0] && <p>Zdjęcie: {photo[0].name} <button type="button" disabled={busy || leaving} onClick={() => {
          setPhoto(undefined); if (fileInput.current) fileInput.current.value = "";
        }}>Usuń zdjęcie</button></p>}
      </form>
      </div>
      </div>
    </main>
  );
}

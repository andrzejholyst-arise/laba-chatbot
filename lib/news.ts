import { failure, retrievedAt } from "./public-api";
import { BRIEFING_NEWS_TOPIC } from "./briefing-config";

// Temat prasówki jest w lib/briefing-config.ts.
export const NEWS_COUNT = 3;
const NEWS_DAYS = 7;
const MAX_FEED_CHARS = 2_000_000;

export type NewsItem = { title: string; source: string; publishedAt: string; link: string };

function decode(value: string) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
const clean = (value: string) => decode(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
function tag(block: string, name: string) {
  return block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))?.[1];
}

// Czysty parser kanału RSS Google News: trzy najnowsze wiadomości z ostatnich 7 dni.
export function parseNews(xml: string, now = Date.now()): NewsItem[] {
  const items: NewsItem[] = [];
  for (const [, block] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const rawTitle = tag(block, "title"), rawLink = tag(block, "link"), rawDate = tag(block, "pubDate");
    if (!rawTitle || !rawLink || !rawDate) continue;
    const source = clean(tag(block, "source") ?? "");
    let title = clean(rawTitle);
    // Google dopisuje do tytułu " - nazwa serwisu"; zostawiamy sam tytuł.
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)).trim();
    const time = Date.parse(clean(rawDate));
    let link: string;
    try { const url = new URL(clean(rawLink)); if (url.protocol !== "https:") continue; link = url.href; } catch { continue; }
    if (!title || title.length > 300 || !Number.isFinite(time) || time > now + 3_600_000 || time < now - NEWS_DAYS * 86_400_000) continue;
    items.push({ title, source: source || "nieznany serwis", publishedAt: new Date(time).toISOString(), link });
  }
  return items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, NEWS_COUNT);
}

export async function prasowka(topic = BRIEFING_NEWS_TOPIC, signal?: AbortSignal) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${topic} when:${NEWS_DAYS}d`)}&hl=pl&gl=PL&ceid=PL:pl`;
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.any([AbortSignal.timeout(8_000), ...(signal ? [signal] : [])]) });
    if (!response.ok) throw new Error("status");
    const xml = (await response.text()).slice(0, MAX_FEED_CHARS);
    if (!xml.includes("<rss")) throw new Error("format");
    return { ok: true as const, temat: topic, items: parseNews(xml), retrievedAt: retrievedAt(), source: "https://news.google.com/" };
  } catch { return failure("Kanał RSS Google News nie odpowiedział lub zwrócił nieprawidłowe dane."); }
}

import type { WatchlistEventType } from "../db/watchlist.js";

export interface WatchlistAlertEvent {
  readonly watch_id: string;
  readonly watch_label: string;
  readonly ad_id: string;
  readonly source: "kufar" | "realt";
  readonly event_type: WatchlistEventType;
  readonly address: string;
  readonly rooms: number;
  readonly area_total: number;
  readonly floor: number | null;
  readonly total_floors: number | null;
  readonly price_usd: number | null;
  readonly delta_usd: number | null;
  readonly delta_pct: number | null;
  readonly ad_link: string;
}

export const TELEGRAM_MAX_INDIVIDUAL_EVENTS = 5;
const TELEGRAM_MAX_TEXT_LEN = 3900;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtUsd(amount: number): string {
  return `$${Math.round(amount).toLocaleString("en-US")}`;
}

function fmtSignedUsd(delta: number): string {
  const sign = delta > 0 ? "+" : "-";
  return `${sign}$${Math.round(Math.abs(delta)).toLocaleString("en-US")}`;
}

function fmtSignedPct(pct: number): string {
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

function portalName(source: "kufar" | "realt"): string {
  return source === "realt" ? "Realt.by" : "Kufar";
}

function eventHeading(event: WatchlistAlertEvent): string {
  if (event.event_type === "new_listing") {
    return "🆕 <b>Новое объявление</b>";
  }
  if ((event.delta_usd ?? 0) < 0) {
    return "📉 <b>Снижение цены</b>";
  }
  return "📈 <b>Повышение цены</b>";
}

function eventEmoji(event: WatchlistAlertEvent): string {
  if (event.event_type === "new_listing") return "🆕";
  return (event.delta_usd ?? 0) < 0 ? "📉" : "📈";
}

export function formatSingleAlertHtml(event: WatchlistAlertEvent): string {
  const portal = portalName(event.source);
  const floorPart =
    event.floor !== null && event.total_floors !== null
      ? `${event.floor}/${event.total_floors} эт.`
      : event.floor !== null
        ? `${event.floor} эт.`
        : null;

  const specs = [`${event.rooms}к`, `${event.area_total} м²`, floorPart]
    .filter(Boolean)
    .join(" · ");

  const ppsm =
    event.price_usd !== null && event.area_total > 0
      ? Math.round(event.price_usd / event.area_total)
      : null;

  let priceLine = event.price_usd !== null ? `💵 <b>${fmtUsd(event.price_usd)}</b>` : "💵 Цена договорная";
  if (ppsm !== null) {
    priceLine += ` (${fmtUsd(ppsm)}/м²)`;
  }
  if (event.event_type === "price_change" && event.delta_usd !== null && event.delta_pct !== null) {
    priceLine += ` · ${fmtSignedUsd(event.delta_usd)} (${fmtSignedPct(event.delta_pct)})`;
  }

  return [
    `${eventHeading(event)} · ${portal}`,
    `📍 ${escapeHtml(event.address)}`,
    specs,
    priceLine,
    `🔗 <a href="${escapeHtml(event.ad_link)}">Открыть на ${portal}</a>`,
  ].join("\n");
}

export function formatDigestAlertHtml(events: readonly WatchlistAlertEvent[]): string {
  const header = `🔔 <b>Отслеживаемые адреса: ${events.length} событий</b>\n`;
  const lines: string[] = [header];
  let currentLen = header.length;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    const portal = portalName(ev.source);
    const priceStr = ev.price_usd !== null ? fmtUsd(ev.price_usd) : "догов.";
    const deltaStr =
      ev.event_type === "price_change" && ev.delta_usd !== null && ev.delta_pct !== null
        ? ` (${fmtSignedUsd(ev.delta_usd)}, ${fmtSignedPct(ev.delta_pct)})`
        : "";

    const line = `• ${eventEmoji(ev)} ${escapeHtml(ev.address)} · ${ev.rooms}к ${ev.area_total}м² · ${priceStr}${deltaStr} (${portal}) — <a href="${escapeHtml(ev.ad_link)}">ссылка</a>`;

    if (currentLen + line.length + 60 > TELEGRAM_MAX_TEXT_LEN) {
      const remaining = events.length - i;
      lines.push(`\n… и ещё ${remaining} событий`);
      break;
    }

    lines.push(line);
    currentLen += line.length + 1;
  }

  return lines.join("\n");
}

export interface TelegramReplyMarkup {
  readonly inline_keyboard: ReadonlyArray<
    ReadonlyArray<{ readonly text: string; readonly url: string }>
  >;
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  htmlText: string,
  fetcher: typeof fetch = fetch,
  replyMarkup?: TelegramReplyMarkup,
): Promise<boolean> {
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: htmlText,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
  if (replyMarkup) {
    payload.reply_markup = replyMarkup;
  }
  const res = await fetcher(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`[watchlist] Telegram sendMessage failed (${res.status}): ${body.slice(0, 300)}`);
    return false;
  }
  return true;
}

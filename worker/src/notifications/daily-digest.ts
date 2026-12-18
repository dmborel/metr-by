import { isValidMarketPpsm, type ListingSource } from "@metr-by/shared";
import type { WorkerEnv } from "../env.js";
import { escapeHtml, sendTelegramMessage, type TelegramReplyMarkup } from "./telegram.js";

const DEFAULT_APP_URL = "https://metr-by-worker.ocean8cde.workers.dev";
const RU_MONTHS_SHORT = [
  "янв",
  "фев",
  "мар",
  "апр",
  "май",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
] as const;

export interface PlatformDigestStats {
  readonly source: ListingSource;
  readonly label: string;
  readonly active: number;
  readonly added: number;
  readonly drops: number;
  readonly raises: number;
  readonly closed: number;
}

export interface RoomDigestStats {
  readonly bucket: "1к" | "2к" | "3к" | "4+";
  readonly added: number;
  readonly drops: number;
  readonly raises: number;
  readonly closed: number;
  readonly medianPpsm: number | null;
}

export interface TopDropDigestItem {
  readonly rooms: number;
  readonly area_total: number;
  readonly address: string;
  readonly new_price_usd: number;
  readonly delta_usd: number;
  readonly delta_pct: number;
  readonly source: ListingSource;
  readonly ad_link: string;
}

export interface DailyDigestMetrics {
  readonly generatedAt: string;
  readonly periodDays: 1 | 7;
  readonly flatsActive: number;
  readonly flatsMedianPpsm: number | null;
  readonly platforms: readonly PlatformDigestStats[];
  readonly rooms: readonly RoomDigestStats[];
  readonly biz: {
    readonly active: number;
    readonly medianPpsm: number | null;
    readonly added: number;
    readonly drops: number;
    readonly raises: number;
    readonly closed: number;
  };
  readonly topDrops: readonly TopDropDigestItem[];
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? Math.round(sorted[mid]!)
    : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function roomBucket(rooms: number): "1к" | "2к" | "3к" | "4+" {
  if (rooms <= 1) return "1к";
  if (rooms === 2) return "2к";
  if (rooms === 3) return "3к";
  return "4+";
}

function formatMinskDate(iso: string): string {
  // Minsk is UTC+3 year-round
  const ms = new Date(iso).getTime() + 3 * 3600_000;
  const d = new Date(ms);
  return `${d.getUTCDate()} ${RU_MONTHS_SHORT[d.getUTCMonth()]}`;
}

function fmtSpaceInt(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

function padRight(s: string, len: number): string {
  return s.length >= len ? s : s + " ".repeat(len - s.length);
}

function padLeft(s: string, len: number): string {
  return s.length >= len ? s : " ".repeat(len - s.length) + s;
}

export async function computeDailyDigestMetrics(
  db: D1Database,
  nowIso: string = new Date().toISOString(),
  periodDays: 1 | 7 = 1,
): Promise<DailyDigestMetrics> {
  const sinceIso = new Date(
    new Date(nowIso).getTime() - periodDays * 24 * 3600_000,
  ).toISOString();

  const [activeRes, closedRes, priceRes] = await Promise.all([
    db
      .prepare(
        `SELECT source, rooms, is_business_apartment, price_usd, area_total, first_seen_at
         FROM listings
         WHERE status = 'active'`,
      )
      .all<{
        source: ListingSource | null;
        rooms: number;
        is_business_apartment: number;
        price_usd: number | null;
        area_total: number;
        first_seen_at: string;
      }>(),
    db
      .prepare(
        `SELECT source, rooms, is_business_apartment
         FROM listings
         WHERE status = 'inactive' AND COALESCE(inactive_at, last_seen_at) >= ?`,
      )
      .bind(sinceIso)
      .all<{
        source: ListingSource | null;
        rooms: number;
        is_business_apartment: number;
      }>(),
    db
      .prepare(
        `SELECT h.delta_usd, h.delta_pct, h.new_price_usd,
                l.source, l.rooms, l.area_total, l.address, l.is_business_apartment, l.ad_link
         FROM listing_price_history h
         INNER JOIN listings l ON l.ad_id = h.ad_id
         WHERE h.observed_at >= ?
         ORDER BY h.delta_usd ASC`,
      )
      .bind(sinceIso)
      .all<{
        delta_usd: number;
        delta_pct: number;
        new_price_usd: number;
        source: ListingSource | null;
        rooms: number;
        area_total: number;
        address: string | null;
        is_business_apartment: number;
        ad_link: string;
      }>(),
  ]);

  const platMap: Record<
    ListingSource,
    { active: number; added: number; drops: number; raises: number; closed: number }
  > = {
    kufar: { active: 0, added: 0, drops: 0, raises: 0, closed: 0 },
    realt: { active: 0, added: 0, drops: 0, raises: 0, closed: 0 },
  };

  const roomKeys = ["1к", "2к", "3к", "4+"] as const;
  const roomMap = new Map<
    "1к" | "2к" | "3к" | "4+",
    { added: number; drops: number; raises: number; closed: number; ppsm: number[] }
  >(
    roomKeys.map((k) => [k, { added: 0, drops: 0, raises: 0, closed: 0, ppsm: [] }]),
  );

  const flatsPpsm: number[] = [];
  let flatsActive = 0;

  const bizPpsm: number[] = [];
  const biz = { active: 0, added: 0, drops: 0, raises: 0, closed: 0 };

  for (const row of activeRes.results) {
    const src: ListingSource = row.source === "realt" ? "realt" : "kufar";
    const isNew = row.first_seen_at >= sinceIso;
    const validPpsm =
      row.price_usd !== null && row.area_total > 0 && isValidMarketPpsm(row.price_usd, row.area_total)
        ? Math.round(row.price_usd / row.area_total)
        : null;

    if (row.is_business_apartment === 1) {
      biz.active++;
      if (isNew) biz.added++;
      if (validPpsm !== null) bizPpsm.push(validPpsm);
      continue;
    }

    flatsActive++;
    if (validPpsm !== null) flatsPpsm.push(validPpsm);

    platMap[src].active++;
    if (isNew) platMap[src].added++;

    const rb = roomMap.get(roomBucket(row.rooms))!;
    if (isNew) rb.added++;
    if (validPpsm !== null) rb.ppsm.push(validPpsm);
  }

  for (const row of closedRes.results) {
    const src: ListingSource = row.source === "realt" ? "realt" : "kufar";
    if (row.is_business_apartment === 1) {
      biz.closed++;
      continue;
    }
    platMap[src].closed++;
    roomMap.get(roomBucket(row.rooms))!.closed++;
  }

  const topDropsLimit = periodDays === 7 ? 5 : 3;
  const topDrops: TopDropDigestItem[] = [];
  for (const row of priceRes.results) {
    const src: ListingSource = row.source === "realt" ? "realt" : "kufar";
    const isDrop = row.delta_usd < 0;
    const isRaise = row.delta_usd > 0;
    if (!isDrop && !isRaise) continue;

    if (row.is_business_apartment === 1) {
      if (isDrop) biz.drops++;
      else biz.raises++;
      continue;
    }

    if (isDrop) {
      platMap[src].drops++;
      roomMap.get(roomBucket(row.rooms))!.drops++;
      if (topDrops.length < topDropsLimit) {
        topDrops.push({
          rooms: row.rooms,
          area_total: row.area_total,
          address: row.address || "Минск",
          new_price_usd: row.new_price_usd,
          delta_usd: row.delta_usd,
          delta_pct: row.delta_pct,
          source: src,
          ad_link: row.ad_link,
        });
      }
    } else {
      platMap[src].raises++;
      roomMap.get(roomBucket(row.rooms))!.raises++;
    }
  }

  return {
    generatedAt: nowIso,
    periodDays,
    flatsActive,
    flatsMedianPpsm: median(flatsPpsm),
    platforms: [
      { source: "kufar", label: "Kufar", ...platMap.kufar },
      { source: "realt", label: "Realt.by", ...platMap.realt },
    ],
    rooms: roomKeys.map((k) => {
      const r = roomMap.get(k)!;
      return {
        bucket: k,
        added: r.added,
        drops: r.drops,
        raises: r.raises,
        closed: r.closed,
        medianPpsm: median(r.ppsm),
      };
    }),
    biz: {
      ...biz,
      medianPpsm: median(bizPpsm),
    },
    topDrops,
  };
}

export function formatDailyDigestHtml(metrics: DailyDigestMetrics): {
  html: string;
  replyMarkup: TelegramReplyMarkup;
} {
  const isWeekly = metrics.periodDays === 7;
  const periodTag = isWeekly ? "7д" : "24ч";
  const endDateLabel = formatMinskDate(metrics.generatedAt);
  const startDateLabel = formatMinskDate(
    new Date(new Date(metrics.generatedAt).getTime() - 7 * 24 * 3600_000).toISOString(),
  );
  const ppsmStr =
    metrics.flatsMedianPpsm !== null ? `$${fmtSpaceInt(metrics.flatsMedianPpsm)}/м²` : "—";

  const platLines = metrics.platforms.map((p) => {
    const icon = p.source === "kufar" ? "🟣" : "🔵";
    return `${icon} <b>${p.label}</b> · ${fmtSpaceInt(p.active)} акт. — +${p.added} нов · 📉${p.drops} / 📈${p.raises} · 🏁${p.closed} снято`;
  });

  const roomTable = [
    "Комн   Нов   Цена↓/↑   Снято   $/м²",
    ...metrics.rooms.map((r) => {
      const priceCol = `${r.drops}↓/${r.raises}↑`;
      const ppsmCol = r.medianPpsm !== null ? String(r.medianPpsm) : "—";
      return `${padRight(r.bucket, 5)} ${padLeft("+" + r.added, 4)}  ${padLeft(priceCol, 8)}  ${padLeft(String(r.closed), 6)}  ${padLeft(ppsmCol, 5)}`;
    }),
  ].join("\n");

  const extraLines: string[] = [];
  if (metrics.topDrops.length > 0) {
    extraLines.push(`📉 <b>Топ снижений (${periodTag}):</b>`);
    for (const d of metrics.topDrops) {
      const portal = d.source === "realt" ? "Realt.by" : "Kufar";
      const pct = d.delta_pct.toFixed(1);
      extraLines.push(
        `• <a href="${escapeHtml(d.ad_link)}">${d.rooms}к ${d.area_total}м² · ${escapeHtml(d.address)}</a> — <b>$${fmtSpaceInt(d.new_price_usd)}</b> (-$${fmtSpaceInt(Math.abs(d.delta_usd))}, ${pct}%, ${portal})`,
      );
    }
  } else {
    extraLines.push(`📉 <b>Топ снижений (${periodTag}):</b> пока нет снижений`);
  }

  const bizPpsm =
    metrics.biz.medianPpsm !== null ? `$${fmtSpaceInt(metrics.biz.medianPpsm)}/м²` : "—";
  extraLines.push(
    `🏢 <b>Бизнес-апарты</b> (${fmtSpaceInt(metrics.biz.active)} · ${bizPpsm}): +${metrics.biz.added} нов · 📉${metrics.biz.drops} / 📈${metrics.biz.raises} · 🏁${metrics.biz.closed} снято`,
  );

  const heading = isWeekly
    ? `📆 <b>Минск · Недельный дайджест (${startDateLabel} – ${endDateLabel})</b>`
    : `📊 <b>Минск · Дайджест за ${endDateLabel}</b>`;

  const totalNew = metrics.platforms.reduce((s, p) => s + p.added, 0);
  const totalClosed = metrics.platforms.reduce((s, p) => s + p.closed, 0);
  const netDelta = totalNew - totalClosed;
  const netStr = isWeekly ? ` · нетто ${netDelta >= 0 ? "+" : ""}${netDelta}` : "";

  const html = [
    heading,
    `Квартиры: <b>${fmtSpaceInt(metrics.flatsActive)}</b> · мед. <b>${ppsmStr}</b>${netStr}`,
    "",
    `<blockquote><b>По площадкам (${periodTag})</b>\n${platLines.join("\n")}</blockquote>`,
    `<pre>${roomTable}</pre>`,
    `<blockquote expandable>${extraLines.join("\n")}</blockquote>`,
  ].join("\n");

  const replyMarkup: TelegramReplyMarkup = {
    inline_keyboard: [[{ text: "📊 Открыть metr.by", url: DEFAULT_APP_URL }]],
  };

  return { html, replyMarkup };
}

export async function sendDigest(
  env: WorkerEnv,
  periodDays: 1 | 7 = 1,
  fetcher: typeof fetch = fetch,
  nowIso?: string,
): Promise<{ sent: boolean; skippedUnconfigured: boolean; metrics: DailyDigestMetrics }> {
  const metrics = await computeDailyDigestMetrics(env.DB, nowIso, periodDays);
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();

  if (!botToken || !chatId) {
    console.log(`[digest:${periodDays}d] telegram unconfigured; skipping digest`);
    return { sent: false, skippedUnconfigured: true, metrics };
  }

  const { html, replyMarkup } = formatDailyDigestHtml(metrics);
  const sent = await sendTelegramMessage(botToken, chatId, html, fetcher, replyMarkup);
  return { sent, skippedUnconfigured: false, metrics };
}

export async function sendDailyDigest(
  env: WorkerEnv,
  fetcher: typeof fetch = fetch,
  nowIso?: string,
): Promise<{ sent: boolean; skippedUnconfigured: boolean; metrics: DailyDigestMetrics }> {
  return sendDigest(env, 1, fetcher, nowIso);
}

export async function sendWeeklyDigest(
  env: WorkerEnv,
  fetcher: typeof fetch = fetch,
  nowIso?: string,
): Promise<{ sent: boolean; skippedUnconfigured: boolean; metrics: DailyDigestMetrics }> {
  return sendDigest(env, 7, fetcher, nowIso);
}

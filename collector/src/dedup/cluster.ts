import { asUsdDollars, type ClusterSummary, type NormalizedListing } from "@metr-by/shared";
import { isTier1Match, type CandidatePair } from "./tier1.js";

export interface ClusteringResult {
  readonly clusterIdByAd: Map<string, string>;
  readonly clusters: ClusterSummary[];
  readonly cdomDaysByCluster: Map<string, number>;
}

/**
 * Union-Find with a strict cluster diameter guard:
 * Two components are merged ONLY if every cross-pair still satisfies Tier-1 structural bounds
 * (same floor, same rooms, area diff <= 1.0 m², not new-build), preventing transitive chaining.
 */
export function buildClusters(
  listings: readonly NormalizedListing[],
  verifiedPairs: readonly CandidatePair[],
  priorFirstSeenByAd: ReadonlyMap<string, string>,
  nowIso: string,
): ClusteringResult {
  const byId = new Map<string, NormalizedListing>();
  const parent = new Map<string, string>();
  const members = new Map<string, NormalizedListing[]>();

  for (const l of listings) {
    byId.set(l.ad_id, l);
    parent.set(l.ad_id, l.ad_id);
    members.set(l.ad_id, [l]);
  }

  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) {
      root = parent.get(root)!;
    }
    let curr = id;
    while (curr !== root) {
      const next = parent.get(curr)!;
      parent.set(curr, root);
      curr = next;
    }
    return root;
  };

  for (const pair of verifiedPairs) {
    if (!byId.has(pair.a.ad_id) || !byId.has(pair.b.ad_id)) continue;
    const rootA = find(pair.a.ad_id);
    const rootB = find(pair.b.ad_id);
    if (rootA === rootB) continue;

    const groupA = members.get(rootA)!;
    const groupB = members.get(rootB)!;

    // Diameter guard: every cross-pair must satisfy structural compatibility
    let compatible = true;
    outer: for (const ma of groupA) {
      for (const mb of groupB) {
        if (!isTier1Match(ma, mb)) {
          compatible = false;
          break outer;
        }
      }
    }

    if (!compatible) continue;

    // Merge smaller into larger (deterministic tie-break by smaller ad_id)
    const [keep, drop] =
      groupA.length > groupB.length || (groupA.length === groupB.length && rootA < rootB)
        ? [rootA, rootB]
        : [rootB, rootA];

    parent.set(drop, keep);
    members.set(keep, [...members.get(keep)!, ...members.get(drop)!]);
    members.delete(drop);
  }

  const nowMs = Date.parse(nowIso);
  const clusterIdByAd = new Map<string, string>();
  const clusters: ClusterSummary[] = [];
  const cdomDaysByCluster = new Map<string, number>();

  for (const group of members.values()) {
    // Deterministic cluster_id based on earliest first_seen_at, tie-broken by lowest ad_id
    const sorted = [...group].sort((a, b) => {
      const fa = priorFirstSeenByAd.get(a.ad_id) ?? nowIso;
      const fb = priorFirstSeenByAd.get(b.ad_id) ?? nowIso;
      if (fa !== fb) return fa < fb ? -1 : 1;
      return a.ad_id.localeCompare(b.ad_id);
    });

    const canonical = sorted[0]!;
    const clusterId = `c-${canonical.ad_id}`;
    const firstSeenAt = priorFirstSeenByAd.get(canonical.ad_id) ?? nowIso;

    let minPrice: number | null = null;
    let maxPrice: number | null = null;
    for (const m of sorted) {
      clusterIdByAd.set(m.ad_id, clusterId);
      if (m.price_usd !== null) {
        minPrice = minPrice === null ? m.price_usd : Math.min(minPrice, m.price_usd);
        maxPrice = maxPrice === null ? m.price_usd : Math.max(maxPrice, m.price_usd);
      }
    }

    const firstMs = Date.parse(firstSeenAt);
    const cdomDays = Number.isFinite(firstMs)
      ? Math.max(0, Math.floor((nowMs - firstMs) / 86_400_000))
      : 0;

    cdomDaysByCluster.set(clusterId, cdomDays);
    clusters.push({
      cluster_id: clusterId,
      canonical_ad_id: canonical.ad_id,
      first_seen_at: firstSeenAt,
      member_count: sorted.length,
      min_price_usd: minPrice !== null ? asUsdDollars(minPrice) : null,
      max_price_usd: maxPrice !== null ? asUsdDollars(maxPrice) : null,
      updated_at: nowIso,
    });
  }

  return { clusterIdByAd, clusters, cdomDaysByCluster };
}

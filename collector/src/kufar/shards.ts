export interface KufarShard {
  readonly id: string;
  readonly label: string;
  readonly params: Record<string, string>;
}

const BASE_SALE_PARAMS: Record<string, string> = {
  cat: "1010",
  typ: "sell",
  rgn: "7",
  size: "200",
  lang: "ru",
  cur: "USD",
};

const BASE_RENT_PARAMS: Record<string, string> = {
  cat: "1010",
  typ: "let",
  rgn: "7",
  size: "200",
  lang: "ru",
  cur: "USD",
};

/**
 * 10-shard full Minsk sale sweep plan.
 * Splits 1k new-builds (rms=v.or:1&cnd=2) into 4 explicit integer USD prc buckets
 * so every shard stays well below Kufar's 5,000-ad pagination cap.
 */
export const FULL_SALE_SHARDS: readonly KufarShard[] = [
  { id: "r1_sec", label: "1k secondary", params: { ...BASE_SALE_PARAMS, rms: "v.or:1", cnd: "1" } },
  {
    id: "r1_new_b1",
    label: "1k new-build $0..$60k",
    params: { ...BASE_SALE_PARAMS, rms: "v.or:1", cnd: "2", prc: "r:0,60000" },
  },
  {
    id: "r1_new_b2",
    label: "1k new-build $60,001..$68k",
    params: { ...BASE_SALE_PARAMS, rms: "v.or:1", cnd: "2", prc: "r:60001,68000" },
  },
  {
    id: "r1_new_b3",
    label: "1k new-build $68,001..$76k",
    params: { ...BASE_SALE_PARAMS, rms: "v.or:1", cnd: "2", prc: "r:68001,76000" },
  },
  {
    id: "r1_new_b4",
    label: "1k new-build $76,001+",
    params: { ...BASE_SALE_PARAMS, rms: "v.or:1", cnd: "2", prc: "r:76001,99999999" },
  },
  { id: "r2_sec", label: "2k secondary", params: { ...BASE_SALE_PARAMS, rms: "v.or:2", cnd: "1" } },
  { id: "r2_new", label: "2k new-build", params: { ...BASE_SALE_PARAMS, rms: "v.or:2", cnd: "2" } },
  { id: "r3_sec", label: "3k secondary", params: { ...BASE_SALE_PARAMS, rms: "v.or:3", cnd: "1" } },
  { id: "r3_new", label: "3k new-build", params: { ...BASE_SALE_PARAMS, rms: "v.or:3", cnd: "2" } },
  {
    id: "r4plus",
    label: "4k + 5+k all",
    params: { ...BASE_SALE_PARAMS, rms: "v.or:4,5" },
  },
];

export const INCREMENTAL_SALE_SHARDS: readonly KufarShard[] = [
  {
    id: "inc_recent",
    label: "Incremental recent Minsk sales",
    params: { ...BASE_SALE_PARAMS, sort: "lst.d" },
  },
];

export const WEEKLY_RENT_SHARDS: readonly KufarShard[] = [
  {
    id: "rent_minsk",
    label: "Minsk long-term apartment rentals",
    params: { ...BASE_RENT_PARAMS, sort: "lst.d" },
  },
];

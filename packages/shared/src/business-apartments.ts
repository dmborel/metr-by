export interface BusinessApartmentInput {
  readonly address: string | null;
  readonly apartment_complex?: string | null;
  readonly subject: string;
  readonly body_short: string | null;
}

export type BusinessApartmentMatchReason =
  | "verified_address"
  | "verified_quarter_address"
  | "verified_house_or_lot"
  | "explicit_text_marker";

export interface BusinessApartmentClassification {
  readonly is_business_apartment: boolean;
  readonly reason: BusinessApartmentMatchReason | null;
}

/**
 * Authoritative street addresses across the 5 verified Minsk World business-apartment quarters
 * (birby.by cross-checked against local D1). Mixed-use buildings such as "Белградская ул, 1"
 * are intentionally excluded here and rely solely on explicit text markers.
 */
const VERIFIED_ADDRESSES = new Set<string>([
  // Квартал «Австралия и Океания» (Каспиан 11.1, Медитерранеан 11.2, Атлантик 11.3, Пацифик 11.4, Адриатик 11.5, Карибиан 11.6)
  "игоря лученка ул, 18, минск",
  "игоря лученка ул, 20, минск",
  "игоря лученка ул, 22, минск",
  "братская ул, 24, минск",
  "михаила савицкого ул, 25, минск",
  "михаила савицкого ул, 27, минск",
  // Квартал «Родная страна» (Несвижский замок 16.38, Мирский замок 16.39)
  "жореса алфёрова ул, 22, минск",
  "жореса алферова ул, 22, минск",
  "михаила савицкого ул, 24, минск",
  // Квартал 4 (Эверест 4.2, корпуса 4.x)
  "николы теслы ул, 33, минск",
  "леонида щемелёва ул, 8с, минск",
  "леонида щемелева ул, 8с, минск",
  // Квартал «Звёздный» (Лира 24.2.1, Орион 24.2.2, Андромеда 24.2.3, Сириус 24.2.4, Вега 24.2.5)
  "площадь старый аэропорт, минск",
  "площадь старый аэропорт, 2, минск",
  "площадь старый аэропорт, 2с, минск",
  "игоря лученка ул, 4, минск",
  // Квартал «Западный» (Континенталь 21.1)
  "брилевская ул, 54, минск",
]);

const VERIFIED_QUARTER_ADDRESS_SUBSTRINGS: readonly string[] = [
  "квартал австралия и океания",
  "квартал родная страна",
  "квартал звёздный",
  "квартал звездный",
  "квартал западный",
  "здание каспиан",
  "здание медитерранеан",
  "здание атлантик",
  "здание пацифик",
  "здание адриатик",
  "здание карибиан",
  "здание лира",
  "здание орион",
  "здание андромеда",
  "здание сириус",
  "здание вега",
];

// Matches verified Minsk World business-apartment house names, quarter names, or building lot numbers.
// Note: Cyrillic word boundaries use (^|[^а-яёa-z0-9]) / (?=$|[^а-яёa-z0-9]) because JS \b is ASCII-only.
const VERIFIED_HOUSE_OR_LOT_RE =
  /(?:^|[^а-яёa-z0-9])(?:каспиан|медитерранеан|атлантик|пацифик|адриатик|карибиан|несвижск[а-яё]*\s+зам[а-яё]*|мирск[а-яё]*\s+зам[а-яё]*|континенталь|эверест)(?=$|[^а-яёa-z0-9])|(?:дом[а-яё]*|здани[а-яё]*)\s*[«"'`(\s]*(?:лира|орион|андромеда|сириус|вега)(?=$|[^а-яёa-z0-9])|квартал[а-яё]*\s*[«"'`(\s]*(?:австралия\s+и\s+океания|родная\s+страна|зв[её]здный|западный)(?=$|[^а-яёa-z0-9])|дом[а-яё]*\s*(?:№\s*)?(?:11\.[1-6]|16\.3[89]|24\.2\.[1-5]|21\.1|4\.[1-4])(?=$|[^0-9])/i;

// Explicit business-apartment / non-residential phrases.
// Intentionally does NOT match standalone promotional "дизайнерские апартаменты" / "стильные апартаменты".
const EXPLICIT_TEXT_MARKER_RE =
  /бизнес[\s-]*апартам|многофункциональн[а-яё]*\s+(?:бизнес[\s-]*)?апартам|апартамент[а-яё]*\s+для\s+жизни\s+и\s+бизнеса|нежил[а-яё]*\s+помещени|статус[а-яё]*\s+апартамент/i;

function normalizeAddress(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = raw.trim().replace(/\s+/g, " ").toLowerCase();
  // Normalize Realt.by format "минск игоря лученка ул. 22" -> "игоря лученка ул, 22, минск"
  if (s.startsWith("минск ")) {
    const rest = s.slice("минск ".length).trim();
    const streetMatch = rest.match(/^(.+?)\s+(ул|пр|пер|пл|бул|наб)\.?\s*,?\s*([0-9]+[а-яёa-z]?)$/i);
    if (streetMatch) {
      s = `${streetMatch[1]} ${streetMatch[2]}, ${streetMatch[3]}, минск`;
    } else {
      const squareMatch = rest.match(/^(площадь\s+.+?)\s*,?\s*([0-9]+[а-яёa-z]?)$/i);
      if (squareMatch) {
        s = `${squareMatch[1]}, ${squareMatch[2]}, минск`;
      } else {
        s = `${rest}, минск`;
      }
    }
  }
  return s;
}

export function classifyBusinessApartment(
  input: BusinessApartmentInput,
): BusinessApartmentClassification {
  const normAddr = normalizeAddress(input.address);

  if (normAddr) {
    if (VERIFIED_ADDRESSES.has(normAddr)) {
      return { is_business_apartment: true, reason: "verified_address" };
    }
    for (const sub of VERIFIED_QUARTER_ADDRESS_SUBSTRINGS) {
      if (normAddr.includes(sub)) {
        return { is_business_apartment: true, reason: "verified_quarter_address" };
      }
    }
  }

  const combinedText = `${input.subject ?? ""} ${input.body_short ?? ""}`;

  if (VERIFIED_HOUSE_OR_LOT_RE.test(combinedText)) {
    return { is_business_apartment: true, reason: "verified_house_or_lot" };
  }

  if (EXPLICIT_TEXT_MARKER_RE.test(combinedText)) {
    return { is_business_apartment: true, reason: "explicit_text_marker" };
  }

  return { is_business_apartment: false, reason: null };
}

export function isBusinessApartment(input: BusinessApartmentInput): boolean {
  return classifyBusinessApartment(input).is_business_apartment;
}

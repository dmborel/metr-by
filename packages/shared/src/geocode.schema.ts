import { z } from "zod";

export const GeocodeKindSchema = z.enum(["house", "street", "place"]);
export type GeocodeKind = z.infer<typeof GeocodeKindSchema>;

export const GeocodeSuggestionSchema = z.object({
  id: z.string(),
  label: z.string(),
  sublabel: z.string(),
  lat: z.number(),
  lon: z.number(),
  kind: GeocodeKindSchema,
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
});
export type GeocodeSuggestion = z.infer<typeof GeocodeSuggestionSchema>;

export const GeocodeResponseSchema = z.object({
  suggestions: z.array(GeocodeSuggestionSchema),
  degraded: z.boolean().optional(),
});
export type GeocodeResponse = z.infer<typeof GeocodeResponseSchema>;

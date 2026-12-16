import { z } from "zod";
import type { Family } from "./model";

export const OptionalProviderSchema = z.enum(["pi", "antigravity", "grok", "cursor", "opencode"]);
export type OptionalProvider = z.infer<typeof OptionalProviderSchema>;

export const DisplaySchema = z.object({
  language: z.enum(["en", "vi"]).default("en"),
  visibleProviders: z.array(OptionalProviderSchema).default([]),
});
export type Display = z.output<typeof DisplaySchema>;
export type Language = Display["language"];
export const DEFAULT_DISPLAY = DisplaySchema.parse({});

export function providerVisible(display: Display | undefined, provider: Family | "opencode"): boolean {
  // Older plugin responses lack display preferences.
  return !display || provider === "claude" || provider === "codex" || display.visibleProviders.includes(provider);
}

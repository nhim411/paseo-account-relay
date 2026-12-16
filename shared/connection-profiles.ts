import { z } from "zod";

export const MAX_CONNECTION_JSON_LENGTH = 128_000;
export const MAX_CONNECTION_PROFILES = 200;
const ConnectionIdSchema = z.string().regex(/^(claude|codex)-[a-f0-9]{12}$/);
export const ConnectionSelectionSchema = z.array(ConnectionIdSchema).min(1).max(MAX_CONNECTION_PROFILES);

const ProfileFields = { label: z.string().trim().min(1).max(254), disabled: z.boolean() };
export const ConnectionProfilesSchema = z.strictObject({
  format: z.literal("paseo-account-relay"),
  version: z.literal(1),
  accounts: z.array(z.discriminatedUnion("family", [
    z.strictObject({ family: z.literal("claude"), id: z.string().regex(/^claude-[a-f0-9]{12}$/), ...ProfileFields }),
    z.strictObject({ family: z.literal("codex"), id: z.string().regex(/^codex-[a-f0-9]{12}$/), ...ProfileFields }),
  ])).max(MAX_CONNECTION_PROFILES).refine((accounts) => new Set(accounts.map(({ id }) => id)).size === accounts.length),
});

export type ConnectionProfiles = z.infer<typeof ConnectionProfilesSchema>;

export function parseConnectionProfiles(json: string): ConnectionProfiles {
  if (json.length > MAX_CONNECTION_JSON_LENGTH) throw new Error("This connection export is too large.");
  let data: unknown;
  try {
    data = JSON.parse(json.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Choose or paste a valid Account Relay JSON export.");
  }
  const profiles = ConnectionProfilesSchema.safeParse(data);
  if (!profiles.success) throw new Error("This export has an unsupported format or contains invalid connection profiles.");
  return profiles.data;
}

export function selectConnectionProfiles(profiles: ConnectionProfiles, selected: ReadonlySet<string>): ConnectionProfiles {
  return { ...profiles, accounts: profiles.accounts.filter(({ id }) => selected.has(id)) };
}

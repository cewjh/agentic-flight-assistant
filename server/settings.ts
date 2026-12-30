// What the admin can change without a deploy.
import { z } from "zod";
import type { Db } from "./db/client.ts";
import { appSettings } from "./db/schema.ts";
import { MESSAGE_LIMITS } from "./session/quota.ts";

export const MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"] as const;
export type Model = (typeof MODELS)[number];
export const EXTRA_PROMPT_MAX = 1000;

const limit = (max: number) => z.coerce.number().int().min(1).max(max);
const fields = {
  model: z.enum(MODELS),
  extraPrompt: z.string().trim().max(EXTRA_PROMPT_MAX),
  perSession: limit(200),
  perSite: limit(2000),
};
export const settingsSchema = z.object(fields);
export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  model: "gemini-3.5-flash-lite",
  extraPrompt: "",
  ...MESSAGE_LIMITS,
};

/** A missing or unusable value falls back to its default, so the chat always works. */
export async function getSettings(db: Db): Promise<Settings> {
  const stored = new Map((await db.select().from(appSettings)).map((row) => [row.key, row.value]));
  const value = <K extends keyof Settings>(key: K): Settings[K] => {
    const parsed = fields[key].safeParse(stored.get(key));
    return parsed.success ? (parsed.data as Settings[K]) : DEFAULT_SETTINGS[key];
  };
  return {
    model: value("model"),
    extraPrompt: value("extraPrompt"),
    perSession: value("perSession"),
    perSite: value("perSite"),
  };
}

export async function saveSettings(db: Db, settings: Settings): Promise<void> {
  const [first, ...rest] = Object.entries(settings).map(([key, value]) =>
    db
      .insert(appSettings)
      .values({ key, value: String(value) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: String(value) } }),
  );
  if (first) await db.batch([first, ...rest]);
}

import { env } from "cloudflare:workers";
import { Form, useNavigation } from "react-router";
import { requireAdmin } from "../../../server/admin/auth.ts";
import { createDb } from "../../../server/db/client.ts";
import {
  EXTRA_PROMPT_MAX,
  getSettings,
  MODELS,
  type Model,
  saveSettings,
  settingsSchema,
} from "../../../server/settings.ts";
import type { Route } from "./+types/settings";
import { buttonClass, inputClass } from "./parts.tsx";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request, env, Date.now());
  return {
    settings: await getSettings(createDb(env.DB)),
    models: MODELS,
    maxNote: EXTRA_PROMPT_MAX,
  };
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request, env, Date.now());
  const parsed = settingsSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!parsed.success) return { ok: false };
  await saveSettings(createDb(env.DB), parsed.data);
  return { ok: true };
}

const MODEL_NAMES: Record<Model, string> = {
  "gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite (hızlı ve ucuz)",
  "gemini-3.8-flash": "Gemini 3.8 Flash (daha güçlü ve pahalı)",
};

export default function Settings({ loaderData, actionData }: Route.ComponentProps) {
  const { settings, models, maxNote } = loaderData;
  const busy = useNavigation().state !== "idle";
  return (
    <>
      <h1 className="text-2xl">Ayarlar</h1>
      <p className="mt-3">Değişiklikler bir sonraki mesajdan itibaren geçerli olur.</p>
      <Form method="post" className="mt-8 max-w-140 space-y-6">
        <div>
          <label htmlFor="model" className="font-semibold">
            Model
          </label>
          <select
            id="model"
            name="model"
            defaultValue={settings.model}
            className={`${inputClass} mt-1`}
          >
            {models.map((model) => (
              <option key={model} value={model}>
                {MODEL_NAMES[model]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="extraPrompt" className="font-semibold">
            Asistana ek not
          </label>
          <textarea
            id="extraPrompt"
            name="extraPrompt"
            rows={5}
            maxLength={maxNote}
            defaultValue={settings.extraPrompt}
            aria-describedby="extra-help"
            className={`${inputClass} mt-1`}
          />
          <p id="extra-help" className="text-sm text-muted">
            Örneğin bir duyuru. Asistanın güvenlik ve onay kurallarını değiştirmez.
          </p>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <div>
            <label htmlFor="perSession" className="font-semibold">
              Ziyaretçi başına günlük mesaj
            </label>
            <input
              id="perSession"
              name="perSession"
              type="number"
              min={1}
              max={200}
              required
              defaultValue={settings.perSession}
              className={`${inputClass} mt-1`}
            />
          </div>
          <div>
            <label htmlFor="perSite" className="font-semibold">
              Tüm sitede günlük mesaj
            </label>
            <input
              id="perSite"
              name="perSite"
              type="number"
              min={1}
              max={2000}
              required
              defaultValue={settings.perSite}
              className={`${inputClass} mt-1`}
            />
          </div>
        </div>
        <button type="submit" disabled={busy} className={buttonClass}>
          Ayarları kaydet
        </button>
        <p role="status" className={`min-h-6 ${actionData?.ok ? "text-success" : "text-danger"}`}>
          {actionData &&
            !busy &&
            (actionData.ok
              ? "Ayarlar kaydedildi."
              : "Kaydedilmedi. Alanlardaki değerleri kontrol edin.")}
        </p>
      </Form>
    </>
  );
}

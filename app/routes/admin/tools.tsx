import { env } from "cloudflare:workers";
import { recentToolEvents, toolSummary } from "../../../server/admin/activity.ts";
import { requireAdmin } from "../../../server/admin/auth.ts";
import { createDb } from "../../../server/db/client.ts";
import type { Route } from "./+types/tools";
import { formatMoment, Table } from "./parts.tsx";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request, env, Date.now());
  const db = createDb(env.DB);
  const [summary, events] = await Promise.all([toolSummary(db), recentToolEvents(db)]);
  // Session and conversation IDs stay on the server; this page does not need them.
  return { summary, events: events.map(({ sessionId, conversationId, ...event }) => event) };
}

export default function Tools({ loaderData: { summary, events } }: Route.ComponentProps) {
  return (
    <>
      <h1 className="text-2xl">Araç kayıtları</h1>
      <p className="mt-3 max-w-[70ch]">
        Asistanın çağırdığı araçlar. Mesaj içeriği ve kişisel veri burada tutulmaz; kayıtlar
        oturumla birlikte silinir.
      </p>
      {summary.length === 0 ? (
        <p className="mt-8">Henüz araç çağrısı yok.</p>
      ) : (
        <>
          <Table head={["Araç", "Çağrı", "Başarısız", "Ortalama süre"]}>
            {summary.map((row) => (
              <tr key={row.tool}>
                <td>{row.tool}</td>
                <td>{row.calls}</td>
                <td>{row.failures}</td>
                <td>{Math.round(row.averageMs)} ms</td>
              </tr>
            ))}
          </Table>
          <h2 className="mt-12 text-xl">Son çağrılar</h2>
          <Table head={["Zaman", "Araç", "Sonuç", "Süre"]}>
            {events.map((event, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: events have no ID and the list is fixed
              <tr key={i}>
                <td>{formatMoment(event.createdAt)}</td>
                <td>{event.tool}</td>
                <td className={event.ok ? "text-success" : "text-danger"}>
                  {event.ok ? "Başarılı" : event.code}
                </td>
                <td>{event.durationMs} ms</td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </>
  );
}

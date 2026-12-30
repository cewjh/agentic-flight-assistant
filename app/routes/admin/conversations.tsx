import { env } from "cloudflare:workers";
import { Link } from "react-router";
import { listConversations, messagesToday } from "../../../server/admin/activity.ts";
import { requireAdmin } from "../../../server/admin/auth.ts";
import { createDb } from "../../../server/db/client.ts";
import { getSettings } from "../../../server/settings.ts";
import type { Route } from "./+types/conversations";
import { formatMoment, Table } from "./parts.tsx";

export async function loader({ request }: Route.LoaderArgs) {
  const now = Date.now();
  await requireAdmin(request, env, now);
  const db = createDb(env.DB);
  const [conversations, today, { perSite }] = await Promise.all([
    listConversations(db),
    messagesToday(db, now),
    getSettings(db),
  ]);
  return { conversations, today, perSite };
}

export default function Conversations({ loaderData }: Route.ComponentProps) {
  const { conversations, today, perSite } = loaderData;
  return (
    <>
      <h1 className="text-2xl">Konuşmalar</h1>
      <p className="mt-3">
        Bugün {perSite} mesajlık sınırın {today} tanesi kullanıldı. Okumak istediğiniz konuşmanın
        tarihine tıklayın.
      </p>
      {conversations.length === 0 ? (
        <p className="mt-8">Henüz konuşma yok. Ziyaretçiler asistana yazınca burada görünür.</p>
      ) : (
        <Table head={["Son hareket", "Başlangıç", "Araç çağrısı", "Başarısız"]}>
          {conversations.map((row) => (
            <tr key={row.id}>
              <td>
                <Link
                  to={`/admin/conversations/${row.id}`}
                  className="font-semibold text-ocean underline underline-offset-4"
                >
                  {formatMoment(row.lastSeenAt)}
                </Link>
              </td>
              <td>{formatMoment(row.startedAt)}</td>
              <td>{row.toolCalls}</td>
              <td className={row.failures > 0 ? "font-semibold text-danger" : ""}>
                {row.failures}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

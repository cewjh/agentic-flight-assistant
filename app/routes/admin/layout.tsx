import { env } from "cloudflare:workers";
import { Form, isRouteErrorResponse, Link, NavLink, Outlet, useFetcher } from "react-router";
import { requireAdmin } from "../../../server/admin/auth.ts";
import { Logo } from "../../components/hands.tsx";
import type { Route } from "./+types/layout";
import type { action as loginAction } from "./login.ts";
import { buttonClass, inputClass } from "./parts.tsx";

const PAGES = [
  { to: "/admin", label: "Konuşmalar" },
  { to: "/admin/tools", label: "Araç kayıtları" },
  { to: "/admin/documents", label: "Dokümanlar" },
  { to: "/admin/settings", label: "Ayarlar" },
];

export function meta() {
  return [{ title: "Yönetim | Yelkovan" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request, env, Date.now());
  return null;
}

export const headers = () => ({ "Cache-Control": "private, no-store" });

export default function AdminLayout() {
  return (
    <div className="min-h-dvh">
      <header className="on-dark bg-deep text-white">
        <div className="mx-auto flex max-w-280 flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4">
          <Link to="/" className="wide flex items-center gap-2.5 text-lg font-bold">
            <Logo className="size-9 text-accent" />
            Yelkovan yönetim
          </Link>
          <nav
            aria-label="Yönetim menüsü"
            className="flex flex-wrap gap-x-6 gap-y-1 max-lg:order-last max-lg:w-full"
          >
            {PAGES.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end={to === "/admin"}
                className="border-b-2 border-transparent py-1 hover:border-white/60 aria-[current=page]:border-accent"
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <Form method="post" action="/admin/logout" className="ml-auto">
            <button
              type="submit"
              className="rounded-control border border-white/50 px-4 py-2 font-semibold hover:border-white hover:bg-white/10"
            >
              Çıkış yap
            </button>
          </Form>
        </div>
      </header>
      <main className="mx-auto max-w-280 px-5 py-10">
        <Outlet />
      </main>
    </div>
  );
}

const LOGIN_ERRORS = {
  wrong: "Şifre yanlış.",
  limited: "Çok fazla deneme yapıldı. 15 dakika sonra tekrar deneyin.",
};

function Login() {
  const login = useFetcher<typeof loginAction>();
  return (
    <main className="mx-auto max-w-100 px-5 py-20">
      <h1 className="text-2xl">Yönetim girişi</h1>
      <login.Form method="post" action="/admin/login" className="mt-6">
        <label htmlFor="password" className="font-semibold">
          Şifre
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-describedby="login-error"
          className={`${inputClass} mt-1`}
        />
        <p id="login-error" role="alert" className="mt-2 min-h-6 text-danger">
          {login.state === "idle" && login.data && LOGIN_ERRORS[login.data.reason]}
        </p>
        <button type="submit" disabled={login.state !== "idle"} className={`${buttonClass} mt-2`}>
          Giriş yap
        </button>
      </login.Form>
    </main>
  );
}

/** Every page answers 401 without a valid cookie, and this is what the visitor sees then. */
export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  if (isRouteErrorResponse(error) && error.status === 401) return <Login />;
  const missing = isRouteErrorResponse(error) && error.status === 404;
  return (
    <main className="mx-auto max-w-240 px-5 py-20">
      <h1 className="text-2xl">{missing ? "Sayfa bulunamadı" : "Bu sayfa açılamadı"}</h1>
      <p className="mt-4">
        {missing
          ? "Konuşma silinmiş olabilir. Oturumlar 7 gün kullanılmayınca silinir."
          : "Bir hata oluştu ve kaydedildi. Sayfayı yenileyin."}
      </p>
      <Link to="/admin" className="mt-4 inline-block font-semibold text-ocean underline">
        Yönetim ana sayfası
      </Link>
    </main>
  );
}

import { Link, NavLink, Outlet } from "react-router";
import { openChat } from "../chat/bridge.ts";
import { ChatWidget } from "../chat/widget.tsx";
import { Logo } from "../components/hands.tsx";

const PAGES = [
  { to: "/flights", label: "Uçuşlar" },
  { to: "/bookings", label: "Biletlerim" },
];

/** Header, page and footer of the public site. The home page puts the header on its dark hero. */
export default function Site() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main-content"
        className="absolute -top-20 left-4 z-10 rounded-control bg-accent px-4 py-2 font-semibold text-deep focus:top-4"
      >
        İçeriğe geç
      </a>
      <header className="on-dark bg-deep text-white">
        <div className="mx-auto flex max-w-280 flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4">
          <Link to="/" className="wide flex items-center gap-2.5 text-lg font-bold">
            <Logo className="size-9 text-accent" />
            Yelkovan
          </Link>
          <nav aria-label="Ana menü" className="flex gap-6 max-sm:order-last max-sm:w-full">
            {PAGES.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                className="border-b-2 border-transparent py-1 hover:border-white/60 aria-[current=page]:border-accent"
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <button
            type="button"
            onClick={() => openChat()}
            className="ml-auto rounded-control border border-white/50 px-4 py-2 font-semibold hover:border-white hover:bg-white/10"
          >
            Asistanı aç
          </button>
        </div>
      </header>
      <main id="main-content" className="grow">
        <Outlet />
      </main>
      <footer className="on-dark bg-deep text-white/80">
        <div className="mx-auto max-w-280 px-5 py-10 text-sm">
          <p className="max-w-[62ch]">
            Yelkovan Hava Yolları kurgusaldır; İstanbul Havalimanı (İGA) ile resmi bir bağlantısı
            yoktur. Bu site bir yazılım demosudur: gerçek bilet satılmaz, ödeme alınmaz.
          </p>
        </div>
      </footer>
      <ChatWidget />
    </div>
  );
}

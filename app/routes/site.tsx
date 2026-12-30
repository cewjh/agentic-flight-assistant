import { Link, NavLink, Outlet } from "react-router";
import { openChat } from "../chat/bridge.ts";
import { ChatWidget } from "../chat/widget.tsx";
import { Logo } from "../components/hands.tsx";

const PAGES = [
  { to: "/ucuslar", label: "Uçuşlar" },
  { to: "/biletlerim", label: "Biletlerim" },
];

/** Header, page and footer of the public site. The home page puts the header on its dark hero. */
export default function Site() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#icerik"
        className="absolute -top-20 left-4 z-10 rounded-kontrol bg-fener px-4 py-2 font-semibold text-derin focus:top-4"
      >
        İçeriğe geç
      </a>
      <header className="on-dark bg-derin text-white">
        <div className="mx-auto flex max-w-280 flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4">
          <Link to="/" className="genis flex items-center gap-2.5 text-lg font-bold">
            <Logo className="size-9 text-fener" />
            Yelkovan
          </Link>
          <nav aria-label="Ana menü" className="flex gap-6 max-sm:order-last max-sm:w-full">
            {PAGES.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                className="border-b-2 border-transparent py-1 hover:border-white/60 aria-[current=page]:border-fener"
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <button
            type="button"
            onClick={() => openChat()}
            className="ml-auto rounded-kontrol border border-white/50 px-4 py-2 font-semibold hover:border-white hover:bg-white/10"
          >
            Asistanı aç
          </button>
        </div>
      </header>
      <main id="icerik" className="grow">
        <Outlet />
      </main>
      <footer className="on-dark bg-derin text-white/80">
        <div className="mx-auto max-w-280 px-5 py-10 text-sm">
          <p className="max-w-[62ch]">
            Yelkovan Hava Yolları ve Akkıyı Havalimanı kurgusaldır. Bu site bir yazılım demosudur:
            gerçek bilet satılmaz, ödeme alınmaz.
          </p>
        </div>
      </footer>
      <ChatWidget />
    </div>
  );
}

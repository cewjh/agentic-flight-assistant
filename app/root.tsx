import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import type { Route } from "./+types/root";
import "./app.css";

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="tr">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#083d4a" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <main className="mx-auto max-w-240 px-5 py-24">
      <h1 className="text-2xl">{notFound ? "Sayfa bulunamadı" : "Bir şeyler ters gitti"}</h1>
      <p className="mt-3">
        {notFound ? "Aradığınız sayfa yok veya taşınmış." : "Lütfen sayfayı yenileyin."}
      </p>
      <a href="/" className="mt-6 inline-block font-semibold text-ocean underline">
        Ana sayfaya dön
      </a>
    </main>
  );
}

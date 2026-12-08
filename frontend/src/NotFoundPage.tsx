import { useEffect } from "react";
import { Link } from "react-router-dom";
import polarBear from "./assets/ofs-polar-bear.jpg";
import { SiteHeader } from "./components/SiteHeader";

export function NotFoundPage() {
  useEffect(() => {
    const existingFavicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const originalHref = existingFavicon?.getAttribute("href") ?? null;
    const originalType = existingFavicon?.getAttribute("type") ?? null;
    const favicon = existingFavicon ?? document.createElement("link");

    favicon.rel = "icon";
    favicon.type = "image/jpeg";
    favicon.href = polarBear;
    if (!existingFavicon) document.head.appendChild(favicon);

    return () => {
      if (!existingFavicon) {
        favicon.remove();
        return;
      }

      if (originalHref === null) favicon.removeAttribute("href");
      else favicon.setAttribute("href", originalHref);
      if (originalType === null) favicon.removeAttribute("type");
      else favicon.setAttribute("type", originalType);
    };
  }, []);

  return (
    <div className="min-h-screen bg-canvas">
      <title>{`OFS – Page not found`}</title>
      <SiteHeader />
      <main className="mx-auto flex max-w-xl flex-col items-center px-4 py-20 text-center">
        <p className="text-sm font-bold uppercase tracking-[0.16em] text-muted">Error 404</p>
        <h1 className="mt-3 text-4xl font-extrabold tracking-tight text-ink">Page not found</h1>
        <p className="mt-4 text-base text-muted">
          We couldn't find the page you were looking for. It may have moved, or the link may be wrong.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link to="/" className="rounded-full bg-ink px-6 py-3 text-sm font-bold text-white hover:opacity-90">
            Go to the home page
          </Link>
          <Link to="/inventory" className="rounded-full border border-border bg-white px-6 py-3 text-sm font-bold text-ink hover:bg-accent-soft">
            Browse groceries
          </Link>
        </div>
      </main>
    </div>
  );
}

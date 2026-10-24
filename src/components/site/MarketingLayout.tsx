import type { ReactNode } from "react";
import { SiteHeader } from "./SiteHeader";
import { SiteFooter } from "./SiteFooter";

export function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}

export function PageIntro({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <section className="mx-auto max-w-4xl px-6 pb-12 pt-20 text-center">
      <div className="rise text-sm text-muted-foreground">{eyebrow}</div>
      <h1 className="rise mt-4 text-5xl font-semibold md:text-6xl" style={{ animationDelay: "80ms" }}>{title}</h1>
      {children && <p className="rise mx-auto mt-6 max-w-2xl text-lg text-muted-foreground" style={{ animationDelay: "160ms" }}>{children}</p>}
    </section>
  );
}

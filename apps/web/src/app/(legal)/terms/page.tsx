import type { Metadata } from "next";
import Link from "next/link";
import { TERMS_OF_SERVICE } from "@/content/legal";

export const metadata: Metadata = {
  title: `${TERMS_OF_SERVICE.title} | AutoPoster FB`,
  description: TERMS_OF_SERVICE.description,
  robots: { index: true, follow: true },
};

export default function TermsPage() {
  return (
    <article className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">{TERMS_OF_SERVICE.title}</h1>
        <p className="text-sm text-muted-foreground">
          Versi {TERMS_OF_SERVICE.version} · Berlaku efektif {TERMS_OF_SERVICE.effectiveDateLabel}
        </p>
      </header>
      <div className="space-y-6">
        {TERMS_OF_SERVICE.sections.map((section) => (
          <section key={section.heading} className="space-y-3">
            <h2 className="text-xl font-semibold">{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph} className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        Lihat juga{" "}
        <Link href="/privacy" className="text-primary underline-offset-4 hover:underline">
          Kebijakan Privasi
        </Link>
        .
      </p>
    </article>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { PRIVACY_POLICY } from "@/content/legal";

export const metadata: Metadata = {
  title: `${PRIVACY_POLICY.title} | AutoPoster FB`,
  description: PRIVACY_POLICY.description,
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return (
    <article className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">{PRIVACY_POLICY.title}</h1>
        <p className="text-sm text-muted-foreground">
          Versi {PRIVACY_POLICY.version} · Berlaku efektif {PRIVACY_POLICY.effectiveDateLabel}
        </p>
      </header>
      <div className="space-y-6">
        {PRIVACY_POLICY.sections.map((section) => (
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
        <Link href="/terms" className="text-primary underline-offset-4 hover:underline">
          Syarat Layanan
        </Link>
        .
      </p>
    </article>
  );
}

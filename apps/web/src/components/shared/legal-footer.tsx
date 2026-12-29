import Link from "next/link";
import { LEGAL_ENTITY } from "@/content/legal";

export function LegalFooter({ className }: { className?: string }) {
  return (
    <footer className={className}>
      <nav
        aria-label="Tautan legal"
        className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground"
      >
        <Link href="/privacy" className="underline-offset-4 hover:text-foreground hover:underline">
          Kebijakan Privasi
        </Link>
        <Link href="/terms" className="underline-offset-4 hover:text-foreground hover:underline">
          Syarat Layanan
        </Link>
        <a
          href={`mailto:${LEGAL_ENTITY.contactEmail}`}
          className="underline-offset-4 hover:text-foreground hover:underline"
        >
          Kontak
        </a>
      </nav>
      <p className="mt-2 text-xs text-muted-foreground">
        © 2026 {LEGAL_ENTITY.productName}
      </p>
    </footer>
  );
}

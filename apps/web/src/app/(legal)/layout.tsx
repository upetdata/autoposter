import Link from "next/link";
import { LegalFooter } from "@/components/shared/legal-footer";
import { LEGAL_ENTITY } from "@/content/legal";

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 py-4">
          <Link href="/" className="font-semibold text-foreground">
            {LEGAL_ENTITY.productName}
          </Link>
          <nav aria-label="Navigasi legal" className="flex items-center gap-4 text-sm">
            <Link href="/privacy" className="text-muted-foreground hover:text-foreground">
              Kebijakan Privasi
            </Link>
            <Link href="/terms" className="text-muted-foreground hover:text-foreground">
              Syarat Layanan
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:py-14">{children}</main>
      <LegalFooter className="mx-auto w-full max-w-3xl border-t border-border px-4 py-6" />
    </div>
  );
}

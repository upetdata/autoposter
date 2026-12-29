import { LegalFooter } from "@/components/shared/legal-footer";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-muted/30 px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-border bg-background p-6 shadow-sm sm:p-8">
        {children}
      </div>
      <LegalFooter className="w-full max-w-md" />
    </main>
  );
}

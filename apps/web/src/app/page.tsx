import { LegalFooter } from "@/components/shared/legal-footer";

export default function Page() {
  return (
    <div className="flex min-h-screen flex-col">
      <div className="flex-1 p-8">
        <h1 className="text-2xl font-semibold">AutoPoster FB</h1>
      </div>
      <LegalFooter className="border-t border-border px-8 py-6" />
    </div>
  );
}

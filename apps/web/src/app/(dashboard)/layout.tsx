import { redirect } from "next/navigation";
import { VerifyEmailBanner } from "@/components/shared/verify-email-banner";
import { getSession } from "@/server/auth/guards";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login");

  return (
    <div className="dashboard-layout flex min-h-screen">
      <main className="flex-1 p-4 sm:p-8">
        {!session.user.emailVerified ? <VerifyEmailBanner email={session.user.email} /> : null}
        {children}
      </main>
    </div>
  );
}

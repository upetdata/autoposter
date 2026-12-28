import { redirect } from "next/navigation";
import { VerifyEmailPanel } from "@/features/auth/verify-email-panel";

type VerifyEmailPageProps = {
  searchParams: Promise<{
    status?: string | string[];
    error?: string | string[];
    email?: string | string[];
    token?: string | string[];
  }>;
};

export default async function VerifyEmailPage({ searchParams }: VerifyEmailPageProps) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : undefined;
  if (token) {
    redirect(
      `/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(
        "/verify-email?status=success",
      )}`,
    );
  }
  const status = typeof params.status === "string" ? params.status : undefined;
  const error = typeof params.error === "string" ? params.error : undefined;
  const email = typeof params.email === "string" ? params.email : undefined;
  return <VerifyEmailPanel status={status} error={error} initialEmail={email} />;
}

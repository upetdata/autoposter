import { RegisterForm } from "@/features/auth/register-form";
import { safeRedirectPath } from "@/features/auth/redirect";

type RegisterPageProps = {
  searchParams: Promise<{ next?: string | string[] }>;
};

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const params = await searchParams;
  const rawNext = typeof params.next === "string" ? params.next : undefined;
  const next = rawNext ? safeRedirectPath(rawNext, "/dashboard") : undefined;
  return <RegisterForm next={next} />;
}

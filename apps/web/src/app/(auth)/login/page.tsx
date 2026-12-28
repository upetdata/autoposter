import { LoginForm } from "@/features/auth/login-form";

type LoginPageProps = {
  searchParams: Promise<{ next?: string | string[]; reset?: string | string[] }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const notice =
    params.reset === "1"
      ? "Password berhasil diubah. Silakan masuk dengan password baru."
      : undefined;
  return <LoginForm next={next} notice={notice} />;
}

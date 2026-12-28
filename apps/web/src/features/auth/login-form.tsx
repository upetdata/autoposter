"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { signIn } from "@/lib/auth-client";
import { loginErrorMessage } from "./auth-message";
import { safeRedirectPath } from "./redirect";
import { loginSchema, type LoginInput } from "./schemas";

export function LoginForm({ next, notice }: { next?: string; notice?: string }) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  async function onSubmit(values: LoginInput) {
    setFormError(null);
    try {
      const { error } = await signIn.email({
        email: values.email.trim().toLowerCase(),
        password: values.password,
      });
      if (error) {
        setFormError(loginErrorMessage(error));
        return;
      }
      router.replace(safeRedirectPath(next));
      router.refresh();
    } catch {
      setFormError("Terjadi kesalahan jaringan. Coba lagi.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Masuk ke AutoPoster FB</h1>
        <p className="text-sm text-muted-foreground">Kelola jadwal konten Halaman Facebook kamu.</p>
      </div>
      {notice ? (
        <p role="status" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">
          {notice}
        </p>
      ) : null}
      {formError ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      ) : null}
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl>
                  <Input type="email" autoComplete="email" placeholder="nama@usaha.id" {...field} />
                </FormControl>
                <FormMessage role="alert" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <div className="flex items-center justify-between gap-2">
                  <FormLabel>Password</FormLabel>
                  <a href="/forgot-password" className="text-xs text-primary underline-offset-4 hover:underline">
                    Lupa password?
                  </a>
                </div>
                <FormControl>
                  <Input type="password" autoComplete="current-password" {...field} />
                </FormControl>
                <FormMessage role="alert" />
              </FormItem>
            )}
          />
          <Button type="submit" className="w-full" disabled={isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting ? "Memproses..." : "Masuk"}
          </Button>
        </form>
      </Form>
      <p className="text-center text-sm text-muted-foreground">
        Belum punya akun?{" "}
        <a
          href={`/register${next ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="text-primary underline-offset-4 hover:underline"
        >
          Daftar
        </a>
      </p>
    </div>
  );
}

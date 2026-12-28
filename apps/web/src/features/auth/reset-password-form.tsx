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
import { resetPassword } from "@/lib/auth-client";
import { resetPasswordErrorMessage } from "./auth-message";
import { resetPasswordSchema, type ResetPasswordInput } from "./schemas";

export function ResetPasswordForm({ token }: { token?: string }) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  if (!token) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">Tautan reset tidak valid</h1>
        <p role="alert" className="text-sm text-muted-foreground">
          Tautan reset password tidak lengkap atau sudah kedaluwarsa.
        </p>
        <Button asChild className="w-full">
          <a href="/forgot-password">Minta tautan baru</a>
        </Button>
      </div>
    );
  }

  async function onSubmit(values: ResetPasswordInput) {
    setFormError(null);
    try {
      const { error } = await resetPassword({
        newPassword: values.password,
        token: token as string,
      });
      if (error) {
        setFormError(resetPasswordErrorMessage(error));
        return;
      }
      router.replace("/login?reset=1");
      router.refresh();
    } catch {
      setFormError("Terjadi kesalahan jaringan. Coba lagi.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Buat password baru</h1>
        <p className="text-sm text-muted-foreground">
          Setelah password diubah, semua sesi di perangkat lain akan dicabut.
        </p>
      </div>
      {formError ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      ) : null}
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Password baru</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="new-password" {...field} />
                </FormControl>
                <p className="text-xs text-muted-foreground">
                  Minimal 8 karakter, mengandung huruf dan angka.
                </p>
                <FormMessage role="alert" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="confirmPassword"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Konfirmasi password baru</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="new-password" {...field} />
                </FormControl>
                <FormMessage role="alert" />
              </FormItem>
            )}
          />
          <Button type="submit" className="w-full" disabled={isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting ? "Menyimpan..." : "Simpan password baru"}
          </Button>
        </form>
      </Form>
    </div>
  );
}

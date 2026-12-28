"use client";

import { zodResolver } from "@hookform/resolvers/zod";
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
import { requestPasswordReset } from "@/lib/auth-client";
import { forgotPasswordErrorMessage } from "./auth-message";
import { forgotPasswordSchema, type ForgotPasswordInput } from "./schemas";

const GENERIC_SENT_MESSAGE = "Jika email terdaftar, tautan reset password telah dikirim.";

export function ForgotPasswordForm() {
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  async function onSubmit(values: ForgotPasswordInput) {
    setFormError(null);
    try {
      const { error } = await requestPasswordReset({
        email: values.email.trim().toLowerCase(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) {
        const message = forgotPasswordErrorMessage(error);
        if (message) {
          setFormError(message);
          return;
        }
      }
      setSubmitted(true);
    } catch {
      setSubmitted(true);
    }
  }

  if (submitted) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">Cek email kamu</h1>
        <p role="status" className="text-sm text-muted-foreground">
          {GENERIC_SENT_MESSAGE} Tautan berlaku 30 menit dan hanya bisa dipakai sekali.
        </p>
        <Button asChild variant="outline" className="w-full">
          <a href="/login">Kembali ke login</a>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Lupa password</h1>
        <p className="text-sm text-muted-foreground">
          Masukkan email akun kamu, kami akan mengirim tautan untuk membuat password baru.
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
          <Button type="submit" className="w-full" disabled={isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting ? "Mengirim..." : "Kirim tautan reset"}
          </Button>
        </form>
      </Form>
      <p className="text-center text-sm text-muted-foreground">
        Ingat password?{" "}
        <a href="/login" className="text-primary underline-offset-4 hover:underline">
          Masuk
        </a>
      </p>
    </div>
  );
}

"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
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
import { sendVerificationEmail, useSession } from "@/lib/auth-client";
import { isRateLimited } from "./auth-message";
import { resendVerificationSchema, type ResendVerificationInput } from "./schemas";

export function VerifyEmailPanel({
  status,
  error,
  initialEmail,
}: {
  status?: string;
  error?: string;
  initialEmail?: string;
}) {
  const { data: session } = useSession();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ResendVerificationInput>({
    resolver: zodResolver(resendVerificationSchema),
    defaultValues: { email: initialEmail ?? "" },
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  useEffect(() => {
    const sessionEmail = session?.user?.email;
    if (sessionEmail) form.setValue("email", sessionEmail);
  }, [session?.user?.email, form]);

  async function onSubmit(values: ResendVerificationInput) {
    setFeedback(null);
    setFormError(null);
    try {
      const { error: sendError } = await sendVerificationEmail({
        email: values.email.trim().toLowerCase(),
        callbackURL: "/verify-email?status=success",
      });
      if (sendError) {
        if (isRateLimited(sendError)) {
          setFormError("Terlalu banyak permintaan. Coba lagi nanti.");
          return;
        }
      }
      setFeedback("Jika email belum terverifikasi, tautan verifikasi telah dikirim. Cek inbox kamu.");
    } catch {
      setFeedback("Jika email belum terverifikasi, tautan verifikasi telah dikirim. Cek inbox kamu.");
    }
  }

  const verified = status === "success";
  const failed = Boolean(error) && !verified;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Verifikasi email</h1>
        {verified ? (
          <p role="status" className="text-sm text-muted-foreground">
            Email kamu berhasil diverifikasi. Sekarang kamu bisa menghubungkan akun Meta dan Halaman Facebook.
          </p>
        ) : failed ? (
          <p role="alert" className="text-sm text-destructive">
            Tautan verifikasi tidak valid atau sudah kedaluwarsa. Minta tautan baru di bawah.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Buka tautan verifikasi yang kami kirim ke email kamu. Belum menerima atau tautan kedaluwarsa? Kirim ulang.
          </p>
        )}
      </div>

      {verified ? (
        <Button asChild className="w-full">
          <a href="/dashboard">Ke dashboard</a>
        </Button>
      ) : null}

      {feedback ? (
        <p role="status" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">
          {feedback}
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
          <Button type="submit" variant={verified ? "outline" : "default"} className="w-full" disabled={isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting ? "Mengirim..." : "Kirim ulang email verifikasi"}
          </Button>
        </form>
      </Form>

      <p className="text-center text-sm text-muted-foreground">
        <a href="/login" className="text-primary underline-offset-4 hover:underline">
          Kembali ke login
        </a>
      </p>
    </div>
  );
}

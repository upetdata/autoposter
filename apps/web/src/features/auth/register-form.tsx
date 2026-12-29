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
import { registerUser } from "@/server/actions/register";
import { registerSchema, type RegisterInput } from "./schemas";

export function RegisterForm({ next }: { next?: string }) {
  const [formError, setFormError] = useState<string | null>(null);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const form = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
      acceptedTerms: false,
    },
    mode: "onSubmit",
  });
  const { isSubmitting, errors } = form.formState;

  async function onSubmit(values: RegisterInput) {
    setFormError(null);
    const email = values.email.trim().toLowerCase();
    try {
      const result = await registerUser({
        name: values.name.trim(),
        email,
        password: values.password,
        acceptedTerms: values.acceptedTerms,
      });
      if (!result.ok) {
        if (result.error.code === "CONFLICT") {
          setFormError("Email sudah terdaftar. Silakan masuk atau reset password.");
        } else if (result.error.code === "RATE_LIMITED") {
          setFormError("Terlalu banyak permintaan. Coba lagi nanti.");
        } else if (result.error.code === "VALIDATION_ERROR") {
          setFormError("Pendaftaran gagal. Periksa kembali data kamu lalu coba lagi.");
        } else {
          setFormError("Pendaftaran gagal. Periksa kembali data kamu lalu coba lagi.");
        }
        return;
      }
      setRegisteredEmail(result.data.email);
    } catch {
      setFormError("Terjadi kesalahan jaringan. Coba lagi.");
    }
  }

  if (registeredEmail) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">Cek email untuk verifikasi</h1>
        <p role="status" className="text-sm text-muted-foreground">
          Kami sudah mengirim tautan verifikasi ke <strong>{registeredEmail}</strong>. Buka tautan itu
          untuk memverifikasi email sebelum menghubungkan Facebook.
        </p>
        <p className="text-sm text-muted-foreground">
          Tidak menerima email?{" "}
          <a href="/verify-email" className="text-primary underline-offset-4 hover:underline">
            Kirim ulang tautan verifikasi
          </a>
          .
        </p>
        <Button asChild variant="outline" className="w-full">
          <a href={next ?? "/dashboard"}>{next ? "Lanjutkan" : "Lanjut ke dashboard"}</a>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Daftar akun</h1>
        <p className="text-sm text-muted-foreground">Mulai otomatiskan posting Halaman Facebook kamu.</p>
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
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Nama</FormLabel>
                <FormControl>
                  <Input type="text" autoComplete="name" placeholder="Nama kamu" {...field} />
                </FormControl>
                <FormMessage role="alert" />
              </FormItem>
            )}
          />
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
                <FormLabel>Password</FormLabel>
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
                <FormLabel>Konfirmasi password</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="new-password" {...field} />
                </FormControl>
                <FormMessage role="alert" />
              </FormItem>
            )}
          />
          <div className="space-y-2">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                {...form.register("acceptedTerms")}
                aria-invalid={Boolean(errors.acceptedTerms)}
                aria-describedby={errors.acceptedTerms ? "acceptedTerms-error" : undefined}
                className="mt-1 size-4 rounded border border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <span>
                Saya telah membaca dan menyetujui{" "}
                <a
                  href="/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  Syarat Layanan
                </a>{" "}
                dan{" "}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  Kebijakan Privasi
                </a>
              </span>
            </label>
            {errors.acceptedTerms ? (
              <p id="acceptedTerms-error" role="alert" className="text-sm font-medium text-destructive">
                {errors.acceptedTerms.message}
              </p>
            ) : null}
          </div>
          <Button type="submit" className="w-full" disabled={isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting ? "Mendaftar..." : "Daftar"}
          </Button>
        </form>
      </Form>
      <p className="text-center text-sm text-muted-foreground">
        Sudah punya akun?{" "}
        <a
          href={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="text-primary underline-offset-4 hover:underline"
        >
          Masuk
        </a>
      </p>
    </div>
  );
}

"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { isRateLimited } from "@/features/auth/auth-message";
import { sendVerificationEmail } from "@/lib/auth-client";

type BannerState = "idle" | "sending" | "sent" | "error";

export function VerifyEmailBanner({ email }: { email: string }) {
  const [state, setState] = useState<BannerState>("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function resend() {
    setState("sending");
    setMessage(null);
    try {
      const { error } = await sendVerificationEmail({
        email,
        callbackURL: "/verify-email?status=success",
      });
      if (error && isRateLimited(error)) {
        setState("error");
        setMessage("Terlalu banyak permintaan. Coba lagi nanti.");
        return;
      }
      setState("sent");
      setMessage("Email verifikasi terkirim. Cek inbox kamu.");
    } catch {
      setState("error");
      setMessage("Gagal mengirim email. Coba lagi nanti.");
    }
  }

  return (
    <div
      role="region"
      aria-label="Pengingat verifikasi email"
      className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="font-medium">Verifikasi email kamu</p>
          <p>
            Koneksi Meta membutuhkan email terverifikasi. Cek inbox <strong>{email}</strong>.
          </p>
          {message ? (
            <p role="status" aria-live="polite" className="text-xs">
              {message}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={resend}
          disabled={state === "sending"}
          aria-busy={state === "sending"}
        >
          {state === "sending" ? "Mengirim..." : "Kirim ulang verifikasi"}
        </Button>
      </div>
    </div>
  );
}

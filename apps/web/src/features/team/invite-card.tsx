"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast, Toaster } from "sonner";
import type { WorkspaceRole } from "@autoposter/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isRateLimited } from "@/features/auth/auth-message";
import { sendVerificationEmail, signOut } from "@/lib/auth-client";
import { acceptInvitation } from "@/server/actions/team";
import { ROLE_LABELS, type InvitationViewState } from "./team-utils";

export interface InviteCardProps {
  token: string;
  state: InvitationViewState;
  workspaceName?: string | null;
  inviterName?: string | null;
  role?: WorkspaceRole | null;
  invitedEmail?: string | null;
  sessionEmail: string;
  expiresAtLabel?: string | null;
  loginHref: string;
}

const ALERT_CLASS =
  "rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive";
const INFO_CLASS = "rounded-md border border-border bg-muted px-3 py-2 text-sm";

export function InviteCard({
  token,
  state,
  workspaceName,
  inviterName,
  role,
  invitedEmail,
  sessionEmail,
  expiresAtLabel,
  loginHref,
}: InviteCardProps) {
  const router = useRouter();
  const [busy, setBusy] = useState<"accept" | "resend" | "signout" | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function accept() {
    setBusy("accept");
    setFeedback(null);
    try {
      const result = await acceptInvitation({ token });
      if (!result.ok) {
        toast.error(result.error.message);
        setFeedback(result.error.message);
        return;
      }
      const secure = window.location.protocol === "https:" ? "; secure" : "";
      document.cookie = `autoposter.workspace=${result.data.workspaceId}; path=/; max-age=2592000; samesite=lax${secure}`;
      toast.success(`Kamu bergabung ke ${result.data.workspaceName}.`);
      router.push("/dashboard");
      router.refresh();
    } catch {
      toast.error("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setBusy(null);
    }
  }

  async function resendVerification() {
    setBusy("resend");
    setFeedback(null);
    try {
      const { error } = await sendVerificationEmail({
        email: sessionEmail,
        callbackURL: "/verify-email?status=success",
      });
      if (error && isRateLimited(error)) {
        toast.error("Terlalu banyak permintaan. Coba lagi nanti.");
        return;
      }
      toast.success("Email verifikasi terkirim. Cek inbox kamu.");
      setFeedback('Email verifikasi terkirim. Setelah verifikasi, klik "Muat ulang status".');
    } catch {
      toast.error("Gagal mengirim email verifikasi. Coba lagi nanti.");
    } finally {
      setBusy(null);
    }
  }

  async function switchAccount() {
    setBusy("signout");
    try {
      await signOut();
    } catch {
      // Tetap arahkan ke login; sesi bisa dihapus manual jika sign out gagal.
    }
    router.push(loginHref);
    router.refresh();
    setBusy(null);
  }

  return (
    <div className="space-y-6">
      <Toaster position="top-right" richColors />
      <div className="space-y-1">
        {workspaceName ? (
          <>
            <p className="text-sm text-muted-foreground">Kamu diundang bergabung ke workspace</p>
            <h1 className="text-xl font-semibold">{workspaceName}</h1>
            {inviterName ? (
              <p className="text-sm text-muted-foreground">Diundang oleh {inviterName}</p>
            ) : null}
          </>
        ) : (
          <h1 className="text-xl font-semibold">Undangan workspace</h1>
        )}
      </div>

      {state === "ready" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>Peran:</span>
            <Badge variant="secondary">{role ? ROLE_LABELS[role] : "-"}</Badge>
          </div>
          {expiresAtLabel ? (
            <p className="text-xs text-muted-foreground">Tautan berlaku hingga {expiresAtLabel}.</p>
          ) : null}
          <p className="text-xs text-muted-foreground">Masuk sebagai {sessionEmail}.</p>
          {feedback ? (
            <p role="alert" className={ALERT_CLASS}>
              {feedback}
            </p>
          ) : null}
          <Button
            type="button"
            className="w-full"
            onClick={accept}
            disabled={busy !== null}
            aria-busy={busy === "accept"}
          >
            {busy === "accept" ? "Menerima..." : "Terima undangan"}
          </Button>
        </div>
      ) : null}

      {state === "email_unverified" ? (
        <div className="space-y-4">
          <p role="status" className={INFO_CLASS}>
            Verifikasi email <strong>{sessionEmail}</strong> terlebih dahulu sebelum menerima undangan.
            Buka tautan verifikasi di inbox kamu.
          </p>
          {feedback ? (
            <p role="status" className={INFO_CLASS}>
              {feedback}
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              onClick={resendVerification}
              disabled={busy !== null}
              aria-busy={busy === "resend"}
            >
              {busy === "resend" ? "Mengirim..." : "Kirim ulang email verifikasi"}
            </Button>
            <Button type="button" variant="outline" onClick={() => router.refresh()}>
              Muat ulang status
            </Button>
          </div>
        </div>
      ) : null}

      {state === "email_mismatch" ? (
        <div className="space-y-4">
          <p role="alert" className={ALERT_CLASS}>
            Undangan ini ditujukan untuk <strong>{invitedEmail}</strong>, sedangkan kamu masuk sebagai{" "}
            <strong>{sessionEmail}</strong>. Keluar lalu masuk dengan akun yang diundang.
          </p>
          <Button
            type="button"
            className="w-full"
            variant="outline"
            onClick={switchAccount}
            disabled={busy !== null}
            aria-busy={busy === "signout"}
          >
            {busy === "signout" ? "Keluar..." : "Keluar & ganti akun"}
          </Button>
        </div>
      ) : null}

      {state === "invalid" ? (
        <div className="space-y-4">
          <p role="alert" className={ALERT_CLASS}>
            Undangan tidak ditemukan atau tautan tidak valid. Minta Owner atau Admin workspace mengirim
            ulang undangan.
          </p>
          <Button asChild variant="outline" className="w-full">
            <a href="/dashboard">Ke dashboard</a>
          </Button>
        </div>
      ) : null}

      {state === "revoked" ? (
        <div className="space-y-4">
          <p role="alert" className={ALERT_CLASS}>
            Undangan ini sudah dibatalkan oleh Owner atau Admin workspace.
          </p>
          <Button asChild variant="outline" className="w-full">
            <a href="/dashboard">Ke dashboard</a>
          </Button>
        </div>
      ) : null}

      {state === "accepted" ? (
        <div className="space-y-4">
          <p role="alert" className={ALERT_CLASS}>
            Undangan ini sudah pernah diterima dan tidak bisa dipakai lagi.
          </p>
          <Button asChild variant="outline" className="w-full">
            <a href="/dashboard">Ke dashboard</a>
          </Button>
        </div>
      ) : null}

      {state === "expired" ? (
        <div className="space-y-4">
          <p role="alert" className={ALERT_CLASS}>
            Undangan ini sudah kedaluwarsa. Minta Owner atau Admin workspace mengirim ulang undangan.
          </p>
          <Button asChild variant="outline" className="w-full">
            <a href="/dashboard">Ke dashboard</a>
          </Button>
        </div>
      ) : null}

      {state === "email_mismatch" || state === "email_unverified" || state === "ready" ? (
        <p className="text-center text-xs text-muted-foreground">
          Bukan akun yang tepat?{" "}
          <button
            type="button"
            onClick={switchAccount}
            disabled={busy !== null}
            className="text-primary underline-offset-4 hover:underline disabled:opacity-50"
          >
            Keluar
          </button>
        </p>
      ) : null}
    </div>
  );
}

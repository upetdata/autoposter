"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { deleteAccountSchema, type DeleteAccountInput } from "@autoposter/core";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { signOut } from "@/lib/auth-client";
import { requestAccountDeletion } from "@/server/actions/account";

const IMPACTS = [
  "Workspace beserta seluruh data di dalamnya dihapus dan tidak dapat diakses lagi.",
  "Semua jadwal aktif dibatalkan dan job antreannya dihapus.",
  "Token akun Meta dan Halaman Facebook dicabut dan dihapus.",
  "Media ditandai untuk dihapus permanen maksimal 30 hari.",
  "Nama, email, dan gambar profil dianonimkan, lalu kamu tidak dapat login lagi.",
];

export function DeleteAccountDialog({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const form = useForm<DeleteAccountInput>({
    resolver: zodResolver(deleteAccountSchema),
    defaultValues: { password: "" },
    mode: "onSubmit",
  });

  function handleOpenChange(nextOpen: boolean) {
    if (busy) return;
    setOpen(nextOpen);
    if (!nextOpen) {
      setServerError(null);
      form.reset({ password: "" });
    }
  }

  async function onSubmit(values: DeleteAccountInput) {
    setServerError(null);
    setBusy(true);
    try {
      const result = await requestAccountDeletion(values);
      if (!result.ok) {
        setServerError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      toast.success("Akun berhasil dihapus.");
      setOpen(false);
      try {
        await signOut();
      } catch {
        // Sesi sudah dihapus di server; cookie akan kedaluwarsa/terhapus saat redirect.
      }
      window.location.assign("/login");
    } catch {
      const message = "Terjadi kesalahan jaringan. Coba lagi.";
      setServerError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="destructive">
          Hapus akun
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Hapus akun?</DialogTitle>
          <DialogDescription>
            Tindakan ini permanen dan tidak dapat dibatalkan. Akun {email} akan dihapus.
          </DialogDescription>
        </DialogHeader>

        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {IMPACTS.map((impact) => (
            <li key={impact}>{impact}</li>
          ))}
        </ul>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Konfirmasi password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="current-password"
                      placeholder="Masukkan password akun kamu"
                      disabled={busy}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage role="alert" />
                </FormItem>
              )}
            />
            {serverError ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {serverError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleOpenChange(false)}
                disabled={busy}
              >
                Batal
              </Button>
              <Button type="submit" variant="destructive" disabled={busy} aria-busy={busy}>
                {busy ? "Menghapus..." : "Ya, hapus akun saya"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

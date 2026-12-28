"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast, Toaster } from "sonner";
import {
  MAX_WORKSPACE_SEATS,
  can,
  inviteMemberSchema,
  type ActionResult,
  type InviteMemberInput,
  type WorkspaceRole,
} from "@autoposter/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import {
  changeMemberRole,
  inviteMember,
  removeMember,
  resendInvitation,
  revokeInvitation,
} from "@/server/actions/team";
import {
  INVITABLE_ROLES,
  ROLE_LABELS,
  canRemoveMember,
  roleOptions,
  type PendingInvitationView,
  type TeamActor,
  type TeamMemberView,
} from "./team-utils";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export interface TeamClientProps {
  workspaceName: string;
  actor: TeamActor;
  members: TeamMemberView[];
  invitations: PendingInvitationView[];
}

export function TeamClient({ workspaceName, actor, members, invitations }: TeamClientProps) {
  const router = useRouter();
  const canManage = can(actor.role, "member.manage");
  const seatsUsed = members.length + invitations.length;
  const seatsFull = seatsUsed >= MAX_WORKSPACE_SEATS;
  const remainingSeats = Math.max(0, MAX_WORKSPACE_SEATS - seatsUsed);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [transferTarget, setTransferTarget] = useState<TeamMemberView | null>(null);
  const [removeTarget, setRemoveTarget] = useState<TeamMemberView | null>(null);

  const form = useForm<InviteMemberInput>({
    resolver: zodResolver(inviteMemberSchema),
    defaultValues: { email: "", role: "EDITOR" },
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  async function run(
    key: string,
    action: () => Promise<ActionResult<unknown>>,
    successMessage: string,
  ): Promise<boolean> {
    setBusyKey(key);
    try {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error.message);
        return false;
      }
      toast.success(successMessage);
      router.refresh();
      return true;
    } catch {
      toast.error("Terjadi kesalahan jaringan. Coba lagi.");
      return false;
    } finally {
      setBusyKey(null);
    }
  }

  async function onInvite(values: InviteMemberInput) {
    if (!canManage || seatsFull) return;
    try {
      const result = await inviteMember(values);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(`Undangan terkirim ke ${result.data.email}.`);
      form.reset({ email: "", role: values.role });
      router.refresh();
    } catch {
      toast.error("Terjadi kesalahan jaringan. Coba lagi.");
    }
  }

  function handleRoleSelect(member: TeamMemberView, nextRole: WorkspaceRole) {
    if (nextRole === member.role) return;
    if (nextRole === "OWNER") {
      setTransferTarget(member);
      return;
    }
    void run(
      `role-${member.id}`,
      () => changeMemberRole({ memberId: member.id, role: nextRole }),
      `Peran ${member.name} diperbarui.`,
    );
  }

  async function confirmTransfer() {
    const target = transferTarget;
    if (!target) return;
    const ok = await run(
      `transfer-${target.id}`,
      () => changeMemberRole({ memberId: target.id, role: "OWNER" }),
      `Kepemilikan workspace ditransfer ke ${target.name}.`,
    );
    if (ok) setTransferTarget(null);
  }

  async function confirmRemove() {
    const target = removeTarget;
    if (!target) return;
    const ok = await run(
      `remove-${target.id}`,
      () => removeMember({ memberId: target.id }),
      `${target.name} dikeluarkan dari workspace.`,
    );
    if (ok) setRemoveTarget(null);
  }

  const isBusy = busyKey !== null;

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <Toaster position="top-right" richColors />

      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Tim</h1>
        <p className="text-sm text-muted-foreground">
          Kelola anggota dan undangan workspace {workspaceName}.
        </p>
      </header>

      <section
        aria-labelledby="seats-heading"
        className="space-y-2 rounded-xl border border-border bg-card p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="seats-heading" className="text-sm font-medium">
            Kursi terpakai
          </h2>
          <p className="text-sm text-muted-foreground">
            {seatsUsed}/{MAX_WORKSPACE_SEATS} terpakai · sisa {remainingSeats}
          </p>
        </div>
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Kursi workspace terpakai"
          aria-valuemin={0}
          aria-valuemax={MAX_WORKSPACE_SEATS}
          aria-valuenow={seatsUsed}
        >
          <div
            className="h-full bg-primary transition-all"
            style={{ width: `${Math.min(100, (seatsUsed / MAX_WORKSPACE_SEATS) * 100)}%` }}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Anggota aktif dan undangan PENDING sama-sama memakai kursi.
        </p>
      </section>

      {!canManage ? (
        <p role="note" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">
          Kamu dapat melihat daftar anggota. Hanya Owner atau Admin yang dapat mengundang, mengubah
          peran, atau mengeluarkan anggota.
        </p>
      ) : null}

      {canManage ? (
        <section aria-labelledby="invite-heading" className="space-y-4">
          <div className="space-y-1">
            <h2 id="invite-heading" className="text-lg font-medium">
              Undang anggota
            </h2>
            <p className="text-sm text-muted-foreground">
              Kirim undangan lewat email. Tautan undangan berlaku 7 hari.
            </p>
          </div>
          {seatsFull ? (
            <p role="status" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">
              Kursi penuh ({MAX_WORKSPACE_SEATS}/{MAX_WORKSPACE_SEATS}). Cabut undangan atau keluarkan
              anggota untuk menambah orang baru.
            </p>
          ) : null}
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onInvite)}
              className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-[1fr_11rem_auto] sm:items-start sm:p-5"
              noValidate
            >
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Email</FormLabel>
                    <FormControl>
                      <Input
                        type="email"
                        autoComplete="off"
                        placeholder="rekan@usaha.id"
                        disabled={seatsFull || isSubmitting}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage role="alert" />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="role"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Peran</FormLabel>
                    <FormControl>
                      <select {...field} disabled={seatsFull || isSubmitting} className={SELECT_CLASS}>
                        {INVITABLE_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABELS[role]}
                          </option>
                        ))}
                      </select>
                    </FormControl>
                    <FormMessage role="alert" />
                  </FormItem>
                )}
              />
              <div className="sm:pt-6">
                <Button
                  type="submit"
                  className="w-full sm:w-auto"
                  disabled={seatsFull || isSubmitting}
                  aria-busy={isSubmitting}
                >
                  {isSubmitting ? "Mengirim..." : "Kirim undangan"}
                </Button>
              </div>
            </form>
          </Form>
        </section>
      ) : null}

      <section aria-labelledby="members-heading" className="space-y-4">
        <h2 id="members-heading" className="text-lg font-medium">
          Anggota ({members.length})
        </h2>
        <ul className="space-y-3">
          {members.map((member) => {
            const options = roleOptions(actor, member);
            return (
              <li
                key={member.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <p className="truncate font-medium">
                    {member.name}
                    {member.userId === actor.userId ? (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">(Kamu)</span>
                    ) : null}
                  </p>
                  <p className="truncate text-sm text-muted-foreground">{member.email}</p>
                  <p className="text-xs text-muted-foreground">Bergabung {member.joinedAtLabel}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {options.length > 0 ? (
                    <select
                      aria-label={`Peran ${member.name}`}
                      value={member.role}
                      onChange={(event) =>
                        handleRoleSelect(member, event.target.value as WorkspaceRole)
                      }
                      disabled={isBusy}
                      className="h-8 w-auto rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {options.map((role) => (
                        <option key={role} value={role}>
                          {role === "OWNER" && member.role !== "OWNER"
                            ? "Owner (transfer)"
                            : ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Badge variant={member.role === "OWNER" ? "default" : "secondary"}>
                      {ROLE_LABELS[member.role]}
                    </Badge>
                  )}
                  {canRemoveMember(actor, member) ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setRemoveTarget(member)}
                      disabled={isBusy}
                    >
                      Keluarkan
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        {members.length <= 1 ? (
          <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            Belum ada anggota lain di workspace ini.
          </p>
        ) : null}
      </section>

      <section aria-labelledby="invitations-heading" className="space-y-4">
        <h2 id="invitations-heading" className="text-lg font-medium">
          Undangan tertunda ({invitations.length})
        </h2>
        {invitations.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            Tidak ada undangan aktif.
          </p>
        ) : (
          <ul className="space-y-3">
            {invitations.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-col gap-3 rounded-xl border border-dashed border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <p className="truncate font-medium">{invitation.email}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant="secondary">{ROLE_LABELS[invitation.role]}</Badge>
                    <span className={invitation.expired ? "text-destructive" : undefined}>
                      {invitation.expired
                        ? "Sudah kedaluwarsa"
                        : `Berlaku hingga ${invitation.expiresAtLabel}`}
                    </span>
                  </div>
                </div>
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      aria-busy={busyKey === `resend-${invitation.id}`}
                      onClick={() =>
                        void run(
                          `resend-${invitation.id}`,
                          () => resendInvitation({ invitationId: invitation.id }),
                          `Undangan dikirim ulang ke ${invitation.email}.`,
                        )
                      }
                    >
                      {busyKey === `resend-${invitation.id}` ? "Mengirim..." : "Kirim ulang"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isBusy}
                      aria-busy={busyKey === `revoke-${invitation.id}`}
                      onClick={() =>
                        void run(
                          `revoke-${invitation.id}`,
                          () => revokeInvitation({ invitationId: invitation.id }),
                          `Undangan untuk ${invitation.email} dibatalkan.`,
                        )
                      }
                    >
                      {busyKey === `revoke-${invitation.id}` ? "Membatalkan..." : "Batalkan"}
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Dialog
        open={transferTarget !== null}
        onOpenChange={(open) => {
          if (!open && !isBusy) setTransferTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Transfer kepemilikan workspace?</DialogTitle>
            <DialogDescription>
              {transferTarget?.name} akan menjadi Owner. Kamu akan diturunkan menjadi Admin dan tidak
              bisa membatalkan transfer ini sendiri.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setTransferTarget(null)}
              disabled={isBusy}
            >
              Batal
            </Button>
            <Button
              type="button"
              onClick={() => void confirmTransfer()}
              disabled={isBusy}
              aria-busy={isBusy && busyKey?.startsWith("transfer-")}
            >
              {isBusy && busyKey?.startsWith("transfer-")
                ? "Memproses..."
                : "Ya, transfer kepemilikan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !isBusy) setRemoveTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Keluarkan anggota?</DialogTitle>
            <DialogDescription>
              {removeTarget?.name} ({removeTarget?.email}) akan kehilangan akses ke workspace ini.
              Konten dan pengajuan yang pernah dibuat tetap tersimpan.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRemoveTarget(null)}
              disabled={isBusy}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void confirmRemove()}
              disabled={isBusy}
              aria-busy={isBusy && busyKey?.startsWith("remove-")}
            >
              {isBusy && busyKey?.startsWith("remove-") ? "Memproses..." : "Ya, keluarkan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

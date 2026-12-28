"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast, Toaster } from "sonner";
import {
  MAX_ACTIVE_META_ACCOUNTS,
  MAX_ACTIVE_PAGES,
  MAX_DAILY_AI_GENERATIONS,
  MAX_WORKSPACE_SEATS,
  updateNotificationPreferencesSchema,
  updateProfileSchema,
  updateWorkspaceSettingsSchema,
  type UpdateNotificationPreferencesInput,
  type UpdateProfileInput,
  type UpdateWorkspaceSettingsInput,
} from "@autoposter/core";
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
import {
  updateNotificationPreferences,
  updateProfile,
  updateWorkspaceSettings,
} from "@/server/actions/settings";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { timezoneOptions } from "./settings-utils";
import type {
  SettingsPreferences,
  SettingsQuotas,
  SettingsUser,
  SettingsWorkspace,
} from "./settings-utils";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";

function ProfileSection({ user }: { user: SettingsUser }) {
  const router = useRouter();
  const form = useForm<UpdateProfileInput>({
    resolver: zodResolver(updateProfileSchema),
    defaultValues: { name: user.name, timezone: user.timezone },
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  async function onSubmit(values: UpdateProfileInput) {
    try {
      const result = await updateProfile(values);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success("Profil diperbarui.");
      form.reset(result.data);
      router.refresh();
    } catch {
      toast.error("Terjadi kesalahan jaringan. Coba lagi.");
    }
  }

  return (
    <section aria-labelledby="profile-heading" className="space-y-4">
      <div className="space-y-1">
        <h2 id="profile-heading" className="text-lg font-medium">
          Profil
        </h2>
        <p className="text-sm text-muted-foreground">
          Nama dan zona waktu ini dipakai untuk menampilkan tanggal & waktu di dashboard dan kalender.
        </p>
      </div>
      <div className={CARD_CLASS}>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1">
              <p className="text-sm font-medium">Email</p>
              <p className="text-sm text-muted-foreground">{user.email}</p>
            </div>
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Nama</FormLabel>
                  <FormControl>
                    <Input type="text" autoComplete="name" disabled={isSubmitting} {...field} />
                  </FormControl>
                  <FormMessage role="alert" />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="timezone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Zona waktu</FormLabel>
                  <FormControl>
                    <select {...field} disabled={isSubmitting} className={SELECT_CLASS}>
                      {timezoneOptions(field.value).map((zone) => (
                        <option key={zone} value={zone}>
                          {zone}
                        </option>
                      ))}
                    </select>
                  </FormControl>
                  <FormMessage role="alert" />
                </FormItem>
              )}
            />
            <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
              {isSubmitting ? "Menyimpan..." : "Simpan profil"}
            </Button>
          </form>
        </Form>
      </div>
    </section>
  );
}

const PREFERENCE_ITEMS: Array<{
  name: keyof UpdateNotificationPreferencesInput;
  label: string;
  description: string;
}> = [
  {
    name: "emailOnPublishFailed",
    label: "Publikasi gagal",
    description: "Kirim email saat ada jadwal yang gagal terbit ke Facebook.",
  },
  {
    name: "emailOnReconnect",
    label: "Perlu reconnect Meta",
    description: "Kirim email saat akun Meta atau Halaman perlu dihubungkan ulang.",
  },
  {
    name: "emailOnApproval",
    label: "Approval konten",
    description: "Kirim email saat ada permintaan approval atau keputusan approval.",
  },
  {
    name: "emailOnInvite",
    label: "Undangan workspace",
    description: "Kirim email undangan saat kamu diundang ke workspace.",
  },
  {
    name: "emailOnProfileReminder",
    label: "Pengingat konten profil",
    description: "Kirim email pengingat untuk posting manual konten profil pribadi.",
  },
  {
    name: "dailyDigest",
    label: "Ringkasan harian",
    description: "Kirim ringkasan aktivitas workspace satu kali sehari.",
  },
];

function NotificationPreferencesSection({
  preferences,
}: {
  preferences: SettingsPreferences;
}) {
  const router = useRouter();
  const form = useForm<UpdateNotificationPreferencesInput>({
    resolver: zodResolver(updateNotificationPreferencesSchema),
    defaultValues: preferences,
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  async function onSubmit(values: UpdateNotificationPreferencesInput) {
    try {
      const result = await updateNotificationPreferences(values);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success("Preferensi notifikasi disimpan.");
      form.reset(result.data);
      router.refresh();
    } catch {
      toast.error("Terjadi kesalahan jaringan. Coba lagi.");
    }
  }

  return (
    <section aria-labelledby="notifications-heading" className="space-y-4">
      <div className="space-y-1">
        <h2 id="notifications-heading" className="text-lg font-medium">
          Preferensi Notifikasi
        </h2>
        <p className="text-sm text-muted-foreground">
          Notifikasi in-app selalu aktif. Pilih event yang juga dikirim lewat email.
        </p>
      </div>
      <div className={CARD_CLASS}>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-2">
              {PREFERENCE_ITEMS.map((item) => (
                <label
                  key={item.name}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm"
                >
                  <input
                    type="checkbox"
                    disabled={isSubmitting}
                    {...form.register(item.name)}
                    className="mt-0.5 size-4 rounded border border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <span className="space-y-0.5">
                    <span className="block font-medium">{item.label}</span>
                    <span className="block text-muted-foreground">{item.description}</span>
                  </span>
                </label>
              ))}
            </div>
            <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
              {isSubmitting ? "Menyimpan..." : "Simpan preferensi"}
            </Button>
          </form>
        </Form>
      </div>
    </section>
  );
}

function WorkspaceSection({
  workspace,
  canManage,
}: {
  workspace: SettingsWorkspace;
  canManage: boolean;
}) {
  const router = useRouter();
  const form = useForm<UpdateWorkspaceSettingsInput>({
    resolver: zodResolver(updateWorkspaceSettingsSchema),
    defaultValues: workspace,
    mode: "onSubmit",
  });
  const { isSubmitting } = form.formState;

  async function onSubmit(values: UpdateWorkspaceSettingsInput) {
    try {
      const result = await updateWorkspaceSettings(values);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success("Pengaturan workspace disimpan.");
      form.reset({
        name: result.data.name,
        timezone: result.data.timezone,
        approvalRequired: result.data.approvalRequired,
      });
      router.refresh();
    } catch {
      toast.error("Terjadi kesalahan jaringan. Coba lagi.");
    }
  }

  return (
    <section aria-labelledby="workspace-heading" className="space-y-4">
      <div className="space-y-1">
        <h2 id="workspace-heading" className="text-lg font-medium">
          Workspace
        </h2>
        <p className="text-sm text-muted-foreground">
          Perubahan zona waktu hanya memengaruhi tampilan dan batas kuota harian berikutnya; jadwal
          yang sudah tersimpan tidak berubah.
        </p>
      </div>
      {canManage ? (
        <div className={CARD_CLASS}>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Nama workspace</FormLabel>
                    <FormControl>
                      <Input type="text" disabled={isSubmitting} {...field} />
                    </FormControl>
                    <FormMessage role="alert" />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="timezone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Zona waktu workspace</FormLabel>
                    <FormControl>
                      <select {...field} disabled={isSubmitting} className={SELECT_CLASS}>
                        {timezoneOptions(field.value).map((zone) => (
                          <option key={zone} value={zone}>
                            {zone}
                          </option>
                        ))}
                      </select>
                    </FormControl>
                    <FormMessage role="alert" />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="approvalRequired"
                render={({ field }) => (
                  <FormItem>
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm">
                      <input
                        type="checkbox"
                        checked={field.value}
                        onChange={(event) => field.onChange(event.target.checked)}
                        onBlur={field.onBlur}
                        name={field.name}
                        ref={field.ref}
                        disabled={isSubmitting}
                        className="mt-0.5 size-4 rounded border border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <span className="space-y-0.5">
                        <span className="block font-medium">Wajib persetujuan sebelum publikasi</span>
                        <span className="block text-muted-foreground">
                          Butuh minimal 2 anggota dan 1 reviewer (Owner, Admin, atau Approver).
                        </span>
                      </span>
                    </label>
                    <FormMessage role="alert" />
                  </FormItem>
                )}
              />
              <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
                {isSubmitting ? "Menyimpan..." : "Simpan pengaturan workspace"}
              </Button>
            </form>
          </Form>
        </div>
      ) : (
        <div className={`${CARD_CLASS} space-y-2 text-sm`}>
          <p>
            <span className="text-muted-foreground">Nama: </span>
            {workspace.name}
          </p>
          <p>
            <span className="text-muted-foreground">Zona waktu: </span>
            {workspace.timezone}
          </p>
          <p>
            <span className="text-muted-foreground">Wajib persetujuan: </span>
            {workspace.approvalRequired ? "Ya" : "Tidak"}
          </p>
          <p role="note" className="text-xs text-muted-foreground">
            Hanya Owner atau Admin yang dapat mengubah pengaturan workspace.
          </p>
        </div>
      )}
    </section>
  );
}

function QuotaSection({ quotas }: { quotas: SettingsQuotas }) {
  const items = [
    { label: "Akun Meta aktif", used: quotas.metaAccounts, max: MAX_ACTIVE_META_ACCOUNTS },
    { label: "Halaman aktif", used: quotas.pages, max: MAX_ACTIVE_PAGES },
    { label: "Anggota", used: quotas.members, max: MAX_WORKSPACE_SEATS },
    { label: "Generate AI hari ini", used: quotas.aiToday, max: MAX_DAILY_AI_GENERATIONS },
  ];
  return (
    <section aria-labelledby="quotas-heading" className="space-y-4">
      <div className="space-y-1">
        <h2 id="quotas-heading" className="text-lg font-medium">
          Kuota terpakai
        </h2>
        <p className="text-sm text-muted-foreground">Pemakaian kuota workspace saat ini.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => {
          const percent = Math.min(100, Math.round((item.used / item.max) * 100));
          return (
            <div key={item.label} className={`${CARD_CLASS} space-y-2`}>
              <p className="text-xs text-muted-foreground">{item.label}</p>
              <p className="text-lg font-semibold">
                {item.used}
                <span className="text-sm font-normal text-muted-foreground">/{item.max}</span>
              </p>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-label={item.label}
                aria-valuemin={0}
                aria-valuemax={item.max}
                aria-valuenow={Math.min(item.used, item.max)}
              >
                <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export interface SettingsClientProps {
  user: SettingsUser;
  preferences: SettingsPreferences;
  workspace: SettingsWorkspace;
  canManageWorkspace: boolean;
  quotas: SettingsQuotas;
}

export function SettingsClient({
  user,
  preferences,
  workspace,
  canManageWorkspace,
  quotas,
}: SettingsClientProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-10">
      <Toaster position="top-right" richColors />
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Pengaturan</h1>
        <p className="text-sm text-muted-foreground">
          Kelola profil, preferensi notifikasi, dan pengaturan workspace.
        </p>
      </header>

      <ProfileSection user={user} />
      <NotificationPreferencesSection preferences={preferences} />
      <WorkspaceSection workspace={workspace} canManage={canManageWorkspace} />
      <QuotaSection quotas={quotas} />

      <section aria-labelledby="danger-zone-heading" className="space-y-4">
        <h2 id="danger-zone-heading" className="text-lg font-medium text-destructive">
          Danger Zone
        </h2>
        <div className="flex flex-col gap-4 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="space-y-1">
            <p className="font-medium text-foreground">Hapus akun</p>
            <p className="text-muted-foreground">
              Menghapus akun akan membatalkan jadwal, mencabut token Meta, menghapus media, dan
              menganonimkan data profil kamu secara permanen.
            </p>
          </div>
          <DeleteAccountDialog email={user.email} />
        </div>
      </section>
    </div>
  );
}

import type { ContentDetail } from "@/server/queries/content-detail";

/**
 * Slot aksi header detail konten untuk task lanjutan:
 * - ApprovalActionSlot: T-46 (ajukan approval)
 * - ScheduleActionSlot: T-50 (jadwalkan / ubah jadwal)
 * - ProfileReminderSlot: T-58 (pengingat profil)
 * Dibuat sebagai komponen terpisah agar task lanjutan cukup mengganti isinya.
 */
export function ApprovalActionSlot(_props: {
  contentId: string;
  content: ContentDetail;
  canSubmit: boolean;
}) {
  return null;
}

export function ScheduleActionSlot(_props: {
  contentId: string;
  content: ContentDetail;
  canSchedule: boolean;
}) {
  return null;
}

export function ProfileReminderSlot(_props: {
  contentId: string;
  content: ContentDetail;
  canManage: boolean;
}) {
  return null;
}

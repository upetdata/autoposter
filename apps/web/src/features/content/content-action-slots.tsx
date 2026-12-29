"use client";

import { useState } from "react";
import { CalendarPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ContentDetail } from "@/server/queries/content-detail";
import { ScheduleDialog, type SchedulePageOption } from "./schedule-dialog";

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

function scheduleBlockedReason(content: ContentDetail): string | null {
  if (
    content.status === "PENDING_APPROVAL" ||
    content.status === "REJECTED" ||
    content.status === "PROCESSING"
  ) {
    return "Konten pada status ini tidak dapat dijadwalkan.";
  }
  if (
    content.schedules.some(
      (schedule) => schedule.status === "PUBLISHED" || schedule.status === "PROCESSING",
    )
  ) {
    return "Konten sudah terbit atau sedang diproses.";
  }
  return null;
}

export function ScheduleActionSlot({
  contentId,
  content,
  canSchedule,
  pages,
  timezone,
}: {
  contentId: string;
  content: ContentDetail;
  canSchedule: boolean;
  pages: SchedulePageOption[];
  timezone: string;
}) {
  const [open, setOpen] = useState(false);
  if (!canSchedule) return null;
  const blockedReason = scheduleBlockedReason(content);

  return (
    <>
      <Button
        type="button"
        onClick={() => setOpen(true)}
        disabled={blockedReason !== null}
        title={blockedReason ?? undefined}
      >
        <CalendarPlus aria-hidden="true" className="size-4" />
        Jadwalkan
      </Button>
      {open ? (
        <ScheduleDialog
          mode="create"
          open
          onOpenChange={setOpen}
          contentId={contentId}
          pages={pages}
          existingSchedules={content.schedules}
          timezone={timezone}
        />
      ) : null}
    </>
  );
}

export function ProfileReminderSlot(_props: {
  contentId: string;
  content: ContentDetail;
  canManage: boolean;
}) {
  return null;
}

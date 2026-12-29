import type { ContentStatus, PageScheduleStatus } from "./schemas/enums";

export interface DeriveStatusInput {
  schedules: PageScheduleStatus[];
  approvedAt: Date | string | null;
}

/**
 * Fungsi murni untuk menentukan status agregat Konten berdasarkan status jadwal-jadwalnya.
 * Dipakai agar status "Published" atau "Failed" di level Konten mencerminkan
 * realitas distribusi ke Halaman-halaman.
 */
export function deriveContentStatus(input: DeriveStatusInput): ContentStatus {
  const { schedules, approvedAt } = input;
  const hasApproved = approvedAt !== null;

  if (schedules.length === 0) {
    return hasApproved ? "APPROVED" : "DRAFT";
  }

  const counts = schedules.reduce(
    (acc, status) => {
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    },
    {} as Record<PageScheduleStatus, number>,
  );

  // 1. Sedang berjalan: ada yang sedang diproses.
  if ((counts.PROCESSING || 0) > 0) {
    return "PROCESSING";
  }

  // 2. Menunggu: ada yang terjadwal atau ditahan (karena koneksi), tapi tidak ada yang sedang diproses.
  if ((counts.SCHEDULED || 0) > 0 || (counts.HELD || 0) > 0) {
    return "SCHEDULED";
  }

  // 3. Terbit: minimal satu terbit dan tidak ada lagi yang berjalan.
  if ((counts.PUBLISHED || 0) > 0) {
    const totalTerminal =
      (counts.PUBLISHED || 0) + (counts.FAILED || 0) + (counts.CANCELLED || 0);
    // Jika semua terminal adalah PUBLISHED, maka Konten dianggap PUBLISHED sempurna.
    if (counts.PUBLISHED === totalTerminal) {
      return "PUBLISHED";
    }
    // Ada yang gagal atau dibatalkan di tengah jalan distribution.
    return "PARTIALLY_PUBLISHED";
  }

  // 4. Gagal: tidak ada yang terbit/berjalan, tapi ada yang gagal.
  if ((counts.FAILED || 0) > 0) {
    return "FAILED";
  }

  // 5. Dibatalkan / Belum ada jadwal: semua jadwal berstatus CANCELLED.
  // Konten kembali ke status siap jadwalkan (APPROVED) atau draft awal.
  return hasApproved ? "APPROVED" : "DRAFT";
}

-- Pengajuan approval dibuat sebelum keputusan; decision & decidedAt terisi saat approve/reject.
ALTER TABLE "content_approvals" ALTER COLUMN "decision" DROP NOT NULL;
ALTER TABLE "content_approvals" ALTER COLUMN "decidedAt" DROP NOT NULL;

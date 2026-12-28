-- Partial index yang belum didukung deklaratif oleh schema.prisma.
-- (BRIN audit_logs didefinisikan di schema lewat @@index(..., type: Brin).)

-- Satu undangan PENDING per (workspace, email).
CREATE UNIQUE INDEX "workspace_invitations_pending_workspace_email_key"
  ON "workspace_invitations" ("workspaceId", "email")
  WHERE "status" = 'PENDING';

-- Rekonsiliasi jadwal aktif (SCHEDULED/HELD) berdasarkan waktu.
CREATE INDEX "page_schedules_active_scheduled_for_idx"
  ON "page_schedules" ("scheduledFor")
  WHERE "status" IN ('SCHEDULED', 'HELD');

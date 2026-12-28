# Task List — AutoPoster FB

| Item | Keterangan |
|---|---|
| Berdasarkan | `.agents/2-TECH-SPEC.md` (Tech Spec V1) dan `.agents/1-PRD.md` |
| Versi | 1.0 |
| Tanggal | 28 Desember 2026 |
| Status Proyek | Proyek baru (belum ada boilerplate/kode) |
| Total Task | 69 task dalam 9 modul (T-01 s.d. T-69) |
| Lokasi | `.agents/3-TASKS.md` |

## Panduan

- **Status:** `Todo` / `In Progress` / `Done`
- **Prioritas:** `High` = wajib untuk alur inti V1; `Mid` = penting, boleh menyusul setelah alur inti jalan; `Low` = penyempurnaan.
- **Dep:** ID task yang harus selesai lebih dulu.
- **Estimasi:** perkiraan jam kerja untuk satu developer.
- Urutan pengerjaan mengikuti ID. Task dalam satu modul boleh dikerjakan paralel bila dependensinya sudah selesai.
- Setiap task memuat **Kriteria selesai** (checklist) dan **File yang diubah** sebagai acuan implementasi.

## Peta Modul

| Modul | Nama | Rentang ID | Jumlah Task |
|---|---|---|---|
| M1 | Setup Project & Fondasi | T-01 – T-15 | 15 |
| M2 | Autentikasi, Sesi & Akun | T-16 – T-20 | 5 |
| M3 | Workspace, Tim, RBAC & Notifikasi | T-21 – T-28 | 8 |
| M4 | Integrasi Meta (OAuth, Halaman, Webhook & Monitoring) | T-29 – T-37 | 9 |
| M5 | Konten, Media & AI Caption | T-38 – T-45 | 8 |
| M6 | Persetujuan, Penjadwalan & Kalender | T-46 – T-53 | 8 |
| M7 | Worker Publikasi & Konten Profil | T-54 – T-58 | 5 |
| M8 | Background Jobs Operasional, Health & Observability | T-59 – T-62 | 4 |
| M9 | Keamanan, Testing & Deploy Railway | T-63 – T-69 | 7 |

---

## M1 — Setup Project & Fondasi (T-01 – T-15)

### T-01 — Inisialisasi monorepo pnpm workspace + Turborepo

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** —
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.gitignore`, `.npmrc`, `.nvmrc`

**Deskripsi:** Siapkan fondasi monorepo: pnpm workspace (`apps/*`, `packages/*`), root `package.json` dengan `packageManager` pnpm 10 dan `engines.node` 24.x, `turbo.json` (task `build`, `dev`, `lint`, `typecheck`, `test`, `test:e2e` dengan `dependsOn: ["^build"]`), `tsconfig.base.json` strict (`strict`, `noUncheckedIndexedAccess`, `moduleResolution: bundler`), `.npmrc`, `.gitignore` (`.env*`, `node_modules`, `.next`, `dist`, `src/generated`), dan `.nvmrc`.

**Kriteria selesai:**
- [x] `pnpm install` berhasil dari root.
- [x] `pnpm turbo run lint typecheck` berjalan tanpa error pada workspace kosong.
- [x] `pnpm-workspace.yaml` mendeteksi `apps/*` dan `packages/*`.

### T-02 — Scaffold `apps/web`: Next.js 16, Tailwind 4, shadcn/ui

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-01
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/package.json`, `apps/web/next.config.ts`, `apps/web/postcss.config.mjs`, `apps/web/tsconfig.json`, `apps/web/src/app/layout.tsx`, `apps/web/src/app/globals.css`, `apps/web/src/app/(auth)/**`, `apps/web/src/app/(dashboard)/**`, `apps/web/src/app/invite/[token]/page.tsx`, `apps/web/components.json`, `apps/web/src/components/ui/**`, `apps/web/src/features/**`, `apps/web/src/server/{actions,queries,auth}/**`, `apps/web/src/lib/**`

**Deskripsi:** Inisialisasi paket `@autoposter/web` dengan Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4 (`@tailwindcss/postcss`), dan shadcn/ui. Buat root layout, token tema di `globals.css`, `components.json`, komponen UI dasar (button, input, form, dialog, dropdown, table, badge, toast/sonner, tabs, date-picker, skeleton). Buat route placeholder untuk semua halaman Bagian 3: `(auth)` login/register/forgot-password/reset-password/verify-email; `(dashboard)` dashboard, content, content/new, content/[id], calendar, pages, approvals, team, notifications, settings; dan `invite/[token]`. Siapkan folder kosong `features/`, `server/`, `lib/`. Script: `dev`, `build`, `start`, `lint`, `typecheck`.

**Kriteria selesai:**
- [x] `pnpm --filter @autoposter/web dev` menampilkan layout dan seluruh route placeholder merespons 200.
- [x] `pnpm --filter @autoposter/web build` sukses di Node.js 24.
- [x] Komponen shadcn/ui dapat ditambahkan tanpa error konfigurasi.

### T-03 — Scaffold `apps/worker`: entry point, health server, graceful shutdown

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-01
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/package.json`, `apps/worker/tsconfig.json`, `apps/worker/src/index.ts`, `apps/worker/src/health.ts`

**Deskripsi:** Buat paket `@autoposter/worker` (Node.js + TypeScript, dijalankan dengan `tsx` saat dev dan hasil build saat produksi). Entry `src/index.ts` memuat env dari `@autoposter/config`, menjalankan HTTP server internal di `WORKER_PORT` (default 3001) dengan `GET /health` (sementara status `ok`; pengecekan DB/Redis dilengkapi di T-60), dan mendaftarkan handler `SIGTERM`/`SIGINT` yang berhenti menerima job, menunggu job aktif selesai maksimal 30 detik, lalu menutup koneksi Redis/DB. Tambahkan dependency `bullmq`, `@autoposter/queue`, `@autoposter/db`, `@autoposter/config`, `@autoposter/core`.

**Kriteria selesai:**
- [x] Worker start dan `GET http://localhost:3001/health` mengembalikan 200.
- [x] `SIGTERM`/Ctrl+C menghentikan proses dengan bersih.
- [x] Worker tidak membuka domain/port publik.

### T-04 — `packages/config`: validasi env terpusat + `.env.example`

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-01
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/config/package.json`, `packages/config/tsconfig.json`, `packages/config/src/env.ts`, `packages/config/src/index.ts`, `.env.example`

**Deskripsi:** Buat `@autoposter/config` berisi skema Zod untuk seluruh variabel Bagian 5 Tech Spec, dipisah per kebutuhan (common/web/worker): `APP_URL`, `DATABASE_URL`, `REDIS_URL`, `BETTER_AUTH_SECRET` (≥ 32 karakter), `BETTER_AUTH_URL`, `META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_VERSION` (default `v27.0`), `META_REDIRECT_URI`, `META_WEBHOOK_VERIFY_TOKEN`, `TOKEN_ENCRYPTION_KEY` (+ `TOKEN_ENCRYPTION_KEY_PREVIOUS` opsional; wajib base64 tepat 32 byte), `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT`, `OPENAI_API_KEY`, `AI_MODEL`, `RESEND_API_KEY`, `EMAIL_FROM`, `SENTRY_DSN` (opsional), `LOG_LEVEL`, `CRON_SECRET`, `PUBLISH_CONCURRENCY` (default 5), `WORKER_PORT` (default 3001). Ekspor `env` bertipe; jangan pernah mencetak nilai secret ke log. Tulis `.env.example` lengkap dengan komentar.

**Kriteria selesai:**
- [x] Unit test: env valid lolos; env wajib hilang atau `TOKEN_ENCRYPTION_KEY` bukan 32 byte gagal dengan pesan jelas.
- [x] `.env.example` memuat semua variabel yang dipakai kode.
- [x] Pesan error validasi tidak membocorkan nilai secret.

### T-05 — Docker Compose lokal (PostgreSQL 17 + Redis 7) + script root

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-01
- **Estimasi:** 2 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `docker-compose.yml`, `package.json`, `README.md`

**Deskripsi:** Buat `docker-compose.yml` berisi `postgres:17` (volume persisten, healthcheck `pg_isready`, port 5432) dan `redis:7` (healthcheck `redis-cli ping`, port 6379). Tambahkan script root: `dev`, `build`, `lint`, `typecheck`, `test`, `test:e2e`, `db:generate`, `db:migrate`, `db:migrate:deploy`, `db:seed`, `db:studio` yang memanggil workspace terkait. Tulis bagian "Development Setup" singkat di `README.md` (prasyarat dan langkah 1–5 dari Tech Spec).

**Kriteria selesai:**
- [x] `docker compose up -d` membuat kedua container berstatus sehat.
- [x] `docker compose down` mempertahankan volume; `docker compose down -v` untuk reset.
- [x] Semua script root dapat dipanggil.

### T-06 — `packages/db`: Prisma 7 setup (`prisma.config.ts`, `adapter-pg`, `prisma-client`)

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-04, T-05
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/db/package.json`, `packages/db/tsconfig.json`, `packages/db/prisma.config.ts`, `packages/db/prisma/schema.prisma`, `packages/db/src/client.ts`, `packages/db/src/index.ts`

**Deskripsi:** Buat paket `@autoposter/db`: install `prisma` 7.x, `@prisma/client` 7.x, `@prisma/adapter-pg`, `pg`, `tsx`. Generator di `schema.prisma`: `provider = "prisma-client"` dengan `output = "../src/generated/prisma"` (import `PrismaClient` dari generated client). `prisma.config.ts` memakai `defineConfig` berisi path schema, folder migrations, dan datasource URL dari env (`DATABASE_URL`). `src/client.ts` membuat singleton `PrismaClient` dengan `PrismaPg` adapter; sediakan factory `createPrismaClient({ max })` dengan default web 10 koneksi dan worker 5 koneksi. Script: `generate`, `migrate`, `migrate:deploy`, `studio`, `seed`.

**Kriteria selesai:**
- [x] `pnpm --filter @autoposter/db generate` menghasilkan client di `src/generated/prisma`.
- [x] `createPrismaClient` dapat dipakai dari web dan worker; hot reload dev tidak membuat koneksi berlipat.
- [x] `DATABASE_URL` diambil dari env tervalidasi, tidak di-hardcode.

### T-07 — Skema Prisma: Better Auth + Workspace & Kolaborasi

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-06
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/db/prisma/schema.prisma`

**Deskripsi:** Definisikan di `schema.prisma`: `User` (id, name, email unik, emailVerified, image, timezone default `Asia/Jakarta`, timestamps), `Session`, `Account`, `Verification` (field kompatibel Better Auth 1.x), `NotificationPreference` (`userId` PK + flag `emailOnPublishFailed`, `emailOnReconnect`, `emailOnApproval`, `emailOnInvite`, `emailOnProfileReminder`, `dailyDigest`), enum `WorkspaceRole` (`OWNER`, `ADMIN`, `EDITOR`, `APPROVER`), `Workspace` (`name`, `timezone`, `approvalRequired` default false, `deletedAt`), `WorkspaceMember` (unik `(workspaceId, userId)`), enum `InvitationStatus` (`PENDING`, `ACCEPTED`, `EXPIRED`, `REVOKED`), `WorkspaceInvitation` (`tokenHash` unik, `expiresAt`, `acceptedAt`), `AuditLog` (`metadata` JSONB, `ipHash`). Gunakan `@@map` snake_case, `@db.Timestamptz(3)` untuk kolom waktu, dan UUID untuk ID bisnis.

**Kriteria selesai:**
- [x] `prisma validate` dan `prisma format` sukses.
- [x] Relasi, unique constraint, dan `onDelete` sesuai Bagian 2 Tech Spec.
- [x] Field yang dibutuhkan Better Auth tersedia (mis. password di `Account`, `expiresAt` di `Verification`).

### T-08 — Skema Prisma: Meta, Konten & AI, Penjadwalan, Notifikasi

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-07
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/db/prisma/schema.prisma`

**Deskripsi:** Lanjutkan schema dengan 11 entitas tersisa: `MetaAccount` (enum `MetaAccountStatus` `CONNECTED/NEEDS_RECONNECT/REVOKED`, kolom token terenkripsi + `tokenKeyVersion`, unik `(workspaceId, fbUserId)`), `FacebookPage` (`fbPageId` unik global, `tasks` JSONB, token terenkripsi, enum `FacebookPageStatus` `CONNECTED/NEEDS_RECONNECT/DISABLED`), `Content` (enum `ContentKind` `PAGE_POST/PROFILE_POST`, `ContentTone` `CASUAL/FORMAL/PROMO`, `ContentStatus` 10 nilai, `approvedById`, `approvedAt`, `deletedAt`), `ContentMedia` (enum `MediaKind`, `MediaStatus`), `ContentVersion` (unik `(contentId, versionNo)`), `ContentApproval` (enum `ApprovalDecision`), `AiGeneration` (status, `quotaDate` bertipe date), `ProfileReminder` (enum channel & status; unik `contentId`), `PageSchedule` (enum status 6 nilai; unik `(contentId, pageId)`; `uncertain`, `autoRetryCount`, `attemptCount`, `nextAttemptAt`, `processingStartedAt`, `externalPostId`, `permalinkUrl`, field error), `PublishAttempt` (enum trigger & outcome; unik `(scheduleId, attemptNo)`), `Notification` (enum `NotificationType` 7 nilai, `readAt`). Tambahkan index non-raw sesuai tabel Index Strategy Bagian 2.

**Kriteria selesai:**
- [x] Seluruh 20 entitas dari Tech Spec tersedia dan `prisma validate` sukses.
- [x] Unique constraint serta aturan cascade/SetNull sesuai Bagian 2.
- [x] Index dasar (selain partial/BRIN) sudah didefinisikan di schema.

### T-09 — Migrasi awal + raw SQL index parsial/BRIN + seed

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-08
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/db/prisma/migrations/**`, `packages/db/src/seed.ts`, `packages/db/package.json`

**Deskripsi:** Buat migrasi awal (`prisma migrate dev --name init`), lalu tambahkan migrasi terpisah berisi raw SQL: unique partial index `workspace_invitations (workspace_id, email) WHERE status = 'PENDING'`, partial index `page_schedules (scheduled_for) WHERE status IN ('SCHEDULED', 'HELD')`, dan BRIN index `audit_logs USING brin (created_at)`. Tulis `src/seed.ts` yang idempoten (khusus dev) berisi user demo, workspace, meta account dummy, halaman dummy, serta beberapa konten/jadwal dengan status berbeda; jangan memakai token asli.

**Kriteria selesai:**
- [x] `pnpm db:migrate` dan `pnpm db:migrate:deploy` sukses dari database kosong.
- [x] Inspeksi `pg_indexes` menunjukkan partial index dan BRIN index ada.
- [x] `pnpm db:seed` idempoten (dijalankan dua kali tidak menduplikasi data).

### T-10 — `packages/core`: AppError, kode error & format respons standar

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-01
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/errors.ts`, `packages/core/src/response.ts`, `packages/core/src/correlation.ts`, `packages/core/src/index.ts`

**Deskripsi:** Buat `@autoposter/core` bagian error: kelas `AppError` (`code`, `message`, `httpStatus`, `details`), registry konstanta kode error untuk seluruh aturan bisnis (contoh: `SCHEDULE_TOO_SOON`, `SCHEDULE_NOT_EDITABLE`, `PAGE_ALREADY_CONNECTED`, `PAGE_LIMIT_REACHED`, `META_ACCOUNT_LIMIT_REACHED`, `EMAIL_NOT_VERIFIED`, `AI_QUOTA_EXCEEDED`, `APPROVAL_REQUIRED`, `NO_ELIGIBLE_APPROVER`, `APPROVAL_NEEDS_TWO_MEMBERS`, `TRANSFER_OWNERSHIP_REQUIRED`, `UNCERTAIN_CONFIRMATION_REQUIRED`, `PAGE_NEEDS_RECONNECT`, `RATE_LIMITED`), mapping HTTP 400/401/403/404/409/422/429/502, helper `toErrorResponse(err, correlationId)` → `{ error: { code, message, correlationId } }`, helper Server Action `{ ok: true, data } | { ok: false, error }`, dan generator `correlationId` (prefix `req_` untuk request, `job_` untuk job).

**Kriteria selesai:**
- [x] Unit test: setiap `AppError` menghasilkan status dan body sesuai format standar.
- [x] Error tak dikenal menjadi 500 dengan pesan generik; detail hanya di log.
- [x] Semua kode error terdokumentasi di satu tempat dan dipakai lintas paket.

### T-11 — `packages/core`: crypto (AES-256-GCM, HMAC, hash)

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-04
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/crypto.ts`, `packages/core/src/crypto.test.ts`

**Deskripsi:** Implementasi `encryptToken(plain)` → `{ ciphertext, iv, authTag, keyVersion }` dengan AES-256-GCM (IV acak 12 byte); `decryptToken()` memakai key aktif dan fallback ke `TOKEN_ENCRYPTION_KEY_PREVIOUS` untuk rotasi. Buat `signOAuthState({ workspaceId, userId, nonce, exp })` / `verifyOAuthState()` dengan HMAC-SHA256 (perbandingan timing-safe, tolak state kedaluwarsa > 10 menit). Buat `hashIp(ip)` dan `hashToken(token)` dengan HMAC-SHA256 untuk audit/undangan, serta `safeEqual`.

**Kriteria selesai:**
- [x] Unit test: roundtrip enkripsi/dekripsi, modifikasi ciphertext/tag ditolak, token dengan kunci lama tetap bisa didekripsi saat rotasi.
- [x] State OAuth kedaluwarsa atau signature diubah ditolak.
- [x] Tidak ada secret yang di-log.

### T-12 — `packages/core`: rate limiter Redis (Lua atomic)

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-04, T-05
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/rate-limit.ts`, `packages/core/src/rate-limit.test.ts`

**Deskripsi:** Buat `createRateLimiter(redis)` dengan skrip Lua atomik (INCR + PEXPIRE / sliding window) untuk fixed window dan blokir. Policy: login gagal 5/15 menit per `email+ip` (blokir 15 menit), forgot password 3/15 menit per email dan 10/jam per IP, AI captions 5/menit per user, presign upload 60/jam per user, API umum 120/menit per user/IP. Helper `enforceRateLimit(key, policy)` melempar `AppError(RATE_LIMITED, 429)` dengan `retryAfterSeconds`; helper untuk menulis header `Retry-After`.

**Kriteria selesai:**
- [x] Integration test dengan Redis lokal: setelah 5 percobaan gagal, percobaan berikutnya ditolak 429; setelah masa blokir berakhir diizinkan lagi.
- [x] Atomik saat dipanggil paralel.
- [x] Setiap key memiliki TTL (tidak bocor).

### T-13 — `packages/core`: konstanta domain & Zod schema bersama

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-01
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/constants.ts`, `packages/core/src/schedule-policy.ts`, `packages/core/src/schemas/**`

**Deskripsi:** Ekspor konstanta kuota & waktu V1: maks 3 akun Meta aktif, 5 Halaman aktif, 5 kursi (anggota + undangan PENDING), 30 AI sukses/hari/workspace, maks 5 Halaman per jadwal, 5 versi terakhir, jadwal Halaman ≥ now + 10 menit, pengingat profil ≥ now + 1 menit, toleransi 60 menit, backoff `[1, 5, 15]` menit (maks 3 retry), `PROCESSING` macet 5 menit, reset password 30 menit, state OAuth 10 menit, presigned URL 10 menit, undangan 7 hari, MIME & ukuran media yang diizinkan, batas panjang caption. Buat Zod schema: UUID, timezone IANA (default `Asia/Jakarta`), datetime ISO dengan offset minimum, cursor pagination (default 20, maks 50), rentang kalender maks 62 hari, tone/kind/role. Tambahkan fungsi policy murni di `schedule-policy.ts` (`validateScheduleTime`, perhitungan kuota) tanpa akses DB.

**Kriteria selesai:**
- [x] Unit test: jadwal now+9 menit ditolak, now+10 menit diterima; rentang kalender 63 hari ditolak; timezone tidak valid ditolak.
- [x] Tidak ada magic number kuota yang tersebar di luar `constants.ts`.
- [x] Semua schema dapat diimpor dari web dan worker.

### T-14 — `packages/queue`: koneksi Redis, queues, job types & job schedulers

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-04, T-05
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/queue/package.json`, `packages/queue/tsconfig.json`, `packages/queue/src/connection.ts`, `packages/queue/src/queues.ts`, `packages/queue/src/jobs.ts`, `packages/queue/src/schedulers.ts`, `packages/queue/src/index.ts`

**Deskripsi:** Buat `@autoposter/queue`: koneksi BullMQ (`maxRetriesPerRequest: null`), queue `publish-page`, `profile-reminder`, `email`, dan `maintenance`; tipe payload + skema Zod (`PublishPageJob { scheduleId, scheduledFor }`, `ProfileReminderJob { reminderId, phase }`, `EmailJob`, `MaintenanceJob`); helper `publishJobId(scheduleId, scheduledForMs)` = `publish:{scheduleId}:{scheduledForMs}`, `enqueuePublish`, `removePublishJob`, `enqueueProfileReminder`, `enqueueEmail`, `getQueue`, `closeQueues`. Default: `attempts: 1` untuk `publish-page`; `removeOnComplete`/`removeOnFail` dengan batas count & age. Daftarkan job scheduler dengan `upsertJobScheduler` (ID scheduler tetap, aman untuk banyak replika worker): `reconcile-due-schedules` tiap 60.000 ms, `check-meta-connections` tiap 6 jam, `cleanup-deleted-media` tiap 1 jam, `daily-digest` tiap 1 jam, `purge-expired-logs` harian (cron).

**Kriteria selesai:**
- [x] Integration test dengan Redis lokal: delayed job ter-enqueue dan dedupe dengan `jobId` yang sama; `removePublishJob` menghapus delayed job.
- [x] Memanggil `ensureJobSchedulers()` dua kali tidak menggandakan jadwal logis.
- [x] Payload tervalidasi Zod sebelum enqueue.

### T-15 — CI GitHub Actions + Vitest/Playwright base

- **Modul:** M1 — Setup Project & Fondasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-02, T-03, T-14
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `.github/workflows/ci.yml`, `vitest.config.ts`, `playwright.config.ts`, `apps/web/e2e/.gitkeep`, `README.md`

**Deskripsi:** Buat workflow `.github/workflows/ci.yml` yang dipicu push dan PR: Node 24 + pnpm (cache), langkah `pnpm install --frozen-lockfile` → `pnpm lint` → `pnpm typecheck` → `pnpm test` → `pnpm build`. Setup Vitest (konfigurasi per paket/aplikasi; environment node untuk core/worker) dan konfigurasi dasar Playwright (`playwright.config.ts`, folder `apps/web/e2e`) agar siap dipakai di T-66. Dokumentasikan branch protection: CI wajib hijau sebelum merge ke `main`/`develop`.

**Kriteria selesai:**
- [x] CI hijau untuk commit awal: lint, typecheck, test, build web & worker.
- [x] `pnpm test` menjalankan seluruh unit test Vitest; `pnpm build` membangun web dan worker.
- [x] Kegagalan typecheck/test menghentikan workflow.

---

## M2 — Autentikasi, Sesi & Akun (T-16 – T-20)

### T-16 — Better Auth server config (Prisma adapter, Argon2id, sesi, hook registrasi)

- **Modul:** M2 — Autentikasi, Sesi & Akun
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-07, T-09, T-10, T-14
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/lib/auth.ts`, `apps/web/src/server/auth/password.ts`, `apps/web/src/server/auth/workspace-provisioning.ts`, `apps/web/src/server/auth/workspace-provisioning.test.ts`, `.env.example`

**Deskripsi:** Konfigurasi `betterAuth()` di `apps/web/src/lib/auth.ts`: adapter Prisma (`prismaAdapter(db, { provider: "postgresql" })`); `emailAndPassword` aktif dengan `password.hash`/`password.verify` kustom memakai `@node-rs/argon2` (Argon2id; memoryCost 65536 KiB, timeCost 3, parallelism 4, outputLen 32) dan validasi password minimal 8 karakter (mengandung huruf & angka); sesi sliding 7 hari (`expiresIn` 7 hari, `updateAge` 24 jam) dengan batas absolut 30 hari dari `Session.createdAt`; `secondaryStorage` Redis (memakai koneksi Redis dari `@autoposter/queue` atau `ioredis`) untuk rate limit/state verifikasi; `trustedOrigins: [APP_URL]`; cookie `HttpOnly`, `Secure` di produksi, `SameSite=Lax`. Hook `databaseHooks.user.create.after` memanggil `provisionPersonalWorkspace(userId)`: membuat `Workspace` (nama default dari nama user, timezone `Asia/Jakarta`), `WorkspaceMember(OWNER)`, dan `NotificationPreference` default dalam satu transaksi. Hubungkan `sendVerificationEmail` dan `sendResetPassword` ke `@autoposter/email` (paket dibuat di T-18; sementara boleh stub yang mudah diganti).

**Kriteria selesai:**
- [x] Integration test: registrasi membuat `User` + `Account` + `Workspace` + `WorkspaceMember(OWNER)` + `NotificationPreference`; password tersimpan sebagai hash Argon2id, bukan plaintext.
- [x] `workspace-provisioning.test.ts` lulus, termasuk rollback bila salah satu insert gagal.
- [x] Login sebelum verifikasi email tetap boleh, dengan `emailVerified = false`.
- [x] `pnpm typecheck` sukses dan tidak ada koneksi Prisma ganda saat hot reload.

### T-17 — Route handler auth, auth client, `proxy.ts` & server guards

- **Modul:** M2 — Autentikasi, Sesi & Akun
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-16, T-10
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/api/auth/[...all]/route.ts`, `apps/web/src/lib/auth-client.ts`, `apps/web/src/proxy.ts`, `apps/web/src/server/auth/guards.ts`, `apps/web/src/server/auth/guards.test.ts`

**Deskripsi:** Pasang handler `toNextJsHandler(auth)` untuk `GET`/`POST` di `app/api/auth/[...all]/route.ts`. Buat `auth-client.ts` (`createAuthClient` Better Auth) untuk signUp/signIn/signOut/forgot/reset/useSession. Buat `apps/web/src/proxy.ts` sebagai optimistic auth guard: pengguna tanpa cookie sesi yang mengakses rute `(dashboard)` diarahkan ke `/login?next=...`; pengguna yang sudah login dan membuka halaman auth diarahkan ke `/dashboard`. `proxy.ts` tidak mengakses database. Validasi sesi sesungguhnya dilakukan di server lewat guard: `getSession()` (validasi sesi Better Auth + tolak sesi berumur absolut > 30 hari sejak `Session.createdAt`), `requireSession()`, `requireWorkspaceMember(role[])` (verifikasi keanggotaan & role dari DB, mengembalikan `{ session, membership, workspace, activeWorkspaceId }`), `requireVerifiedEmail()`. Semua guard melempar `AppError` (401/403) dan tidak mempercayai `workspaceId` dari input klien.

**Kriteria selesai:**
- [x] `POST /api/auth/sign-up/email`, sign-in, sign-out, dan get-session merespons sesuai saat diuji lokal.
- [x] User belum login diarahkan ke `/login`; user login yang membuka `/login` diarahkan ke `/dashboard`.
- [x] Unit/integration test guard: non-anggota workspace ditolak 403, role tidak sesuai ditolak 403, sesi > 30 hari ditolak 401.
- [x] `proxy.ts` tidak mengimpor Prisma atau modul Node-only yang tidak kompatibel dengan runtime-nya.

### T-18 — `packages/email`: Resend client + template auth & alur verifikasi/reset password

- **Modul:** M2 — Autentikasi, Sesi & Akun
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-04, T-16
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/email/package.json`, `packages/email/tsconfig.json`, `packages/email/src/client.ts`, `packages/email/src/templates/verify-email.ts`, `packages/email/src/templates/reset-password.ts`, `packages/email/src/templates/password-changed.ts`, `packages/email/src/index.ts`, `apps/web/src/lib/auth.ts`

**Deskripsi:** Buat paket `@autoposter/email`: Resend SDK dengan `RESEND_API_KEY` dan `EMAIL_FROM`, helper `sendEmail({ to, subject, text, html, idempotencyKey })` yang meneruskan `idempotencyKey` ke Resend. Buat template HTML + fallback teks untuk verifikasi email, reset password, dan konfirmasi password berhasil diubah. Hubungkan ke Better Auth: `emailVerification` mengirim tautan verifikasi (callback `/verify-email`), reset password token berlaku 30 menit (`resetPasswordTokenExpiresIn: 1800`) dan sekali pakai. Endpoint lupa password selalu memberi respons generik ("Jika email terdaftar, tautan telah dikirim"). Setelah reset berhasil: cabut semua sesi lain milik user (hook/callback Better Auth), lalu kirim email konfirmasi.

**Kriteria selesai:**
- [x] `sendEmail` mengirim dengan `idempotencyKey` berformat `<event-type>/<entity-id>` (mis. `verify-email/{userId}/{tokenId}`).
- [x] Email verifikasi dan reset terkirim saat diminta (diuji dengan Resend di-mock).
- [x] Respons lupa password identik untuk email terdaftar maupun tidak.
- [x] Setelah reset: password baru bisa login, sesi lain di perangkat lain dicabut, email konfirmasi terkirim; tautan > 30 menit atau sudah dipakai ditolak.
- [x] Semua template punya versi teks biasa.

### T-19 — Rate limit autentikasi (login & lupa password)

- **Modul:** M2 — Autentikasi, Sesi & Akun
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-12, T-16
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/server/auth/auth-rate-limit.ts`, `apps/web/src/server/auth/auth-rate-limit.test.ts`, `apps/web/src/app/api/auth/[...all]/route.ts`

**Deskripsi:** Terapkan rate limit Redis (T-12) pada alur autentikasi:
- Login: 5 kegagalan per 15 menit per `email+IP` → blokir 15 menit, balas HTTP 429 + header `Retry-After`; hitungan direset saat login sukses.
- Lupa password: 3 permintaan per 15 menit per email dan 10 per jam per IP → 429 dengan pesan generik tanpa membocorkan status email.
- Reset password & verifikasi email: batas 10 per 15 menit per IP untuk mencegah brute force token.
Implementasi lewat wrapper Route Handler dan/atau hook/rate limit storage Better Auth yang memakai Redis; jangan memakai memori proses.

**Kriteria selesai:**
- [x] Integration test: percobaan login gagal ke-6 diblokir 429 + `Retry-After`; setelah 15 menit bisa mencoba lagi.
- [x] Login sukses mereset hitungan kegagalan untuk `email+IP` tersebut.
- [x] Forgot password: permintaan ke-4 dalam 15 menit untuk email sama mendapat 429; respons tidak membedakan email terdaftar/tidak.
- [x] State tersimpan di Redis (dua instance web melihat hitungan yang sama).

### T-20 — UI halaman autentikasi + banner verifikasi email

- **Modul:** M2 — Autentikasi, Sesi & Akun
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-02, T-17, T-18
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(auth)/layout.tsx`, `apps/web/src/app/(auth)/login/page.tsx`, `apps/web/src/app/(auth)/register/page.tsx`, `apps/web/src/app/(auth)/forgot-password/page.tsx`, `apps/web/src/app/(auth)/reset-password/page.tsx`, `apps/web/src/app/(auth)/verify-email/page.tsx`, `apps/web/src/features/auth/**`, `apps/web/src/components/shared/verify-email-banner.tsx`

**Deskripsi:** Bangun halaman autentikasi dengan React Hook Form + Zod:
- `/login`: email + password, tautan lupa password & register, redirect ke parameter `next` atau `/dashboard`; tampilkan pesan jelas saat 429 (blokir sementara).
- `/register`: nama, email, password + konfirmasi, checkbox persetujuan Syarat & Kebijakan Privasi (tautan `/terms`, `/privacy`), lalu state "cek email untuk verifikasi".
- `/forgot-password`: form email dan pesan generik setelah submit.
- `/reset-password?token=...`: password baru + konfirmasi, redirect ke login setelah sukses; tangani token kedaluwarsa/terpakai dengan pesan jelas.
- `/verify-email`: status verifikasi dari token query + tombol kirim ulang; berhasil → CTA ke dashboard.
- Banner "Verifikasi email kamu" di layout dashboard untuk user `emailVerified=false` (tombol kirim ulang), menjelaskan bahwa koneksi Meta membutuhkan email terverifikasi.

**Kriteria selesai:**
- [x] Alur register → verifikasi → login; login; lupa → reset → login; kirim ulang verifikasi berfungsi end-to-end di lokal dengan email di-mock.
- [x] Validasi RHF+Zod: email valid, password minimal 8 karakter dengan huruf & angka, konfirmasi password cocok.
- [x] Aksesibilitas dasar: label input, error terkait `aria-describedby`, fokus ke field error, tombol loading disabled.
- [x] Tidak ada password/token di console/log client.

---

## M3 — Workspace, Tim, RBAC & Notifikasi (T-21 – T-28)

### T-21 — RBAC terpusat, matriks izin & `AuditLog` service

- **Modul:** M3 — Workspace, Tim, RBAC & Notifikasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-11, T-17
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/permissions.ts`, `apps/web/src/server/auth/rbac.ts`, `apps/web/src/server/auth/rbac.test.ts`, `apps/web/src/server/audit/write-audit-log.ts`

**Deskripsi:** Definisikan matriks izin murni di `packages/core/src/permissions.ts` untuk peran `OWNER`, `ADMIN`, `EDITOR`, `APPROVER` dan seluruh aksi (kelola Meta/Halaman, kelola anggota & pengaturan workspace, CRUD konten, generate AI, jadwalkan/ubah/batalkan/retry, kelola pengingat profil, approve/reject). Sediakan helper `can(role, action)` dan wrapper `requirePermission(action)` yang memakai `requireWorkspaceMember()` dari T-17. Buat `writeAuditLog({ workspaceId, actorUserId, action, entityType, entityId, metadata, ipHash })` dengan `hashIp` dari `@autoposter/core`, konstanta nama action audit (mis. `meta.connected`, `meta.page_selected`, `member.invited`, `member.role_changed`, `workspace.settings_updated`, `content.created`, `content.updated`, `content.deleted`, `approval.submitted`, `approval.approved`, `approval.rejected`, `schedule.created`, `schedule.updated`, `schedule.cancelled`, `schedule.retried`, `publish.succeeded`, `publish.failed`, `account.deletion_requested`), dan redaksi metadata agar token/password tidak pernah tersimpan. Tulis integration test isolasi tenant.

**Kriteria selesai:**
- [x] Unit test matriks: setiap peran mendapat izin/tolak yang benar untuk seluruh aksi.
- [x] Integration test lintas workspace: user workspace A tidak dapat membaca/mengubah konten, Halaman, jadwal, undangan, atau notifikasi workspace B (ditolak tanpa membocorkan data).
- [x] `writeAuditLog` menyimpan `ipHash` (bukan IP mentah) dan metadata yang sudah diredaksi.
- [x] Tidak ada pengecekan peran yang ditulis manual di luar helper/ matriks.

### T-22 — Notification service, API & template email notifikasi

- **Modul:** M3 — Workspace, Tim, RBAC & Notifikasi
- **Prioritas:** High
- **Status:** Done
- **Dependensi:** T-14, T-18, T-21
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/email/src/templates/**` (workspace-invite, approval-requested, approval-decided, publish-failed, needs-reconnect, profile-reminder), `apps/web/src/server/notifications/service.ts`, `apps/web/src/server/notifications/recipients.ts`, `apps/web/src/server/actions/notifications.ts`, `apps/web/src/app/api/notifications/route.ts`

**Deskripsi:** Buat service `notify()` server-side yang menentukan penerima berdasarkan tipe event lalu membuat baris `Notification` + (bila preferensi mengizinkan) meng-enqueue email ke queue `email` (T-14) dengan `idempotencyKey` berformat `<event-type>/<entity-id>`:
- `PUBLISH_FAILED` → pembuat konten + Owner/Admin; email jika `emailOnPublishFailed`.
- `PUBLISH_SUCCESS` → pembuat konten, in-app saja (email lewat digest).
- `NEEDS_RECONNECT` → Owner/Admin; email jika `emailOnReconnect`.
- `APPROVAL_REQUESTED` → reviewer eligible selain pengaju; email jika `emailOnApproval`.
- `APPROVAL_DECIDED` → pengaju; email jika `emailOnApproval`.
- `PROFILE_REMINDER` → pembuat konten sesuai channel pengingat.
- `WORKSPACE_INVITE` → email langsung ke alamat undangan (tanpa baris `Notification`, karena belum tentu punya akun).
Tambahkan template email non-auth: undangan workspace, permintaan approval, keputusan approval, publikasi gagal, perlu reconnect, pengingat profil (HTML + teks). Buat `GET /api/notifications?unreadOnly=&cursor=` yang mengembalikan item milik user login, `nextCursor`, dan `unreadCount` (cursor pagination default 20, maks 50). Buat Server Actions `markNotificationRead({ notificationId })` dan `markAllNotificationsRead()` yang idempoten.

**Kriteria selesai:**
- [x] Unit test aturan penerima per event (mis. pengaju tidak menerima `APPROVAL_REQUESTED` miliknya sendiri).
- [x] `GET /api/notifications` hanya mengembalikan notifikasi user yang login; user lain/workspace lain tidak bisa membacanya.
- [x] `markNotificationRead` tidak bisa menandai notifikasi milik user lain; idempoten.
- [x] Email hanya di-enqueue bila preferensi user aktif; `idempotencyKey` sesuai format.
- [x] Semua template email non-auth memiliki fallback teks biasa.

### T-23 — Server Actions tim: undangan, peran & kepemilikan

- **Modul:** M3 — Workspace, Tim, RBAC & Notifikasi
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-11, T-13, T-21, T-22
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/schemas/team.ts`, `apps/web/src/server/actions/team.ts`, `apps/web/src/server/actions/team.test.ts`

**Deskripsi:** Implementasikan Server Actions tim (Zod + guard + transaksi + audit log):
- `inviteMember({ email, role })` — Owner/Admin; role hanya `ADMIN`/`EDITOR`/`APPROVER`; kursi terpakai = anggota aktif + undangan `PENDING` harus < 5; tolak bila email sudah anggota atau sudah ada undangan `PENDING`; buat token acak 32 byte, simpan `tokenHash` saja, berlaku 7 hari; kirim email undangan lewat `@autoposter/email` + idempotency key.
- `resendInvitation({ invitationId })` — hanya `PENDING`; rotasi token & perpanjang expiry 7 hari; kirim ulang email.
- `revokeInvitation({ invitationId })` — `PENDING` → `REVOKED`.
- `acceptInvitation({ token })` — sesi login + `emailVerified`; hash token cocok; belum kedaluwarsa; email sesi harus sama dengan email undangan; jika kursi penuh saat diterima → 409; buat `WorkspaceMember`, set undangan `ACCEPTED`.
- `changeMemberRole({ memberId, role })` — Owner boleh mengubah anggota lain menjadi `ADMIN`/`EDITOR`/`APPROVER` atau mentransfer `OWNER` (target jadi `OWNER`, Owner lama jadi `ADMIN` dalam satu transaksi); Admin hanya boleh mengubah `EDITOR`/`APPROVER` dan tidak boleh menyentuh `ADMIN`/`OWNER`; Owner terakhir tidak bisa diturunkan.
- `removeMember({ memberId })` — Owner boleh mengeluarkan `ADMIN`/`EDITOR`/`APPROVER`; Admin hanya `EDITOR`/`APPROVER`; `OWNER` tidak bisa dikeluarkan; konten yang pengajuannya masih `PENDING_APPROVAL` tetap bisa diputuskan reviewer lain.

**Kriteria selesai:**
- [ ] Semua skenario di atas tercakup integration test (kuota 5 kursi, undangan ganda, token kedaluwarsa/dicabut/sudah dipakai, email tidak cocok, last-owner guard, batas hak Admin, transfer kepemilikan atomik).
- [ ] Email undangan terkirim dan tautan `/invite/{token}` berfungsi.
- [ ] Setiap aksi menulis `AuditLog` yang sesuai dan tidak menyimpan token mentah.

### T-24 — UI `/team` dan `/invite/[token]`

- **Modul:** M3 — Workspace, Tim, RBAC & Notifikasi
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-21, T-23
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(dashboard)/team/page.tsx`, `apps/web/src/app/invite/[token]/page.tsx`, `apps/web/src/features/team/**`

**Deskripsi:** Halaman `/team`: daftar anggota (nama, email, peran, tanggal bergabung), daftar undangan `PENDING` (email, peran, kedaluwarsa, tombol kirim ulang & batalkan), form undang anggota (email + pilihan peran; nonaktif bila kursi 5/5), aksi ubah peran sesuai izin aktor, transfer kepemilikan dengan dialog konfirmasi, keluarkan anggota dengan dialog konfirmasi, dan indikator sisa kursi. Halaman `/invite/[token]`: menampilkan workspace & pengundang; pengunjung yang belum login diarahkan ke login/register dengan `next=/invite/[token]`; jika email sesi tidak cocok atau belum terverifikasi tampilkan pesan yang jelas; tombol "Terima undangan" memanggil `acceptInvitation` lalu redirect ke `/dashboard`. Semua aksi memberi feedback sukses/gagal (toast) dan menonaktifkan tombol saat proses.

**Kriteria selesai:**
- [ ] Tombol/aksi hanya tampil untuk peran yang berwenang, dan server tetap menolak bila dipanggil langsung.
- [ ] Undangan kedaluwarsa/dicabut/sudah dipakai menampilkan pesan yang jelas.
- [ ] Tampilan kosong (belum ada undangan/anggota lain) tersedia; layout responsif.
- [ ] Email undangan → klik tautan → login/register → terima → muncul di workspace berjalan end-to-end.

### T-25 — Pengaturan profil, preferensi notifikasi & workspace + UI `/settings`

- **Modul:** M3 — Workspace, Tim, RBAC & Notifikasi
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-13, T-21, T-23
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/schemas/settings.ts`, `apps/web/src/server/actions/settings.ts`, `apps/web/src/app/(dashboard)/settings/page.tsx`, `apps/web/src/features/settings/**`

**Deskripsi:** Server Actions:
- `updateProfile({ name, timezone })` — semua user; timezone harus IANA valid.
- `updateNotificationPreferences({ ... })` — semua user (toggle email + `dailyDigest`).
- `updateWorkspaceSettings({ name, timezone, approvalRequired })` — hanya Owner/Admin; saat mengaktifkan `approvalRequired` wajib ada ≥ 2 anggota dan minimal satu anggota dengan peran `OWNER`/`ADMIN`/`APPROVER` (422 `APPROVAL_NEEDS_TWO_MEMBERS`); perubahan zona waktu hanya memengaruhi tampilan dan batas kuota harian berikutnya, tidak mengubah `scheduledFor` UTC; tulis audit.
UI `/settings` dengan section: Profil, Preferensi Notifikasi, Workspace (hanya Owner/Admin), info kuota terpakai (akun Meta, Halaman, anggota, generate AI hari ini), dan area Danger Zone (dilengkapi di T-26).

**Kriteria selesai:**
- [ ] Validasi Zod di server dan client; pesan error ramah.
- [ ] Non-Owner/Admin tidak dapat melihat form workspace maupun memanggil action-nya (403).
- [ ] Perubahan waktu tampil konsisten di kalender/dashboard; `scheduledFor` yang sudah ada di DB tidak berubah.
- [ ] Perubahan pengaturan workspace tercatat di `AuditLog`.

### T-26 — Hapus akun (`requestAccountDeletion`) + Danger Zone di `/settings`

- **Modul:** M3 — Workspace, Tim, RBAC & Notifikasi
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-11, T-21, T-25
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/server/actions/account.ts`, `apps/web/src/features/settings/delete-account-dialog.tsx`, `apps/web/src/app/(dashboard)/settings/page.tsx`

**Deskripsi:** Server Action `requestAccountDeletion({ password })`: verifikasi sesi + konfirmasi password dengan `verifyPassword` (Argon2id); bila user adalah Owner dan masih ada anggota lain → 422 `TRANSFER_OWNERSHIP_REQUIRED`; bila lolos: batalkan seluruh jadwal non-terminal + hapus job antrean terkait, cabut/hapus token Meta (sertakan data akun/Halaman), soft-delete workspace (`deletedAt`), anonimkan data pribadi user (nama/email/gambar), hapus semua sesi & token verifikasi, tandai `ContentMedia` sebagai `PENDING_DELETE` (dihapus job cleanup T-61 maks. 30 hari), tulis audit. UI: Danger Zone di `/settings` dengan dialog konfirmasi password dan penjelasan dampak.

**Kriteria selesai:**
- [ ] Guard kepemilikan: Owner dengan anggota lain mendapat `TRANSFER_OWNERSHIP_REQUIRED`; password salah ditolak.
- [ ] Setelah berhasil: user ter-logout dan tidak bisa login lagi; data pribadi teranonimkan; workspace soft-delete; media `PENDING_DELETE`.
- [ ] Jadwal aktif milik workspace dibatalkan dan job-nya dihapus dari antrean.
- [ ] Audit log tercatat tanpa menyimpan password.

### T-27 — Dashboard layout & `/dashboard`

- **Modul:** M3 — Workspace, Tim, RBAC & Notifikasi
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-17, T-21, T-25
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(dashboard)/layout.tsx`, `apps/web/src/app/(dashboard)/dashboard/page.tsx`, `apps/web/src/server/queries/dashboard.ts`, `apps/web/src/features/dashboard/**`, `apps/web/src/components/shared/{app-sidebar,topbar}.tsx`

**Deskripsi:** Layout dashboard: sidebar navigasi (Dashboard, Konten, Kalender, Halaman, Persetujuan [hanya Owner/Admin/Approver], Tim, Notifikasi, Pengaturan), topbar berisi nama workspace, menu user (profil, logout), dan banner verifikasi email; guard `requireWorkspaceMember()` di layout/query. Halaman `/dashboard` sebagai Server Component dengan query paralel (`Promise.all`): 5 jadwal terdekat, ringkasan publikasi 7 hari terakhir (berhasil/gagal), status koneksi Meta & Halaman (ada yang `NEEDS_RECONNECT`?), jumlah approval tertunda (bila berperan reviewer), dan checklist onboarding (hubungkan Meta → pilih Halaman → buat konten → jadwalkan) dengan progres. Panel yang datanya belum tersedia (modul berikutnya) tampil sebagai empty state, bukan error. Gunakan `Suspense` + skeleton untuk panel yang lambat.

**Kriteria selesai:**
- [ ] Hanya user login yang dapat mengakses; user tanpa keanggotaan diarahkan/ditolak.
- [ ] Menu role-aware; memuat workspace aktif dan logout berfungsi.
- [ ] Query dijalankan paralel (tidak waterfall) dan semua panel punya empty/error state.
- [ ] Slot notifikasi di topbar siap dipasang komponen dari T-28.

### T-28 — UI `/notifications` + badge polling TanStack Query

- **Modul:** M3 — Workspace, Tim, RBAC & Notifikasi
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-22, T-27
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/lib/query-client.tsx`, `apps/web/src/components/shared/notification-bell.tsx`, `apps/web/src/app/(dashboard)/notifications/page.tsx`, `apps/web/src/features/notifications/**`

**Deskripsi:** Pasang `QueryClientProvider` TanStack Query di client boundary dashboard. `NotificationBell` di topbar: polling `GET /api/notifications?unreadOnly=true` tiap 30 detik (`refetchInterval: 30000`, `refetchIntervalInBackground: false`, `staleTime: 10000`), badge jumlah belum dibaca, dropdown item terbaru dengan tautan, tombol "Tandai semua dibaca". Halaman `/notifications`: tab Semua/Belum dibaca, cursor pagination ("Muat lebih banyak"), tombol tandai dibaca per item dan semua, klik item menandai dibaca lalu navigasi ke `link`, empty state. Mutasi memakai Server Action lalu invalidate query.

**Kriteria selesai:**
- [ ] Badge ter-update ≤ 30 detik; polling berhenti saat tab tidak aktif.
- [ ] Tandai satu/semua dibaca memperbarui daftar dan jumlah belum dibaca.
- [ ] Hanya notifikasi milik user login yang tampil.
- [ ] Klik notifikasi mengarah ke `link` yang benar (konten, halaman, approval, pengaturan).

---

## M4 — Integrasi Meta: OAuth, Halaman, Webhook & Monitoring (T-29 – T-37)

### T-29 — `packages/meta`: HTTP client, klasifikasi error & mock

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-04, T-10
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/meta/package.json`, `packages/meta/tsconfig.json`, `packages/meta/src/client.ts`, `packages/meta/src/errors.ts`, `packages/meta/src/types.ts`, `packages/meta/src/index.ts`, `packages/meta/src/errors.test.ts`

**Deskripsi:** Buat paket `@autoposter/meta` (server-only): `MetaClient` dengan versi dari `META_GRAPH_VERSION`, base URL `https://graph.facebook.com/{version}` dan `https://graph-video.facebook.com/{version}`; timeout connect 10 detik dan read 60 detik (`AbortSignal`); helper `request<T>(path, { method, query, body, accessToken, formData })`; `fetch` dapat diinjeksi agar mudah di-mock di test. Parse error Graph API `{ error: { message, type, code, error_subcode, fbtrace_id } }` dan kembalikan `MetaApiError` yang membawa `httpStatus`, `code`, `subcode`, `fbtraceId`, `retryAfterSeconds`, serta flag `requestSent`. Sediakan `classifyMetaError()` dengan empat kategori: `AUTH` (mis. code 190/10/200/102, token kedaluwarsa/dicabut), `RETRYABLE` (HTTP 5xx, HTTP 429, rate limit Meta, error jaringan sebelum request terkirim), `PERMANENT` (media/format ditolak, konten melanggar kebijakan, Halaman nonaktif), dan `UNCERTAIN` (timeout/putus setelah body terkirim). Sediakan fixture respons + mock client untuk web dan worker test.

**Kriteria selesai:**
- [ ] Unit test memetakan contoh error tiap kategori dengan benar (AUTH, RETRYABLE, PERMANENT, UNCERTAIN).
- [ ] `Retry-After` diparse menjadi `retryAfterSeconds`; timeout membatalkan request dan ditandai `UNCERTAIN` bila request sudah terkirim.
- [ ] `App Secret` dan token tidak pernah di-log; paket tidak diimpor dari komponen client.
- [ ] Mock client/fixture dapat mengembalikan respons sukses dan error tanpa memanggil Meta sungguhan.

### T-30 — `packages/meta`: OAuth, long-lived token & daftar Halaman

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-29
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/meta/src/oauth.ts`, `packages/meta/src/pages.ts`, `packages/meta/src/constants.ts`, `packages/meta/src/oauth.test.ts`, `packages/meta/src/pages.test.ts`

**Deskripsi:** Implementasikan fungsi OAuth & Halaman:
- `buildLoginUrl({ state })` → dialog OAuth Meta dengan scope `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `publish_video` dan redirect URI dari env.
- `exchangeCodeForLongLivedUserToken({ code })` → (1) tukar `code` menjadi short-lived user token; (2) `GET /oauth/access_token?grant_type=fb_exchange_token&client_id&client_secret&fb_exchange_token=...` untuk long-lived user token; kembalikan `{ accessToken, expiresAt }`.
- `getMe(userToken)` → `GET /me?fields=id,name` (validasi token + ambil `fbUserId`).
- `listManagedPages(userToken)` → `GET /me/accounts?fields=id,name,picture,tasks,access_token&limit=100` dengan pagination cursor; hasil berisi `fbPageId`, `name`, `pictureUrl`, `tasks[]`, `pageAccessToken`, `canCreateContent` (task `CREATE_CONTENT` ada).
- `getPageInfo({ pageId, accessToken })` → `GET /{pageId}?fields=id,name,tasks,picture` untuk validasi token & izin Halaman.

**Kriteria selesai:**
- [ ] Unit test dengan mock: URL login memuat 4 scope & state; penukaran token berjalan 2 langkah dan menghasilkan `expiresAt`.
- [ ] `listManagedPages` menangani respons lebih dari satu halaman (pagination) dan menandai Halaman tanpa `CREATE_CONTENT` sebagai tidak bisa dipilih.
- [ ] `error_access_denied` dan token tidak valid menghasilkan error yang dapat diklasifikasikan (T-29).
- [ ] Tidak ada token/App Secret di log atau pesan error yang dikembalikan ke client.

### T-31 — Route OAuth: `/api/meta/oauth/start` & `/api/meta/oauth/callback`

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-11, T-14, T-21, T-30
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/api/meta/oauth/start/route.ts`, `apps/web/src/app/api/meta/oauth/callback/route.ts`, `apps/web/src/server/meta/oauth-state.ts`, `apps/web/src/server/meta/page-candidates.ts`, `apps/web/src/server/meta/oauth.test.ts`

**Deskripsi:**
- `GET /api/meta/oauth/start?workspaceId=`: `requireWorkspaceMember(["OWNER","ADMIN"])` + `requireVerifiedEmail()`; pastikan `workspaceId` = workspace aktif; hitung `MetaAccount` aktif (`CONNECTED`/`NEEDS_RECONNECT`) harus < 3 (jika penuh → redirect `/pages?error=meta_account_limit`); buat state `{ nonce, workspaceId, userId, exp: now + 10 menit }` yang ditandatangani HMAC (T-11), simpan di cookie `HttpOnly` `SameSite=Lax` `Secure` (produksi) `Path=/api/meta` `Max-Age=600`; redirect 302 ke dialog OAuth Meta.
- `GET /api/meta/oauth/callback?code=&state=&error=`: baca cookie state, verifikasi signature, expiry, nonce = `state` query, dan `userId` = user sesi saat ini; selalu hapus cookie state; bila `error=access_denied` atau error lain → redirect `/pages?connect=error&reason=...` tanpa menyimpan data; tukar `code` → long-lived user token (T-30); ambil `fbUserId`/`fbUserName`; enkripsi user token lalu upsert `MetaAccount` (`workspaceId + fbUserId`, status `CONNECTED`, `connectedById`, `lastCheckedAt`); panggil `listManagedPages` lalu simpan kandidat Halaman (termasuk token halaman terenkripsi) ke Redis key `meta:oauth:{workspaceId}:{metaAccountId}` TTL 10 menit; tulis audit `meta.account_connected`; redirect `/pages?connect=1&account={metaAccountId}`.

**Kriteria selesai:**
- [ ] State salah, kedaluwarsa, tidak cocok dengan sesi, atau cookie hilang → ditolak tanpa memanggil Meta.
- [ ] Akun ke-4 ditolak (limit 3 akun aktif).
- [ ] `access_denied` tidak menyimpan apa pun dan menampilkan pesan di `/pages`.
- [ ] Token user tersimpan terenkripsi (ciphertext/iv/tag/keyVersion), cookie state selalu dihapus setelah callback.
- [ ] Redirect sukses ke `/pages?connect=1`; error tidak membocorkan detail internal.

### T-32 — Server Actions `selectFacebookPages` & `syncFacebookPages`

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-11, T-13, T-21, T-30, T-31
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/server/actions/meta.ts`, `apps/web/src/server/meta/page-candidates.ts`, `apps/web/src/server/actions/meta.test.ts`

**Deskripsi:**
- `selectFacebookPages({ metaAccountId, fbPageIds[] })` (Owner/Admin): validasi akun milik workspace dan berstatus `CONNECTED`/`NEEDS_RECONNECT`; jumlah Halaman aktif workspace (`FacebookPage.status` `CONNECTED`/`NEEDS_RECONNECT`) setelah seleksi maks. 5; hanya Halaman dengan task `CREATE_CONTENT`; `fbPageId` yang sudah terhubung ke workspace lain ditolak 409 `PAGE_ALREADY_CONNECTED` (unik global); Halaman yang sudah ada di workspace yang sama diaktifkan kembali (reconnect); ambil data & token Halaman dari kandidat Redis (TTL 10 menit) atau panggil ulang `listManagedPages` bila kandidat kedaluwarsa; enkripsi Page token; simpan `FacebookPage` status `CONNECTED` + `tasks`, `name`, `pictureUrl`, `connectedAt`, `lastSyncedAt`; tulis audit; setelah Halaman `CONNECTED`, panggil recovery reconnect (T-37).
- `syncFacebookPages()` (Owner/Admin): untuk tiap `MetaAccount` aktif: validasi user token (`getMe`), ambil `listManagedPages`, perbarui Halaman terpilih (nama, foto, tasks, token terenkripsi, `lastSyncedAt`); token user tidak valid → `MetaAccount.status = NEEDS_RECONNECT`; Page token tidak valid / `CREATE_CONTENT` hilang / Halaman tidak ada di daftar → `FacebookPage.status = NEEDS_RECONNECT`; Halaman yang kembali valid → `CONNECTED` + jalankan recovery (T-37); tulis audit `meta.pages_synced`.

**Kriteria selesai:**
- [ ] Integration test: Halaman ke-6 ditolak; Halaman milik workspace lain → 409; Halaman tanpa `CREATE_CONTENT` ditolak.
- [ ] Kandidat Redis kedaluwarsa memicu ambil ulang daftar Halaman dengan token user.
- [ ] Sinkronisasi memperbarui metadata & token, dan menandai `NEEDS_RECONNECT` bila token/izin tidak valid.
- [ ] Token Halaman tersimpan terenkripsi; audit log tercatat untuk kedua aksi.

### T-33 — Server Actions `disconnectPage` & `disconnectMetaAccount`

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-21
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/server/actions/meta-disconnect.ts`, `apps/web/src/server/actions/meta-disconnect.test.ts`

**Deskripsi:** Hanya Owner/Admin.
- `disconnectPage({ pageId })`: validasi Halaman milik workspace; batalkan semua `PageSchedule` berstatus `SCHEDULED`/`HELD` pada Halaman tersebut (`CANCELLED` + `cancelledAt`) dan hapus delayed job-nya (`removePublishJob`); set `FacebookPage.status = DISABLED` dan kosongkan seluruh kolom token Halaman; tulis audit `meta.page_disconnected`.
- `disconnectMetaAccount({ metaAccountId })`: batalkan jadwal `SCHEDULED`/`HELD` pada semua Halaman milik akun tersebut + hapus job-nya; set semua Halaman akun `DISABLED` + kosongkan token Halaman; set `MetaAccount.status = REVOKED` + kosongkan user token; tulis audit `meta.account_disconnected`.
Catatan: penyelarasan status agregat `Content` setelah jadwal dibatalkan ditangani oleh `recomputeContentStatus` (T-48) dan job rekonsiliasi (T-53).

**Kriteria selesai:**
- [ ] Jadwal `SCHEDULED`/`HELD` berubah menjadi `CANCELLED`; jadwal `PUBLISHED`/`PROCESSING` tidak diubah.
- [ ] Delayed job terkait terhapus dari Redis.
- [ ] Token terenkripsi di DB menjadi `null`; data workspace lain tidak tersentuh.
- [ ] Audit log tercatat; action ditolak untuk role selain Owner/Admin.

### T-34 — UI `/pages`: koneksi Meta, pemilih Halaman & status koneksi

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-30, T-31, T-32, T-33
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(dashboard)/pages/page.tsx`, `apps/web/src/features/pages/**`, `apps/web/src/server/queries/pages.ts`

**Deskripsi:** Halaman `/pages`: daftar `MetaAccount` beserta Halaman terhubung (avatar, nama, badge status `CONNECTED`/`NEEDS_RECONNECT`/`DISABLED`/`REVOKED`, `tasks`, `lastSyncedAt`, jumlah jadwal aktif). Tombol "Hubungkan Facebook" untuk Owner/Admin dengan email terverifikasi, nonaktif + penjelasan bila kuota 3 akun / 5 Halaman penuh atau email belum terverifikasi. Saat `?connect=1`, tampilkan modal pemilih Halaman dari kandidat Redis: checkbox Halaman dengan `CREATE_CONTENT` (Halaman tanpa task dinonaktifkan + alasan), penghitung sisa kuota 5, konfirmasi → `selectFacebookPages`; bila kandidat kedaluwarsa tampilkan tombol "Muat ulang daftar Halaman" (panggil sinkronisasi). Tombol "Sinkronkan" (`syncFacebookPages`) dengan loading state. Tombol putuskan per Halaman/akun dengan dialog konfirmasi yang menjelaskan jadwal belum terbit akan dibatalkan. Banner pesan dari query string (OAuth ditolak, batas akun, kandidat kedaluwarsa). Anggota non-Owner/Admin hanya dapat melihat.

**Kriteria selesai:**
- [ ] Alur klik "Hubungkan Facebook" → OAuth → kembali → pilih Halaman → Halaman tersimpan berjalan end-to-end (dengan Meta di-mock).
- [ ] Kuota 3 akun & 5 Halaman tampil dan ditegakkan; tombol nonaktif dengan penjelasan.
- [ ] Status `NEEDS_RECONNECT` menampilkan tombol "Hubungkan ulang"; error 409 tampil jelas.
- [ ] UI mengikuti peran; empty state berisi langkah koneksi.

### T-35 — Webhook Meta `/api/meta/webhook`

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-22, T-29
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/api/meta/webhook/route.ts`, `packages/meta/src/webhook.ts`, `apps/web/src/server/meta/webhook-handler.ts`, `apps/web/src/server/meta/webhook.test.ts`

**Deskripsi:**
- `GET`: jika `hub.mode = subscribe` dan `hub.verify_token = META_WEBHOOK_VERIFY_TOKEN`, balas 200 dengan `hub.challenge` apa adanya; selain itu 403.
- `POST`: baca **raw body** (`await request.text()`) lalu verifikasi `X-Hub-Signature-256` (`sha256=<hex>`) memakai HMAC-SHA256 + `META_APP_SECRET` dan perbandingan timing-safe; tolak 401 bila tidak cocok sebelum parsing JSON. Untuk event `deauthorize` (objek `user`): cari `MetaAccount` berdasarkan `fbUserId`, set status `REVOKED`, kosongkan token, set Halaman terkait `NEEDS_RECONNECT` + kosongkan token Halaman, ubah `PageSchedule` `SCHEDULED` pada Halaman tersebut menjadi `HELD`, kirim notifikasi `NEEDS_RECONNECT` (T-22), tulis audit. Untuk event penghapusan data (`data_deletion`): tandai akun/Halaman terkait `REVOKED`/`NEEDS_RECONNECT`, tahan jadwal `SCHEDULED` → `HELD`, catat permintaan di audit log. Handler harus idempoten untuk event berulang dan membalas 200 dengan cepat.

**Kriteria selesai:**
- [ ] `GET` challenge membalas teks challenge; token verifikasi salah → 403.
- [ ] `POST` tanpa signature / signature salah → 401; raw body diverifikasi sebelum `JSON.parse`.
- [ ] `deauthorize` valid: akun `REVOKED`, token `null`, Halaman `NEEDS_RECONNECT`, jadwal `SCHEDULED` → `HELD`, notifikasi & audit tercatat.
- [ ] Event yang sama dikirim dua kali tidak menimbulkan notifikasi/audit ganda.

### T-36 — Worker `check-meta-connections` (setiap 6 jam)

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-22, T-30
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/src/jobs/check-meta-connections.ts`, `apps/worker/src/jobs/check-meta-connections.test.ts`

**Deskripsi:** Job repeatable (scheduler `check-meta-connections`, tiap 6 jam) memeriksa semua `MetaAccount` berstatus `CONNECTED`/`NEEDS_RECONNECT` dan `FacebookPage` berstatus `CONNECTED`/`NEEDS_RECONNECT`: dekripsi user token → `getMe()`; dekripsi Page token → `getPageInfo()` dan cek task `CREATE_CONTENT`; perbarui `lastCheckedAt`. Bila token user tidak valid/izin dicabut → `MetaAccount.status = NEEDS_RECONNECT`; bila token Halaman tidak valid, `CREATE_CONTENT` hilang, atau Halaman tidak dapat diakses → `FacebookPage.status = NEEDS_RECONNECT` dan semua `PageSchedule` berstatus `SCHEDULED` pada Halaman itu diubah menjadi `HELD`. Kirim notifikasi `NEEDS_RECONNECT` ke Owner/Admin (in-app + email sesuai preferensi) **hanya saat terjadi transisi** ke `NEEDS_RECONNECT` agar tidak spam tiap 6 jam. Error jaringan/transient tidak mengubah status (cukup di-log dan dicoba lagi di jadwal berikutnya); error AUTH yang menandai reconnect. Tulis audit.

**Kriteria selesai:**
- [ ] Test: token valid → tidak ada perubahan; token AUTH invalid → `NEEDS_RECONNECT` + jadwal `SCHEDULED` → `HELD` + notifikasi.
- [ ] Run berulang saat status sudah `NEEDS_RECONNECT` tidak mengirim notifikasi ganda.
- [ ] Error jaringan/timeout tidak menandai `NEEDS_RECONNECT`.
- [ ] Job selesai meski satu akun gagal (error diisolasi per akun/Halaman, dicatat ke log).

### T-37 — Reconnect recovery: jadwal `HELD` → `SCHEDULED` / `FAILED`

- **Modul:** M4 — Integrasi Meta
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-22, T-32
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/server/meta/reconnect-recovery.ts`, `apps/web/src/server/meta/reconnect-recovery.test.ts`, `apps/web/src/server/actions/meta.ts`

**Deskripsi:** Buat fungsi `recoverHeldSchedulesForPage(pageId)` dan panggil setiap kali Halaman kembali `CONNECTED` lewat `selectFacebookPages`/`syncFacebookPages`. Untuk setiap `PageSchedule` berstatus `HELD` pada Halaman tersebut:
- Jika `now <= scheduledFor + 60 menit`: ubah status ke `SCHEDULED`, kosongkan `nextAttemptAt`/`processingStartedAt`; jika `scheduledFor <= now` langsung enqueue `publish-page` (delay 0); jika masih di masa depan enqueue delayed job dengan `publishJobId(scheduleId, scheduledFor)` (deterministik, aman dari duplikat).
- Jika `now > scheduledFor + 60 menit`: ubah status ke `FAILED`, `lastErrorCode = "RECONNECT_TIMEOUT"`, `lastErrorUserMessage` ramah, `nextAttemptAt = null`; kirim notifikasi `PUBLISH_FAILED` ke pembuat konten + Owner/Admin.
- Tulis audit untuk tiap jadwal yang dipulihkan/digagalkan. Penyelarasan status agregat `Content` mengikuti `recomputeContentStatus` (T-48)/rekonsiliasi (T-53).

**Kriteria selesai:**
- [ ] Test dengan waktu terkontrol: jadwal dalam toleransi kembali `SCHEDULED` dan job ter-enqueue (segera bila sudah jatuh tempo).
- [ ] Jadwal lewat 60 menit menjadi `FAILED` dengan `RECONNECT_TIMEOUT` + notifikasi.
- [ ] Hanya jadwal `HELD` milik Halaman yang bersangkutan yang diproses; jadwal `PUBLISHED`/`CANCELLED` tidak disentuh.
- [ ] Idempoten: memanggil ulang tidak membuat job/notifikasi ganda.

---

## M5 — Konten, Media & AI Caption (T-38 – T-45)

### T-38 — `packages/storage`: R2 client (presign, head, stream, delete)

- **Modul:** M5 — Konten, Media & AI Caption
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-04, T-13
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/storage/package.json`, `packages/storage/tsconfig.json`, `packages/storage/src/client.ts`, `packages/storage/src/keys.ts`, `packages/storage/src/index.ts`, `packages/storage/src/storage.test.ts`

**Deskripsi:** Buat paket `@autoposter/storage` memakai AWS SDK v3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) dengan konfigurasi bucket privat R2 (`R2_ENDPOINT`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, region `auto`). Ekspor:
- `buildObjectKey({ workspaceId, mediaId, ext })` → `ws/{workspaceId}/{mediaId}/{uuid}.{ext}` (acak, tidak memakai nama file asli).
- `presignPut({ key, contentType, contentLength, expiresIn: 600 })` → presigned PUT yang mengikat `Content-Type` dan ukuran; berlaku 10 menit.
- `presignGet({ key, expiresIn })` → signed GET berumur pendek (default 15 menit untuk Meta; preview UI 10 menit).
- `headObject(key)` → `{ exists, contentLength, contentType }`.
- `getObjectStream(key)` → stream untuk worker (dipakai upload video).
- `deleteObject(key)` → idempoten untuk key yang sudah tidak ada.

**Kriteria selesai:**
- [ ] Unit test dengan mock S3: format object key benar dan tidak mengandung nama file asli.
- [ ] Presign PUT memuat `Content-Type` & `Content-Length` serta kedaluwarsa 600 detik; presign GET ≤ 15 menit.
- [ ] `deleteObject` idempoten; `headObject` mengembalikan `exists=false` untuk objek tidak ada.
- [ ] Tidak ada kredensial hardcoded maupun ACL `public-read`.

### T-39 — Route upload: `/api/uploads/presign` & `/api/uploads/[mediaId]/complete`

- **Modul:** M5 — Konten, Media & AI Caption
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-13, T-21, T-38
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/api/uploads/presign/route.ts`, `apps/web/src/app/api/uploads/[mediaId]/complete/route.ts`, `apps/web/src/server/media/upload-service.ts`, `packages/core/src/schemas/media.ts`, `apps/web/src/server/media/upload-service.test.ts`

**Deskripsi:**
- `POST /api/uploads/presign`: `requireWorkspaceMember(["OWNER","ADMIN","EDITOR"])`; rate limit presign 60/jam per user (T-12); validasi Zod body `{ contentId: uuid | null, filename, mimeType, sizeBytes, kind }`. Hanya MIME yang diizinkan (IMAGE: JPEG/PNG/WEBP; VIDEO: MP4/MOV) dan ukuran ≤ batas Meta yang dikonfigurasi di `constants.ts`. Bila `contentId` diisi: pastikan konten milik workspace, tidak soft-deleted, dan dapat diedit (bukan `PENDING_APPROVAL`, tidak punya jadwal `PROCESSING`/`PUBLISHED`). Buat baris `ContentMedia` berstatus `UPLOADING` (bila `contentId` null, kolom `contentId` nullable sampai di-attach lewat `saveContentDraft`), `storageKey` dari `buildObjectKey`, `sortOrder` berikutnya. Kembalikan `{ mediaId, uploadUrl, storageKey, expiresInSeconds: 600 }`.
- `POST /api/uploads/[mediaId]/complete`: `requireWorkspaceMember(["OWNER","ADMIN","EDITOR"])`; pastikan media milik workspace; panggil `headObject(storageKey)` dan cocokkan `contentLength` dengan `sizeBytes` tercatat; bila objek tidak ada/ukuran tidak cocok → set `FAILED`, balas 422 dengan pesan jelas. Bila cocok: isi `width`/`height` untuk gambar (mis. `image-size`) dan `durationSeconds` untuk video bila tersedia (opsional; `null` bila tidak bisa dibaca), ubah status ke `READY`, kembalikan `{ media: { id, status: "READY", urlPreview } }` (`urlPreview` = signed GET berumur pendek). Idempoten: pemanggilan ulang untuk media `READY` mengembalikan respons yang sama.

**Kriteria selesai:**
- [ ] MIME/ukuran tidak diizinkan ditolak (400/422) tanpa membuat baris media.
- [ ] Presigned URL berlaku 10 menit; browser dapat `PUT` langsung ke R2 tanpa melalui server.
- [ ] `complete` tanpa objek di R2 atau ukuran tidak cocok tidak pernah menjadi `READY`.
- [ ] Complete kedua idempoten; user workspace lain mendapat 404; rate limit presign mengembalikan 429 + `Retry-After`.

### T-40 — Server Actions konten: `saveContentDraft`, `saveMediaOrder`, versi & aturan edit per status

- **Modul:** M5 — Konten, Media & AI Caption
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-10, T-13, T-21, T-39
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/schemas/content.ts`, `apps/web/src/server/actions/content.ts`, `apps/web/src/server/content/versions.ts`, `apps/web/src/server/actions/content.test.ts`

**Deskripsi:** Implementasikan Server Actions konten (Editor+, Zod, transaksi, audit):
- `saveContentDraft({ contentId?, kind, title, brief, caption, tone, mediaIds, captionSource? })`:
  - **Create:** buat `Content` berstatus `DRAFT`, `authorId` = user, `kind` `PAGE_POST`/`PROFILE_POST`, buat `ContentVersion` v1 (`caption`, `mediaSnapshot`, `changeSource` `USER`/`AI`, `changedById`).
  - **Update — aturan edit per status:**
    - `DRAFT`/`REJECTED`/`APPROVED`: boleh diedit; `REJECTED` → `DRAFT`; perubahan pada `APPROVED` mengosongkan `approvedAt`/`approvedById` dan mengembalikan status ke `DRAFT` (perlu approval ulang).
    - `PENDING_APPROVAL`: tolak 409 `CONTENT_PENDING_APPROVAL`.
    - Ada jadwal `PROCESSING`: tolak 409 `CONTENT_PROCESSING`.
    - Ada jadwal `PUBLISHED`: tolak 409 `CONTENT_READ_ONLY`.
    - Ada jadwal `SCHEDULED`/`HELD` (tanpa `PROCESSING`/`PUBLISHED`): wajib `confirmCancelSchedules: true`; tanpa itu kembalikan 409 `SCHEDULES_WILL_BE_CANCELLED` beserta jumlah jadwal. Bila dikonfirmasi: batalkan jadwal `SCHEDULED`/`HELD` (`CANCELLED`, `cancelledAt`), hapus delayed job setelah commit, kosongkan approval, status → `DRAFT`.
    - Semua jadwal `FAILED` (tanpa `PUBLISHED`): boleh edit; status → `DRAFT`; baris `FAILED` dipertahankan.
  - **Media:** `mediaIds` harus milik workspace, status `READY`, belum terikat ke konten lain; urutan array menjadi `sortOrder`; media yang dikeluarkan dari konten ditandai `PENDING_DELETE`. Minimal caption atau satu media `READY` diperlukan sebelum submit/schedule (validasi di aksi submit/schedule).
  - **Versioning:** setiap perubahan caption/media membuat `ContentVersion` baru dan menaikkan `Content.version`; simpan hanya 5 versi terakhir (hapus yang lebih lama dalam transaksi yang sama); autosave tanpa perubahan tidak membuat versi baru (no-op).
- `saveMediaOrder({ contentId, mediaIds })`: validasi semua media milik konten, perbarui `sortOrder`, simpan versi bila urutan berubah.
- Tulis audit `content.created` / `content.updated`.

**Kriteria selesai:**
- [ ] Unit/integration test tiap status: `PENDING_APPROVAL`, `PROCESSING`, `PUBLISHED`, `SCHEDULED`/`HELD` (dengan & tanpa konfirmasi), `FAILED`, `APPROVED`, `REJECTED`.
- [ ] Edit terjadwal yang dikonfirmasi membatalkan jadwal non-terminal + menghapus job + mengosongkan approval.
- [ ] Jumlah `ContentVersion` tidak pernah > 5; save tanpa perubahan tidak menambah versi.
- [ ] Media workspace lain ditolak; audit log tercatat untuk create/update.

### T-41 — Server Action `deleteContent` (soft delete)

- **Modul:** M5 — Konten, Media & AI Caption
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-21, T-40
- **Estimasi:** 3 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/server/actions/content.ts`, `apps/web/src/server/actions/content.test.ts`

**Deskripsi:** `deleteContent({ contentId })` untuk Editor+: pastikan konten milik workspace; tolak 409 bila ada jadwal `PROCESSING`; batalkan semua jadwal `SCHEDULED`/`HELD` (`CANCELLED` + `cancelledAt`) dan hapus delayed job-nya (`removePublishJob`); set `Content.deletedAt`; semua `ContentMedia` milik konten → `PENDING_DELETE` (dibersihkan job cleanup T-61); bila ada `ProfileReminder` untuk konten → `CANCELLED`; tulis audit `content.deleted`. Riwayat `PageSchedule` berstatus `PUBLISHED` dipertahankan (tidak diubah).

**Kriteria selesai:**
- [ ] Konten dengan jadwal `PROCESSING` ditolak 409.
- [ ] Jadwal non-terminal menjadi `CANCELLED` dan job delayed terhapus.
- [ ] `deletedAt` terisi, media `PENDING_DELETE`, konten tidak muncul di daftar/kalender.
- [ ] Workspace lain mendapat 404; audit log tercatat.

### T-42 — `packages/ai`: OpenAI Responses wrapper + prompt builder

- **Modul:** M5 — Konten, Media & AI Caption
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-04, T-10, T-13
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/ai/package.json`, `packages/ai/tsconfig.json`, `packages/ai/src/client.ts`, `packages/ai/src/prompt.ts`, `packages/ai/src/schema.ts`, `packages/ai/src/index.ts`, `packages/ai/src/ai.test.ts`

**Deskripsi:** Buat paket `@autoposter/ai` dengan OpenAI Node SDK (`openai`). Fungsi `generateCaptions({ brief, tone, pageName?, hashtags?, images? })` memanggil **Responses API** dengan **structured output JSON Schema**: `{ variations: Array<{ caption: string, hashtags: string[] }> }` berisi tepat 3 variasi; model dari env `AI_MODEL`; `timeout` 30 detik; retry SDK maksimal 1 kali (`maxRetries: 1`). Prompt builder (bahasa Indonesia): brief, tone (`CASUAL`/`FORMAL`/`PROMO`), nama Halaman opsional, hashtag hanya saran, dilarang menambah klaim/fakta di luar brief, caption siap tempel di Facebook Page, patuhi batas panjang. `images` berisi URL signed GET R2 (TTL ≤ 15 menit) untuk media gambar; video tidak dikirim sebagai input visual (cukup brief). Petakan kegagalan menjadi error terklasifikasi (timeout/5xx = retryable, 4xx = non-retryable). Sediakan mock client untuk test.

**Kriteria selesai:**
- [ ] Unit test dengan OpenAI di-mock: mengembalikan 3 variasi tervalidasi schema; prompt memuat brief, tone, dan instruksi bahasa Indonesia.
- [ ] Timeout 30 detik dan maksimal 1 retry terverifikasi.
- [ ] Input gambar dikirim hanya untuk media gambar; email/token tidak pernah dikirim ke LLM.
- [ ] Error 4xx tidak di-retry; error 5xx/timeout dipetakan ke error retryable.

### T-43 — Route `/api/ai/captions`: kuota 30/hari, rate limit & pencatatan `AiGeneration`

- **Modul:** M5 — Konten, Media & AI Caption
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-12, T-13, T-21, T-42
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/api/ai/captions/route.ts`, `apps/web/src/server/ai/caption-service.ts`, `packages/core/src/schemas/ai.ts`, `apps/web/src/server/ai/caption-service.test.ts`

**Deskripsi:** `POST /api/ai/captions`: `requireWorkspaceMember(["OWNER","ADMIN","EDITOR"])`; rate limit burst 5/menit per user (T-12); validasi Zod body `{ contentId, brief, tone, pageId?: uuid | null, mediaIds?: uuid[] }` (brief tidak kosong; `contentId` milik workspace & tidak soft-deleted; `pageId` milik workspace; `mediaIds` milik konten/workspace). Cek kuota: jumlah `AiGeneration` dengan `status = "SUCCESS"` dan `quotaDate` = tanggal hari ini menurut **zona waktu workspace**; bila ≥ 30 → 429 `AI_QUOTA_EXCEEDED` sebelum memanggil LLM. Cegah race condition permintaan paralel (mis. `pg_advisory_xact_lock` per workspace+tanggal atau counter atomik) sehingga kuota tidak pernah terlampaui. Siapkan input: brief, tone, nama Halaman, dan URL signed GET untuk `mediaIds` berjenis gambar (video memakai brief). Panggil `generateCaptions`; sukses → simpan `AiGeneration(SUCCESS, quotaDate, promptTokens, completionTokens, model)`, balas `{ variations, usage: { used, limit: 30, remaining } }`; gagal → simpan `AiGeneration(FAILED)` (tidak memotong kuota), balas 502/504 dengan pesan ramah. **Tidak** mengubah `Content.caption` otomatis.

**Kriteria selesai:**
- [ ] Test kuota: 30 generate sukses → permintaan ke-31 mendapat 429 `AI_QUOTA_EXCEEDED`; generate `FAILED` tidak dihitung.
- [ ] `quotaDate` mengikuti zona waktu workspace (uji `Asia/Jakarta` vs UTC di sekitar pergantian hari).
- [ ] Rate limit burst 5/menit per user berfungsi.
- [ ] Permintaan paralel tidak dapat melampaui 30; `Content.caption` tidak berubah setelah endpoint dipanggil.
- [ ] Error LLM menghasilkan 502/504 dan tercatat `AiGeneration(FAILED)`.

### T-44 — UI `/content` & `/content/new` (daftar, form, upload R2, AI caption, autosave)

- **Modul:** M5 — Konten, Media & AI Caption
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-39, T-40, T-43
- **Estimasi:** 7 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(dashboard)/content/page.tsx`, `apps/web/src/app/(dashboard)/content/new/page.tsx`, `apps/web/src/features/content/**`, `apps/web/src/server/queries/content.ts`

**Deskripsi:**
- `/content`: daftar konten workspace (tidak termasuk soft-deleted) dengan kolom judul, jenis, status, pembuat, jadwal terdekat/Halaman, `updatedAt`; filter status, jenis (`PAGE_POST`/`PROFILE_POST`), dan Halaman; cursor pagination 20/halaman ("Muat lebih banyak"); tombol "Buat konten"; empty state.
- `/content/new`: form RHF + Zod: jenis konten, judul, brief, tone, caption (dengan hitung karakter); panel media dengan drag & drop upload: panggil `presign` → `PUT` langsung ke R2 via `XMLHttpRequest` (progress bar, paralel maks. 10 file) → `complete`; tampilkan thumbnail video/gambar, bisa hapus & urutkan. Tombol "Generate Caption AI" → `POST /api/ai/captions` dengan loading state, menampilkan 3 variasi + hashtag dan tombol "Pakai ini" untuk mengisi caption (tidak otomatis menyimpan); tampilkan sisa kuota dari `usage`. Autosave draft tiap 10 detik (debounce, single-flight, indikator "Menyimpan"/"Tersimpan", tidak mengirim bila tidak ada perubahan); tombol "Simpan draft"; setelah simpan sukses → redirect ke `/content/[id]`. Komponen berat (`"use client"`) dipisah dari Server Component halaman.

**Kriteria selesai:**
- [ ] Daftar konten: filter, pagination, dan empty state berfungsi; data workspace lain tidak pernah tampil.
- [ ] Upload berjalan langsung ke R2 (tidak melewati server) dengan progress dan validasi tipe/ukuran di client.
- [ ] Autosave 10 detik tidak membuat versi ganda saat tidak ada perubahan dan tidak menimpa input yang lebih baru.
- [ ] 3 variasi AI tampil, "Pakai ini" mengisi caption, `Content.caption` di DB baru berubah setelah pengguna menyimpan.

### T-45 — UI `/content/[id]`: editor, media, riwayat versi & status publikasi

- **Modul:** M5 — Konten, Media & AI Caption
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-40, T-41, T-44
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(dashboard)/content/[id]/page.tsx`, `apps/web/src/features/content/content-editor.tsx`, `apps/web/src/features/content/media-manager.tsx`, `apps/web/src/features/content/version-history.tsx`, `apps/web/src/server/queries/content-detail.ts`

**Deskripsi:** Halaman detail konten (404 untuk konten workspace lain atau soft-deleted):
- Header: judul, badge status, pembuat, tombol aksi sesuai status & peran (Simpan, Hapus dengan dialog konfirmasi, slot tombol "Ajukan Approval" untuk T-46, "Jadwalkan" untuk T-50, dan pengingat profil untuk T-58).
- Editor: caption, brief, tone, media manager (upload tambahan, hapus, urutkan ulang), preview bergaya postingan Facebook.
- Aturan edit di UI: `PENDING_APPROVAL` → editor terkunci dengan info; `PROCESSING` → edit diblokir; `PUBLISHED` → read-only + banner; bila server mengembalikan `SCHEDULES_WILL_BE_CANCELLED` saat menyimpan → tampilkan dialog konfirmasi "Perubahan akan membatalkan jadwal yang ada" lalu kirim ulang dengan `confirmCancelSchedules: true`.
- Panel status publikasi per Halaman (status `PageSchedule`, link permalink bila `PUBLISHED`, pesan error ramah bila `FAILED`, peringatan bila `uncertain`, waktu jadwal) — tombol ubah/batal/retry dipasang oleh T-50.
- Riwayat versi (5 terakhir): waktu, sumber perubahan (`USER`/`AI`/`SYSTEM`), caption & snapshot media.

**Kriteria selesai:**
- [ ] Semua guard status tampil dan ditegakkan server; konfirmasi pembatalan jadwal berfungsi.
- [ ] Simpan, upload tambahan, urutan media, dan hapus konten berfungsi; riwayat versi menampilkan maksimal 5 entri terbaru.
- [ ] Konten `PROFILE_POST` menyembunyikan aksi jadwal Halaman; konten workspace lain → 404.
- [ ] Slot aksi untuk approval (T-46), penjadwalan (T-50), dan pengingat profil (T-58) siap dipasang.

---

## M6 — Persetujuan, Penjadwalan & Kalender (T-46 – T-53)

### T-46 — Server Actions persetujuan: submit, approve, reject & auto-approve

- **Modul:** M6 — Persetujuan, Penjadwalan & Kalender
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-13, T-21, T-22, T-40
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/schemas/approval.ts`, `apps/web/src/server/actions/approvals.ts`, `apps/web/src/server/actions/approvals.test.ts`

**Deskripsi:** Implementasikan alur persetujuan (Zod, guard, transaksi, notifikasi, audit):
- `submitContentForApproval({ contentId })` (Editor+): konten milik workspace, tidak soft-deleted, status hanya `DRAFT` atau `REJECTED`; wajib `workspace.approvalRequired = true` (jika tidak → 422 `APPROVAL_NOT_REQUIRED`); minimal caption atau 1 media `READY` (jika tidak → 422 `CONTENT_EMPTY`). Cari reviewer eligible: anggota workspace dengan peran `OWNER`/`ADMIN`/`APPROVER` yang `userId`-nya ≠ pengaju. Jika tidak ada → 422 `NO_ELIGIBLE_APPROVER`. Ubah status → `PENDING_APPROVAL`, set `submittedAt`, buat `ContentApproval` (`requestedById`, `requestedAt`), kirim notifikasi `APPROVAL_REQUESTED` ke semua reviewer eligible selain pengaju, audit `approval.submitted`.
- `approveContent({ contentId, note? })` : aktor harus `OWNER`/`ADMIN`/`APPROVER` dan **bukan** `requestedById` pengajuan aktif (jika pengaju → 403 `SELF_APPROVAL_FORBIDDEN`); status harus `PENDING_APPROVAL`. Isi `ContentApproval` (`reviewerId`, `decision = APPROVED`, `note`, `decidedAt`); `Content.status = APPROVED`, `approvedById`, `approvedAt = now()`; notifikasi `APPROVAL_DECIDED` ke pengaju; audit `approval.approved`.
- `rejectContent({ contentId, note })`: catatan wajib (Zod min. 1 karakter); aturan aktor sama; status `PENDING_APPROVAL`. Isi keputusan `REJECTED` + `note`; `Content.status = REJECTED`, kosongkan `approvedAt`/`approvedById`; notifikasi `APPROVAL_DECIDED`; audit `approval.rejected`. Saat editor menyimpan perubahan pada konten `REJECTED`, `saveContentDraft` (T-40) mengembalikannya ke `DRAFT`.
- Helper `autoApproveIfNotRequired(tx, content, actorId)` untuk `approvalRequired = false`: dipanggil oleh `scheduleContent` (T-49) — set `approvedAt = now()`, `approvedById = null`, tulis audit `content.auto_approved`.

**Kriteria selesai:**
- [ ] Test: submit hanya dari `DRAFT`/`REJECTED`, butuh konten non-kosong, dan gagal `NO_ELIGIBLE_APPROVER` bila tidak ada reviewer.
- [ ] Pengaju tidak bisa menyetujui/menolak pengajuannya sendiri (403); role Editor/Approver tanpa izin ditolak sesuai matriks.
- [ ] Approve mengisi field dan mengirim notifikasi; reject tanpa catatan ditolak.
- [ ] Riwayat `ContentApproval` tersimpan; audit log tercatat untuk submit/approve/reject/auto-approve.

### T-47 — UI `/approvals`: antrean persetujuan & riwayat keputusan

- **Modul:** M6 — Persetujuan, Penjadwalan & Kalender
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-45, T-46
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(dashboard)/approvals/page.tsx`, `apps/web/src/features/approvals/**`, `apps/web/src/server/queries/approvals.ts`

**Deskripsi:** Halaman `/approvals`:
- Tab **Menunggu persetujuan** (Owner/Admin/Approver): daftar konten `PENDING_APPROVAL` di workspace, urut `submittedAt`, berisi judul, pengaju, waktu, ringkasan caption, jumlah media. Tombol "Tinjau" membuka dialog/detail berisi caption lengkap, preview media, info versi, dan field catatan; tombol "Setujui" dan "Tolak" (catatan wajib saat menolak). Tombol "Setujui" dinonaktifkan dengan penjelasan bila aktor adalah pengaju sendiri.
- Tab **Riwayat**: daftar `ContentApproval` yang sudah diputuskan (hasil, reviewer, waktu, catatan) dengan cursor pagination.
- Editor yang membuka `/approvals` melihat daftar pengajuannya sendiri beserta status (read-only, tanpa tombol keputusan).
- Setelah aksi: refresh data + toast; empty state yang informatif.

**Kriteria selesai:**
- [ ] Akses per peran ditegakkan di server (Editor tidak bisa melihat antrean yang bukan miliknya atau memanggil action keputusan).
- [ ] Tombol setujui nonaktif untuk pengaju dan server tetap menolak bila dipanggil langsung.
- [ ] Tolak tanpa catatan ditolak; daftar & riwayat ter-update setelah keputusan.
- [ ] Pagination riwayat dan empty state berfungsi.

### T-48 — `recomputeContentStatus`: state machine status konten & pemasangan di semua call site

- **Modul:** M6 — Persetujuan, Penjadwalan & Kalender
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-40
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/content-state.ts`, `packages/core/src/content-state.test.ts`, `apps/web/src/server/content/recompute-status.ts`, call site di `content.ts`, `schedule.ts`, `meta-disconnect.ts`, `reconnect-recovery.ts`, `content-delete.ts`

**Deskripsi:** Implementasikan fungsi murni `deriveContentStatus({ schedules, approvedAt })` di `packages/core/src/content-state.ts`:
- semua jadwal `PUBLISHED` → `PUBLISHED`;
- semua jadwal `FAILED` → `FAILED`;
- ada `PUBLISHED` dan sisanya `FAILED`/`CANCELLED`, tanpa yang berjalan → `PARTIALLY_PUBLISHED`;
- masih ada `SCHEDULED`/`HELD`/`PROCESSING` → `PROCESSING` bila ada yang `PROCESSING`, selain itu `SCHEDULED`;
- tidak ada jadwal aktif (semua `CANCELLED`) atau belum ada jadwal → `APPROVED` bila `approvedAt != null`, selain itu `DRAFT`.

Buat helper server `recomputeContentStatus(tx, contentId)` yang membaca `PageSchedule` + `approvedAt` di dalam transaksi lalu meng-update `Content.status` bila berubah. Pasang helper ini di semua mutasi yang mengubah `PageSchedule`/approval: `saveContentDraft` (edit yang membatalkan jadwal), `deleteContent`, `disconnectPage`/`disconnectMetaAccount` (T-33), `recoverHeldSchedulesForPage` (T-37), `scheduleContent`/`updateSchedule`/`cancelSchedule`/`retrySchedule` (T-49), job rekonsiliasi (T-53), dan worker publikasi (T-54/T-56).

**Kriteria selesai:**
- [ ] Unit test exhaustive: semua `PUBLISHED`; semua `FAILED`; `PUBLISHED`+`FAILED`; `PUBLISHED`+`CANCELLED`; `PUBLISHED`+`SCHEDULED`; `PROCESSING`; `SCHEDULED`; `HELD`; `FAILED`+`CANCELLED`; semua `CANCELLED` dengan/tanpa approval valid; belum ada jadwal.
- [ ] Integration test: membatalkan jadwal terakhir mengembalikan status konten ke `APPROVED` (bila approval valid) atau `DRAFT`.
- [ ] Semua call site terdaftar memanggil helper di transaksi yang sama; tidak ada update status konten manual di luar helper.

### T-49 — Server Actions penjadwalan: buat, ubah, batal, retry manual

- **Modul:** M6 — Persetujuan, Penjadwalan & Kalender
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-13, T-14, T-21, T-40, T-48
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/schemas/schedule.ts`, `apps/web/src/server/actions/schedule.ts`, `apps/web/src/server/scheduling/enqueue.ts`, `apps/web/src/server/actions/schedule.test.ts`

**Deskripsi:**
- `scheduleContent({ contentId, pageIds[], scheduledFor, timezone })` (Editor+):
  - Validasi konten milik workspace, tidak soft-deleted, `kind = PAGE_POST`; bukan `PENDING_APPROVAL`/`REJECTED`/`PROCESSING`; tidak punya jadwal `PUBLISHED` (read-only) atau `PROCESSING` (409 `SCHEDULE_NOT_EDITABLE`).
  - `pageIds` 1–5, tanpa duplikat, semuanya `FacebookPage.status = CONNECTED` milik workspace (`NEEDS_RECONNECT` → 422 `PAGE_NEEDS_RECONNECT`).
  - `scheduledFor >= now + 10 menit` (UTC) → 422 `SCHEDULE_TOO_SOON`; wajib ada caption atau minimal 1 media `READY`.
  - Persetujuan: jika `approvalRequired = true`, konten harus punya `approvedAt != null` → jika tidak 422 `APPROVAL_REQUIRED`; jika `approvalRequired = false`, boleh dari `DRAFT` dan panggil `autoApproveIfNotRequired` (T-46, audit `content.auto_approved`).
  - Dalam satu transaksi: untuk tiap Halaman, upsert `PageSchedule` unik `(contentId, pageId)` — baris `CANCELLED`/`FAILED` diaktifkan kembali, baris `SCHEDULED`/`HELD` dijadwalkan ulang; set `status = SCHEDULED`, `scheduledFor`, reset `autoRetryCount = 0`, `nextAttemptAt = null`, `uncertain = false`, field error = null, `cancelledAt = null`; panggil `recomputeContentStatus`; audit `schedule.created`.
  - Setelah commit: hapus job lama (berdasarkan `scheduledFor` lama) lalu enqueue `publish-page` dengan `jobId = publishJobId(scheduleId, scheduledForMs)`, `delay = max(0, scheduledFor - now)`, payload `{ scheduleId, scheduledFor }`. Jika enqueue gagal: jangan rollback DB, log error; job rekonsiliasi (T-53) akan mengambil alih.
- `updateSchedule({ scheduleId, scheduledFor })`: hanya `SCHEDULED`/`FAILED` (selain itu 409 `SCHEDULE_NOT_EDITABLE`); Halaman harus `CONNECTED` (jika `NEEDS_RECONNECT` → 409 `PAGE_NEEDS_RECONNECT`); waktu baru ≥ now + 10 menit (`SCHEDULE_TOO_SOON`); reset `autoRetryCount = 0`, `uncertain = false`, field error, `nextAttemptAt = null`; set `status = SCHEDULED`, `scheduledFor`; recompute; audit `schedule.updated`; setelah commit hapus job lama & enqueue job baru.
- `cancelSchedule({ scheduleId })`: hanya `SCHEDULED`/`HELD`/`FAILED`; `PROCESSING`/`PUBLISHED` → 409; set `CANCELLED`, `cancelledAt`; hapus delayed job; recompute; audit `schedule.cancelled`.
- `retrySchedule({ scheduleId, confirmUncertain? })`: hanya `FAILED`; Halaman harus `CONNECTED` (jika `NEEDS_RECONNECT`/`DISABLED` → 409 `PAGE_NEEDS_RECONNECT`); bila `uncertain = true` dan `confirmUncertain !== true` → 422 `UNCERTAIN_CONFIRMATION_REQUIRED`; set `status = SCHEDULED`, `scheduledFor = now()`, reset `autoRetryCount = 0`, `uncertain = false`, field error = null, `nextAttemptAt = null`, `cancelledAt = null`; recompute; audit `schedule.retried`; hapus job lama & enqueue job segera (delay 0).

**Kriteria selesai:**
- [ ] Test validasi: 9 menit ditolak, 10 menit diterima; 0 atau 6 Halaman ditolak; `pageIds` duplikat ditolak; Halaman `NEEDS_RECONNECT` ditolak.
- [ ] Approval wajib vs auto-approve (`audit content.auto_approved`); baris `CANCELLED`/`FAILED` dipakai ulang (tidak membuat duplikat).
- [ ] Status konten dihitung ulang; job lama dihapus dan job baru memakai `jobId` deterministik; kegagalan enqueue tidak membatalkan commit DB.
- [ ] Retry `uncertain` tanpa konfirmasi ditolak; semua aksi menolak akses lintas workspace dan menulis audit.

### T-50 — UI penjadwalan di `/content/[id]` (dialog jadwal, ubah, batal, retry)

- **Modul:** M6 — Persetujuan, Penjadwalan & Kalender
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-45, T-49
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/features/content/schedule-dialog.tsx`, `apps/web/src/features/content/schedule-list.tsx`, `apps/web/src/app/(dashboard)/content/[id]/page.tsx`

**Deskripsi:** Pasang aksi penjadwalan di halaman detail konten (`PAGE_POST`):
- Dialog **"Jadwalkan"**: pilih satu atau beberapa Halaman `CONNECTED` (checkbox, maks. 5; Halaman `NEEDS_RECONNECT`/`DISABLED` ditampilkan nonaktif dengan alasan), datetime picker dengan info zona waktu workspace/pengguna, peringatan bila < 10 menit dari sekarang (validasi client; server tetap menolak bypass), info bila Halaman terpilih sudah punya jadwal `CANCELLED`/`FAILED` (akan diaktifkan kembali).
- Panel **status publikasi per Halaman** (`schedule-list.tsx`): badge status, waktu jadwal, permalink bila `PUBLISHED`, pesan error ramah + kode bila `FAILED`, peringatan `uncertain`; tombol "Ubah waktu" (hanya `SCHEDULED`/`FAILED`), "Batalkan" (konfirmasi; nonaktif untuk `PROCESSING`/`PUBLISHED`), "Coba lagi" (hanya `FAILED`; bila `uncertain` tampilkan peringatan "Periksa Halaman Facebook dulu — konten mungkin sudah terbit" dan wajib centang konfirmasi sebelum mengirim `confirmUncertain: true`), badge `HELD` dengan info "perlu reconnect".
- Setelah aksi sukses: refresh data + toast; error server ditampilkan di dialog.

**Kriteria selesai:**
- [ ] Alur jadwalkan multi-Halaman berjalan dan validasi 10 menit tampil di UI.
- [ ] Halaman non-`CONNECTED` tidak bisa dipilih; aksi context-aware sesuai status jadwal.
- [ ] Konfirmasi `uncertain` diwajibkan sebelum retry; permalink bisa diklik.
- [ ] Status konten di header ikut berubah setelah aksi.

### T-51 — Calendar API `/api/calendar` & query server

- **Modul:** M6 — Persetujuan, Penjadwalan & Kalender
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-13, T-21
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/api/calendar/route.ts`, `apps/web/src/server/queries/calendar.ts`, `packages/core/src/schemas/calendar.ts`, `apps/web/src/server/queries/calendar.test.ts`

**Deskripsi:** `GET /api/calendar?from=&to=&pageId=&status=`: `requireWorkspaceMember()`; validasi rentang maksimal 62 hari (lebih dari itu → 400) dan format waktu ISO (diinterpretasikan dalam zona waktu workspace bila tanpa offset); query `PageSchedule` dalam rentang `scheduledFor` join `Content` (id, title, status, kind) dan `FacebookPage` (id, nama), dengan filter `pageId` & `status`, tanpa konten soft-deleted; sertakan `ProfileReminder` konten `PROFILE_POST` dengan `remindAt` dalam rentang; hanya workspace aktif. Kembalikan `{ items: [{ type: "PAGE_SCHEDULE" | "PROFILE_REMINDER", id, contentId, contentTitle, contentStatus, pageId?, pageName?, scheduledFor?, remindAt?, status, uncertain? }] }` terurut waktu. Query server yang sama dipakai halaman `/calendar`.

**Kriteria selesai:**
- [ ] Rentang > 62 hari ditolak 400; rentang pas 62 hari diterima.
- [ ] Isolasi workspace: data workspace lain tidak pernah ikut.
- [ ] Filter `pageId` & `status` bekerja; event `ProfileReminder` ikut tampil.
- [ ] Konten soft-deleted tidak muncul; waktu dikirim dalam UTC + zona waktu workspace.

### T-52 — UI `/calendar`: bulan, minggu, daftar & filter

- **Modul:** M6 — Persetujuan, Penjadwalan & Kalender
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-28, T-51
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(dashboard)/calendar/page.tsx`, `apps/web/src/features/calendar/**`

**Deskripsi:** Halaman `/calendar`: tampilan bulan (default), minggu, dan daftar; navigasi sebelumnya/berikutnya/hari ini; filter Halaman & status (`PageSchedule.status` + jenis event); event ditempatkan pada tanggal yang benar menurut zona waktu workspace/pengguna, dengan warna badge per status (`SCHEDULED`, `PROCESSING`, `HELD`, `PUBLISHED`, `FAILED`, `CANCELLED`, pengingat profil); klik event membuka popover/detail (judul konten, Halaman, waktu, status, tautan ke `/content/[id]`); tombol "Buat konten" ke `/content/new`. Data diambil dari `/api/calendar` via TanStack Query untuk rentang tampilan (≤ 62 hari; bulanan mengambil buffer minggu), `staleTime` 15–30 detik; polling 5–10 detik hanya bila ada item `PROCESSING` pada rentang dan tab aktif (`refetchIntervalInBackground: false`). Komponen kalender di-`dynamic import`; skeleton saat memuat; empty state; di mobile tampilan daftar jadi default.

**Kriteria selesai:**
- [ ] Navigasi bulan/minggu/daftar dan filter berfungsi.
- [ ] Event 23:30 UTC tampil di tanggal yang benar untuk zona waktu `Asia/Jakarta`.
- [ ] Polling berhenti saat tidak ada item aktif / tab background.
- [ ] Klik event mengarah ke detail konten yang benar; data workspace lain tidak tampil.

### T-53 — Worker `reconcile-due-schedules` (setiap menit)

- **Modul:** M6 — Persetujuan, Penjadwalan & Kalender
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-48, T-49
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/src/jobs/reconcile-due-schedules.ts`, `apps/worker/src/jobs/reconcile-due-schedules.test.ts`

**Deskripsi:** Job repeatable tiap 60 detik (scheduler `reconcile-due-schedules`), idempoten dan aman untuk banyak replika worker:
- `PageSchedule` berstatus `SCHEDULED` dengan `scheduledFor <= now` dan `scheduledFor > now - 60 menit`: pastikan job `publish-page` tersedia (cek job dengan `publishJobId(scheduleId, scheduledForMs)`; enqueue bila hilang, delay 0).
- `SCHEDULED` dengan `scheduledFor <= now - 60 menit` → `FAILED` (`lastErrorCode = "PAST_TOLERANCE"`, pesan ramah, `nextAttemptAt = null`), recompute status konten, notifikasi `PUBLISH_FAILED`.
- `PROCESSING` dengan `processingStartedAt < now - 5 menit` → anggap tidak pasti: set `FAILED`, `uncertain = true`, `lastErrorCode = "UNCERTAIN"`, `nextAttemptAt = null`, buat `PublishAttempt(outcome = UNCERTAIN)` bila percobaan berjalan belum tercatat, recompute, notifikasi "Periksa Halaman sebelum mencoba lagi".
- Rekonsiliasi `ProfileReminder` berstatus `SCHEDULED`/`REMINDED` yang jatuh tempo dan belum terkirim: enqueue job `profile-reminder` bila belum ada (jobId deterministik; detail di T-57).
- Recompute status konten yang tidak konsisten (mis. konten `SCHEDULED`/`PROCESSING` tanpa jadwal aktif) memakai `recomputeContentStatus`.
- Proses per batch (mis. 100 baris per run, `FOR UPDATE SKIP LOCKED` atau update bersyarat) agar tidak saling mengunci.

**Kriteria selesai:**
- [ ] Test dengan waktu terkontrol: jadwal jatuh tempo dalam toleransi di-enqueue tepat sekali (idempoten).
- [ ] `scheduledFor` lewat 60 menit → `FAILED`/`PAST_TOLERANCE` + notifikasi; `PROCESSING` macet > 5 menit → `FAILED`/`uncertain` + `PublishAttempt`.
- [ ] Dua instance job berjalan bersamaan tidak membuat job/notifikasi ganda.
- [ ] Status konten yang tidak konsisten diselaraskan kembali; reminder jatuh tempo ter-enqueue.

---

## M7 — Worker Publikasi & Konten Profil (T-54 – T-58)

### T-54 — Worker `publish-page`: klaim atomik & validasi prasyarat

- **Modul:** M7 — Worker Publikasi & Konten Profil
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-29, T-48, T-49
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/src/workers/publisher.worker.ts`, `apps/worker/src/publish/claim.ts`, `apps/worker/src/publish/publish-schedule.ts`, `apps/worker/src/publish/claim.test.ts`

**Deskripsi:** Buat modul publikasi di worker untuk queue `publish-page` (concurrency dari `PUBLISH_CONCURRENCY`, default 5; `attempts: 1` di BullMQ):
- Validasi payload Zod `{ scheduleId, scheduledFor }`; muat `PageSchedule`.
- **Cek stale:** bila status bukan `SCHEDULED` atau `scheduledFor` di DB ≠ payload → selesai tanpa aksi.
- **Klaim atomik:** `UPDATE page_schedules SET status='PROCESSING', processing_started_at=now(), attempt_count=attempt_count+1 WHERE id=? AND status='SCHEDULED' AND scheduled_for <= now() RETURNING *` (raw SQL/`updateMany` + ambil ulang). Jika 0 baris → no-op (job ganda tidak memproses dua kali).
- Bila `now > scheduledFor + 60 menit` → set `FAILED` (`PAST_TOLERANCE`), recompute status konten, kirim notifikasi, selesai tanpa publikasi.
- **Validasi prasyarat:** konten tidak soft-deleted dan masih `PAGE_POST`; Halaman `CONNECTED` (bila `NEEDS_RECONNECT` → jadwal `HELD`; bila `DISABLED` → `FAILED` permanen); semua media berstatus `READY` (selain itu `FAILED` permanen); token Halaman didekripsi hanya di memori proses (tidak pernah di-log).
- Buat baris `PublishAttempt` (`attemptNo = attemptCount`, `startedAt = now()`, `trigger = attemptCount === 1 ? "AUTO" : autoRetryCount > 0 ? "RETRY" : "MANUAL"`). Panggilan HTTP ke Meta terjadi **di luar transaksi DB**.

**Kriteria selesai:**
- [ ] Test: job stale / jadwal sudah bukan `SCHEDULED` → tidak ada panggilan Meta.
- [ ] Dua job dengan payload sama diproses bersamaan: hanya satu yang berhasil klaim (`PROCESSING`), lainnya no-op.
- [ ] `attemptCount` bertambah satu; `PublishAttempt` dibuat dengan nomor & trigger benar.
- [ ] Jadwal lewat 60 menit → `FAILED`/`PAST_TOLERANCE`; Halaman `NEEDS_RECONNECT` → `HELD`; Halaman `DISABLED`/media tidak `READY` → `FAILED`; token tidak muncul di log.

### T-55 — `packages/meta` publishing: feed, foto, multi-foto & video resumable

- **Modul:** M7 — Worker Publikasi & Konten Profil
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-29, T-30, T-38
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/meta/src/publish.ts`, `packages/meta/src/video-upload.ts`, `packages/meta/src/publish.test.ts`

**Deskripsi:** Tambahkan fungsi publikasi ke `@autoposter/meta` (semua memakai `META_GRAPH_VERSION`, timeout T-29, klasifikasi error T-29):
- **Teks/tautan:** `POST /{pageId}/feed` dengan `message = caption` (URL di caption otomatis menjadi tautan).
- **1 foto:** `POST /{pageId}/photos` dengan `url` = signed GET R2 (TTL 15 menit, dapat diakses Meta) dan `caption`.
- **Multi-foto (semua gambar):** untuk tiap foto `POST /{pageId}/photos` dengan `published=false` + `url`, kumpulkan `photo_id`; lalu `POST /{pageId}/feed` dengan `message = caption` dan `attached_media[i] = { media_fbid: "<photo_id>" }`.
- **1 video:** resumable upload ke Meta Video API — `POST https://graph-video.facebook.com/{version}/{pageId}/videos` fase `start` (`upload_phase=start`, `file_size` → `upload_session_id`, `start_offset`, `end_offset`), fase `transfer` per chunk (stream dari R2 `getObjectStream`), fase `finish` dengan `description = caption` → ID video.
- Kembalikan `{ externalPostId, permalinkUrl: "https://www.facebook.com/{postId}" }`. V1 tidak mencampur gambar dan video dalam satu konten. Tandai error dengan `requestSent` agar bisa dibedakan `RETRYABLE` vs `UNCERTAIN`.

**Kriteria selesai:**
- [ ] Test dengan mock fetch: teks memanggil `/feed`; 1 foto memanggil `/photos` dengan `url` + `caption`; multi-foto memanggil `/photos` (`published=false`) berurutan lalu `/feed` dengan `attached_media`.
- [ ] Video menjalankan fase start → transfer (chunk benar) → finish dengan `description = caption`.
- [ ] Signed GET URL video/foto ber-TTL ≤ 15 menit; ID pos dikembalikan bersama `permalinkUrl`.
- [ ] Error di tiap langkah membawa klasifikasi yang benar dan flag `requestSent`.

### T-56 — Outcome publikasi: retry otomatis, auth error, uncertain, notifikasi & audit

- **Modul:** M7 — Worker Publikasi & Konten Profil
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-22, T-38, T-48, T-54, T-55
- **Estimasi:** 7 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/src/workers/publisher.worker.ts`, `apps/worker/src/publish/outcome.ts`, `apps/worker/src/publish/retry-policy.ts`, `apps/worker/src/publish/outcome.test.ts`

**Deskripsi:** Lengkapi worker `publish-page` (hasil panggilan T-55) dengan tabel keputusan:
- **Sukses (respons berisi ID):** `PublishAttempt(SUCCESS, httpStatus, externalPostId, finishedAt)`; `PageSchedule` → `PUBLISHED`, isi `externalPostId`, `permalinkUrl`, `publishedAt`, bersihkan field error & `nextAttemptAt`; recompute status konten; notifikasi `PUBLISH_SUCCESS` (pembuat konten, in-app saja); audit `publish.succeeded`.
- **Error sementara sebelum request terkirim** (network error sebelum kirim, HTTP 5xx, HTTP 429, rate limit Meta): `PublishAttempt(RETRYABLE_ERROR)`; jika `autoRetryCount < 3`: `autoRetryCount++`, `delay = max(backoff[autoRetryCount] = 1/5/15 menit, Retry-After Meta)`, `scheduledFor = now() + delay`, `nextAttemptAt = scheduledFor`, `status = SCHEDULED`, `processingStartedAt = null`, simpan error terakhir, enqueue delayed job `publish-page` dengan `publishJobId(scheduleId, scheduledForMs)`; recompute (tetap `SCHEDULED`). Jika sudah 3 retry → `FAILED` (`RETRY_EXHAUSTED`), `nextAttemptAt = null`, recompute, notifikasi `PUBLISH_FAILED` (in-app + email sesuai preferensi) ke pembuat konten & Owner/Admin, audit `publish.failed`. (Catatan: `scheduledFor` di-update ke waktu percobaan berikutnya agar selaras dengan `publishJobId` deterministik dan rekonsiliasi.)
- **Error kredensial/izin (AUTH):** `PublishAttempt(PERMANENT_ERROR)`; `FacebookPage.status = NEEDS_RECONNECT` (dan `MetaAccount.status = NEEDS_RECONNECT` bila masalah user token); jadwal ini **dan** semua `PageSchedule` berstatus `SCHEDULED` di Halaman tersebut → `HELD`, `processingStartedAt = null`; recompute; notifikasi `NEEDS_RECONNECT` ke Owner/Admin (in-app + email); audit.
- **Error permanen konten/media:** `PublishAttempt(PERMANENT_ERROR)`; `status = FAILED`, `lastErrorCode`, `lastErrorUserMessage` (ramah) + detail teknis di `lastErrorMessage`, `nextAttemptAt = null`; recompute; notifikasi `PUBLISH_FAILED`; audit; tanpa retry otomatis.
- **Tidak pasti (`UNCERTAIN`):** read timeout setelah body terkirim, koneksi putus setelah request terkirim: `PublishAttempt(UNCERTAIN)`; `status = FAILED`, `uncertain = true`, `lastErrorCode = "UNCERTAIN"`, `nextAttemptAt = null`; **tidak retry otomatis**; recompute; notifikasi "Periksa Halaman sebelum mencoba lagi"; audit.
- Email memakai idempotency key Resend, mis. `publish-failed/{scheduleId}/{attemptNo}`. Exception tak terduga: log, biarkan jadwal `PROCESSING` agar ditandai `UNCERTAIN` oleh rekonsiliasi (T-53) setelah 5 menit.

**Kriteria selesai:**
- [ ] Test tiap kategori: sukses; retryable (backoff 1/5/15 menit, `Retry-After` dihormati, maks. 3 retry lalu `RETRY_EXHAUSTED`); AUTH (Halaman `NEEDS_RECONNECT`, semua jadwal `SCHEDULED` di Halaman → `HELD`, notifikasi reconnect); permanen (`FAILED` tanpa retry); `UNCERTAIN` (`FAILED` + `uncertain = true`, tanpa retry otomatis).
- [ ] Sukses tidak pernah mengirim email (hanya in-app); kegagalan mengirim email sesuai preferensi dengan idempotency key benar.
- [ ] Status konten dihitung ulang di semua cabang; audit tercatat.
- [ ] Tidak ada transaksi DB yang menahan panggilan HTTP Meta.

### T-57 — Worker `profile-reminder`: pengingat konten profil pribadi

- **Modul:** M7 — Worker Publikasi & Konten Profil
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-22, T-53
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/src/workers/reminder.worker.ts`, `apps/worker/src/jobs/send-profile-reminder.ts`, `apps/worker/src/jobs/send-profile-reminder.test.ts`

**Deskripsi:** Worker untuk queue `profile-reminder`, payload `{ reminderId, phase: "FIRST" | "SECOND" }`, jobId deterministik `profile-reminder:{reminderId}:{phase}:{dueAtMs}`:
- **Fase `FIRST`** (saat `remindAt` jatuh tempo): muat `ProfileReminder` + `Content` + pembuat konten; abaikan bila status sudah `POSTED`/`CANCELLED`, atau enqueue ulang jika belum jatuh tempo; bila `firstSentAt` sudah terisi → no-op (idempoten). Kirim notifikasi in-app `PROFILE_REMINDER` untuk channel `IN_APP`/`BOTH`, dan/atau email untuk `EMAIL`/`BOTH` dengan idempotency key `profile-reminder/{reminderId}/first`. Set `firstSentAt = now()`, `status = REMINDED`; enqueue job `SECOND` delayed +15 menit.
- **Fase `SECOND`**: hanya kirim bila `postedAt == null`, status belum `POSTED`/`CANCELLED`, dan `secondSentAt == null`; kirim sesuai channel; set `secondSentAt = now()`.
- Tidak pernah memanggil API publikasi Meta. Job yang hilang dipulihkan oleh rekonsiliasi T-53 berdasarkan state DB.

**Kriteria selesai:**
- [ ] Test: `FIRST` jatuh tempo → `firstSentAt`, `REMINDED`, notifikasi sesuai channel, job `SECOND` +15 menit ter-enqueue.
- [ ] `SECOND` tidak dikirim bila sudah `postedAt`/`POSTED`/`CANCELLED`.
- [ ] Job diulang tidak mengirim notifikasi/email ganda; channel `IN_APP` tanpa email, `EMAIL` tanpa in-app, `BOTH` keduanya.
- [ ] Tidak ada panggilan ke Meta untuk konten `PROFILE_POST`.

### T-58 — Actions & UI pengingat konten profil pribadi

- **Modul:** M7 — Worker Publikasi & Konten Profil
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-14, T-45, T-57
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/schemas/profile-reminder.ts`, `apps/web/src/server/actions/profile-reminder.ts`, `apps/web/src/features/content/profile-reminder-panel.tsx`, `apps/web/src/app/(dashboard)/content/[id]/page.tsx`

**Deskripsi:** Server Actions Editor+ khusus konten `kind = PROFILE_POST`:
- `scheduleProfileReminder({ contentId, remindAt, channel })`: konten milik workspace, tidak soft-deleted, `kind = PROFILE_POST` (selain itu 422); `remindAt >= now + 1 menit` (422 `REMINDER_TOO_SOON`); channel `IN_APP`/`EMAIL`/`BOTH`; buat/perbarui `ProfileReminder` (unik per konten; penjadwalan ulang me-reset `firstSentAt`/`secondSentAt`/`postedAt` dan status ke `SCHEDULED`), set `Content.status = SCHEDULED`; hapus job lama lalu enqueue `FIRST` delayed (`remindAt - now`) dengan jobId deterministik; audit `profile_reminder.scheduled`.
- `markProfilePosted({ contentId })`: set `ProfileReminder.postedAt = now()`, `status = POSTED`, `Content.status = PUBLISHED`; hapus job `SECOND` bila ada; audit `profile_reminder.posted`.
- `cancelProfileReminder({ contentId })`: `status = CANCELLED`, `Content.status = CANCELLED`; hapus job `FIRST`/`SECOND`; audit.
- UI panel di `/content/[id]` untuk `PROFILE_POST`: status pengingat, form tanggal/jam + channel, tombol "Tandai sudah diposting" dan "Batalkan pengingat", tampilkan waktu pengingat pertama & kedua, dan info jelas bahwa **tidak ada auto-post** ke profil pribadi (hanya pengingat manual).

**Kriteria selesai:**
- [ ] Konten `PAGE_POST` ditolak; `remindAt` < 1 menit ditolak; hanya ada satu baris `ProfileReminder` per konten (jadwal ulang memperbarui baris yang sama).
- [ ] Transisi status konsisten (`Content.status` menjadi `SCHEDULED`/`PUBLISHED`/`CANCELLED`); job lama terhapus dan job baru ter-enqueue.
- [ ] UI menampilkan pengingat & aksi sesuai peran; akses lintas workspace → 404; audit tercatat.

---

## M8 — Background Jobs Operasional, Health & Observability (T-59 – T-62)

### T-59 — Worker bootstrap lengkap: registrasi workers, scheduler & graceful shutdown

- **Modul:** M8 — Background Jobs Operasional, Health & Observability
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-03, T-14, T-54, T-57
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/src/index.ts`, `apps/worker/src/bootstrap.ts`, `apps/worker/src/worker-registry.ts`, `apps/worker/src/heartbeat.ts`, `apps/worker/src/shutdown.ts`, `apps/worker/src/bootstrap.test.ts`

**Deskripsi:** Lengkapi entrypoint worker menjadi bootstrap produksi:
- Muat env `@autoposter/config` (gagal cepat dengan pesan jelas bila invalid), buat koneksi Prisma & Redis, lalu daftarkan worker BullMQ: `publish-page` (concurrency `PUBLISH_CONCURRENCY`, default 5), `profile-reminder` (concurrency 10), `email` (concurrency 5), `maintenance` (concurrency 1). Handler diimpor dari modul T-54/T-56, T-57, T-61, serta T-53 (`reconcile-due-schedules`) dan T-36 (`check-meta-connections`).
- Panggil `registerSchedulers()` dari `@autoposter/queue` (`upsertJobScheduler`, idempoten) agar seluruh job repeatable terdaftar ulang saat boot tanpa duplikasi meski ada beberapa replika.
- Heartbeat: `SET worker:heartbeat:{workerId} <timestamp> EX 60` tiap 20 detik, `workerId = {hostname}:{pid}:{acak}`; dipakai health check T-60.
- **Graceful shutdown:** `SIGTERM`/`SIGINT` pertama → berhenti mengambil job baru, tunggu job aktif selesai (timeout 30 detik), lalu tutup worker, queue, koneksi Redis, Prisma, flush Sentry (T-62), hapus key heartbeat, exit 0. Sinyal kedua atau timeout 30 detik → `close(true)` paksa dan exit 1.
- Error satu job tidak mematikan proses; `unhandledRejection`/`uncaughtException` dicatat ke log/Sentry dengan `jobId`/`correlationId` (logger final di T-62).

**Kriteria selesai:**
- [ ] Worker berjalan melawan Postgres/Redis lokal: keempat worker aktif dan semua scheduler terdaftar; boot dua kali atau dua replika tidak menggandakan job repeatable.
- [ ] Integration test: setelah `SIGTERM`, tidak ada job baru diklaim, job aktif selesai, proses exit 0 dalam ≤ 30 detik; sinyal kedua/timeout memaksa exit.
- [ ] Heartbeat diperbarui tiap ≤ 20 detik dan kedaluwarsa ≤ 60 detik setelah proses mati.
- [ ] Job gagal/exception tercatat dengan `jobId` tanpa menjatuhkan worker; env invalid → exit non-zero dengan pesan jelas tanpa membocorkan secret.

### T-60 — Health check (`GET /health` worker, `GET /api/health` web) & `POST /api/cron`

- **Modul:** M8 — Background Jobs Operasional, Health & Observability
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-04, T-14, T-59
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/src/health-server.ts`, `apps/worker/src/health-server.test.ts`, `apps/web/src/server/health/checks.ts`, `apps/web/src/server/health/checks.test.ts`, `apps/web/src/app/api/health/route.ts`, `apps/web/src/app/api/cron/route.ts`, `apps/web/src/app/api/cron/route.test.ts`

**Deskripsi:**
- Helper bersama `checkDatabase()` (`SELECT 1`) dan `checkRedis()` (`PING`) dengan timeout 1 detik, dijalankan paralel; respons tidak boleh memuat pesan error internal/secret.
- **Worker `GET /health`** di port internal (`PORT`/`WORKER_PORT`, default 3001): periksa DB, Redis, dan heartbeat worker terakhir (`worker:heartbeat:*` termuda < 60 detik). Balas 200 `{ status: "ok", checks: { db: "ok", redis: "ok", heartbeat: "fresh" }, version }` bila semua sehat, atau 503 `{ status: "degraded", checks: {...} }` bila ada yang gagal; `Cache-Control: no-store`.
- **Web `GET /api/health`**: DB + Redis + versi/commit build (`APP_VERSION`), 200/503, publik, tanpa detail sensitif, `Cache-Control: no-store`.
- **`POST /api/cron`** (cadangan operasional bila scheduler BullMQ bermasalah): wajib header `Authorization: Bearer <CRON_SECRET>` dibandingkan timing-safe → 401 bila salah/tidak ada. Body opsional `{ jobs?: ("reconcile-due-schedules" | "check-meta-connections" | "cleanup-deleted-media" | "daily-digest" | "purge-expired-logs")[] }`; default semua; validasi Zod allowlist (nama tak dikenal → 400). Enqueue ke queue `maintenance` dengan `jobId` `cron:{jobName}:{yyyyMMddHHmm}` (dedupe dalam menit yang sama) lalu balas 202 `{ enqueued: [...] }`. Metode selain POST → 405. `CRON_SECRET` tidak pernah dicatat.

**Kriteria selesai:**
- [ ] `GET /health` worker & `GET /api/health` web mengembalikan 200 saat DB/Redis sehat, 503 saat salah satu gagal atau timeout (> 1 detik); respons tanpa stack trace/secret.
- [ ] Heartbeat stale > 60 detik membuat `/health` worker 503.
- [ ] `/api/cron` tanpa/wrong bearer → 401; daftar job valid → 202 dan job masuk queue; nama job tak dikenal → 400; pemanggilan ganda di menit yang sama tidak menggandakan job.
- [ ] Unit test dengan dependency di-mock untuk semua cabang health & cron.

### T-61 — Job operasional: `cleanup-deleted-media`, `purge-expired-logs`, `daily-digest` & worker email

- **Modul:** M8 — Background Jobs Operasional, Health & Observability
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-18, T-22, T-38, T-59
- **Estimasi:** 7 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/worker/src/jobs/cleanup-deleted-media.ts`, `apps/worker/src/jobs/purge-expired-logs.ts`, `apps/worker/src/jobs/daily-digest.ts`, `apps/worker/src/jobs/send-email.ts`, `apps/worker/src/jobs/*.test.ts`, `apps/worker/src/worker-registry.ts`, `packages/email/src/templates/daily-digest.tsx`

**Deskripsi:**
- **Worker `email` (`send-email`):** konsumsi `EmailJob` dari T-14 (`{ to, subject, template, data, idempotencyKey, replyTo? }`); render template dari `@autoposter/email` lalu kirim via Resend dengan `idempotencyKey`. Error 429/5xx/jaringan dilempar agar di-retry BullMQ (backoff eksponensial, `attempts: 5`); error 4xx permanen dibungkus `UnrecoverableError` (tidak di-retry, dicatat). Alamat email dimasking di log.
- **`cleanup-deleted-media`** (maintenance, tiap jam): ambil batch (mis. 100) `ContentMedia` berstatus `PENDING_DELETE` — termasuk dari konten soft-deleted dan workspace soft-deleted (paling lambat 30 hari sejak penghapusan akun) — panggil `deleteObject(storageKey)` (idempoten) lalu hapus baris DB. Kegagalan satu objek dicatat dan dilewati, dicoba lagi pada run berikutnya; media `READY` tidak disentuh; catat jumlah berhasil/gagal.
- **`purge-expired-logs`** (maintenance, harian): hapus bertahap per batch (mis. 1.000 baris) `PublishAttempt` dan `AuditLog` yang lebih tua dari 1 tahun serta `Notification` yang lebih tua dari 90 hari; data yang lebih baru tidak tersentuh; catat jumlah per tabel.
- **`daily-digest`** (maintenance, tiap jam): iterasi workspace non-soft-deleted yang memiliki anggota dengan `NotificationPreference.dailyDigest = true`; hanya proses bila jam lokal workspace = 08:00 (`Intl.DateTimeFormat` dengan `Workspace.timezone`). Klaim sekali per user per tanggal lokal via Redis `SET digest:{workspaceId}:{userId}:{localDate} 1 NX EX 172800` (aman multi-replika; hapus klaim bila enqueue gagal). Susun ringkasan 24 jam terakhir: konten terbit, konten gagal, jadwal 24 jam ke depan, approval tertunda (untuk reviewer), Halaman `NEEDS_RECONNECT`; enqueue email template `daily-digest` dengan idempotency key `daily-digest/{workspaceId}/{userId}/{localDate}`. Template `daily-digest` punya fallback teks biasa.

**Kriteria selesai:**
- [ ] Cleanup menghapus objek R2 + baris `PENDING_DELETE` per batch; kegagalan satu objek tidak menghentikan batch dan dicoba lagi di run berikutnya; run kedua tidak mengubah apa pun; media `READY` tidak tersentuh.
- [ ] Purge hanya menghapus data melewati retensi (1 tahun / 90 hari), berjalan per batch, jumlah yang dihapus benar.
- [ ] Digest hanya dikirim untuk `dailyDigest = true` pada pukul 08:00 waktu lokal workspace, sekali per user per tanggal lokal meski job berjalan berulang/paralel, dan workspace soft-deleted dikecualikan.
- [ ] Worker email me-retry 429/5xx, tidak me-retry 4xx, meneruskan `idempotencyKey` ke Resend; log tidak memuat alamat email lengkap atau token.

### T-62 — Observability: pino logger + correlationId & Sentry dengan redaksi data sensitif

- **Modul:** M8 — Background Jobs Operasional, Health & Observability
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-03, T-04, T-59
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `packages/core/src/logger.ts`, `packages/core/src/logger.test.ts`, `apps/web/src/lib/logger.ts`, `apps/web/src/proxy.ts`, `apps/web/sentry.client.config.ts`, `apps/web/sentry.server.config.ts`, `apps/web/sentry.edge.config.ts`, `apps/web/next.config.ts`, `apps/worker/src/telemetry.ts`, `apps/worker/src/bootstrap.ts`

**Deskripsi:**
- **Logger:** `createLogger(service)` di `@autoposter/core` memakai `pino` JSON dengan level `LOG_LEVEL`, base field `{ service, env, version }`, dan `redact` untuk `password`, `token`, `accessToken`, `access_token`, `refreshToken`, `secret`, `appSecret`, `authorization`, `cookie`, `set-cookie`, `apiKey`, serta varian bersarang (`*.password`, `*.token`, `req.headers.authorization`, `req.headers.cookie`) dengan censor `[REDACTED]`.
- **Correlation ID:** helper `withCorrelationId()` (AsyncLocalStorage). Di web, `proxy.ts` memakai nilai `x-correlation-id` dari klien bila ada atau membuat UUID, meneruskannya ke route handler/Server Action, dan mengembalikannya di header respons. Di worker, child logger per job mengikat `correlationId` (dari `job.id` + percobaan), `jobId`, `queueName`, dan `workspaceId`/`scheduleId` bila tersedia.
- **Sentry:** inisialisasi untuk web (client/server/edge) dan worker; `dsn` opsional (tanpa DSN = no-op, aplikasi tetap jalan). `sendDefaultPii: false`, `tracesSampleRate: 0.1` di produksi dan `0` di lingkungan lain, `environment` & `release` dari env. `beforeSend`/`beforeBreadcrumb` menghapus header `authorization`/`cookie`, field body sensitif (`password`, `token`, `access_token`, `secret`), dan data sensitif di `extra`; `correlationId` ditambahkan sebagai tag. Worker menangkap `unhandledRejection`/`uncaughtException` ke Sentry + log, lalu `Sentry.flush(2000)` sebelum exit.
- Event operasional penting (publish gagal, reconnect, jumlah cleanup/purge, digest) dicatat terstruktur agar dapat dijadikan dasar alert di T-68.

**Kriteria selesai:**
- [ ] Unit test redaksi: password, token, cookie, authorization (termasuk field bersarang) tidak pernah muncul di output JSON.
- [ ] Setiap log request web dan job worker memiliki `correlationId`; respons web mengembalikan header `x-correlation-id` yang sama.
- [ ] Tanpa `SENTRY_DSN`, web & worker berjalan normal; konfigurasi membuktikan `sendDefaultPii: false`, sampling 10% di produksi, dan `beforeSend` menghapus field sensitif (unit test).
- [ ] Error 500 ke klien memakai pesan generik + `correlationId` untuk penelusuran; tidak ada token/secret/password di log maupun event Sentry.

---

## M9 — Keamanan, Testing & Deploy Railway (T-63 – T-69)

### T-63 — Hardening keamanan web: security headers, CSP, origin check & batas body/input

- **Modul:** M9 — Keamanan, Testing & Deploy Railway
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-13, T-17
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/next.config.ts`, `apps/web/src/proxy.ts`, `apps/web/src/server/security/origin.ts`, `apps/web/src/server/security/body-limit.ts`, `apps/web/src/server/security/origin.test.ts`, `packages/core/src/constants.ts`, `packages/core/src/schemas/content.ts`, `apps/web/src/app/api/**/route.ts` (route JSON yang mengubah state)

**Deskripsi:**
- **Header keamanan** di `next.config.ts` untuk semua route: `Strict-Transport-Security` (`max-age=31536000; includeSubDomains; preload`, hanya aktif di production setelah domain HTTPS stabil), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`, `poweredByHeader: false`.
- **CSP** via header (dengan nonce dari `proxy.ts` bila diperlukan): minimal `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`; allowlist eksplisit untuk koneksi R2 (presigned `PUT`), Sentry, dan font; `unsafe-eval` hanya di development, production tanpa `unsafe-inline` untuk script. Pastikan presigned upload ke R2, Sentry, dan halaman auth tetap berfungsi.
- **Origin:** `serverActions.allowedOrigins: [host dari APP_URL]`; helper `assertTrustedOrigin(request)` untuk Route Handler yang mengubah state (presign, complete, AI captions, cron) → tolak 403 bila `Origin` ada tapi bukan origin tepercaya atau `Sec-Fetch-Site` menunjukkan `cross-site`. Webhook Meta (server-to-server, diverifikasi signature) dan `/api/auth/*` (ditangani Better Auth `trustedOrigins`) dikecualikan.
- **Batas body & input:** tolak body JSON > 1 MB dengan 413 `PAYLOAD_TOO_LARGE` sebelum parsing (berlaku untuk route non-upload; file tidak lewat server). Tetapkan konstanta di `@autoposter/core` (`MAX_TITLE_LENGTH = 200`, `MAX_BRIEF_LENGTH = 2000`, `MAX_CAPTION_LENGTH = 5000`, `MAX_MEDIA_PER_CONTENT = 10`, `MAX_PAGES_PER_SCHEDULE = 5`) dan terapkan di seluruh skema Zod konten/AI/jadwal. Verifikasi tidak ada `dangerouslySetInnerHTML` tanpa sanitasi.

**Kriteria selesai:**
- [ ] Semua respons route memuat header keamanan yang ditetapkan; CSP production ketat (tanpa `unsafe-eval`/`unsafe-inline` untuk script) dan tidak memblokir R2 presigned `PUT`, Sentry, maupun font.
- [ ] `poweredByHeader` nonaktif; Server Action dari origin asing ditolak; Route Handler state-changing tanpa origin tepercaya → 403 (unit test).
- [ ] Body > 1 MB → 413; field melebihi batas (judul/brief/caption) atau jumlah media/Halaman berlebih → 400/422 dari Zod server (unit test).
- [ ] HSTS hanya muncul di production; di development CSP tetap mengizinkan HMR; tersedia bukti cek header (test/curl) untuk route utama.

### T-64 — Halaman legal `/privacy` & `/terms` + checkbox persetujuan registrasi

- **Modul:** M9 — Keamanan, Testing & Deploy Railway
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-20
- **Estimasi:** 4 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `apps/web/src/app/(legal)/layout.tsx`, `apps/web/src/app/(legal)/privacy/page.tsx`, `apps/web/src/app/(legal)/terms/page.tsx`, `apps/web/src/content/legal.ts`, `apps/web/src/features/auth/register-form.tsx`, `apps/web/src/server/actions/register.ts`, `apps/web/src/server/actions/auth-consent.test.ts`

**Deskripsi:**
- Buat halaman publik `/privacy` (Kebijakan Privasi) dan `/terms` (Syarat Layanan) berbahasa Indonesia, dapat diakses tanpa login, responsif, dengan layout bersama `(legal)` dan tautan footer di halaman auth/landing.
  - **Privasi** memuat: data yang dikumpulkan (akun, email, token Meta terenkripsi, konten/media, log penggunaan), tujuan pemrosesan, pihak ketiga (Meta, OpenAI — hanya brief & gambar tanpa email/token, Cloudflare R2, Resend, Sentry/Railway), retensi (notifikasi 90 hari, log publikasi/audit maks. 1 tahun, media dihapus ≤ 30 hari setelah penghapusan akun), hak pengguna & cara hapus akun lewat `/settings`, keamanan, dan kontak.
  - **Ketentuan** memuat: deskripsi layanan, akun & keamanan, aturan konten (larangan spam/pelanggaran kebijakan Meta), kuota V1, kepemilikan konten, batasan tanggung jawab, penghentian, perubahan ketentuan, dan hukum yang berlaku.
- Identitas entitas & kontak diambil dari konstanta `apps/web/src/content/legal.ts` (dilengkapi sebelum rilis di T-69); sertakan versi dokumen & tanggal berlaku, metadata `title`/`description`, dan `robots` index.
- **Persetujuan registrasi:** form register menampilkan checkbox wajib "Saya telah membaca dan menyetujui Syarat Layanan dan Kebijakan Privasi" dengan tautan `target="_blank"`; validasi client (RHF/Zod) dan server (Server Action `registerUser` dengan `acceptedTerms: z.literal(true)` sebelum memanggil Better Auth). Setelah registrasi sukses, tulis `AuditLog` action `account.terms_accepted` dengan `metadata: { termsVersion, privacyVersion }`.

**Kriteria selesai:**
- [ ] `/privacy` dan `/terms` dapat diakses publik tanpa login, isinya lengkap sesuai poin di atas, responsif, dan ditautkan dari halaman register serta footer.
- [ ] Registrasi tanpa mencentang persetujuan ditolak di client maupun server (panggilan langsung tanpa `acceptedTerms` gagal).
- [ ] Persetujuan tercatat di `AuditLog` (`account.terms_accepted`) dengan versi dokumen; tidak ada data pribadi sensitif di metadata.
- [ ] Tidak ada tautan rusak; halaman memakai layout yang sama dan tidak membutuhkan sesi.

### T-65 — Integration test alur kritis (backend, Postgres & Redis nyata)

- **Modul:** M9 — Keamanan, Testing & Deploy Railway
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-14, T-21, T-31, T-35, T-49, T-53, T-56, T-57
- **Estimasi:** 7 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `vitest.integration.config.ts`, `apps/web/src/__tests__/integration/setup.ts`, `apps/web/src/__tests__/integration/{auth,tenant-isolation,content-approval,scheduling-publish,meta-reconnect,profile-reminder,account-deletion}.test.ts`, `apps/worker/src/__tests__/integration/{publish,reconcile,reminder,meta-check}.test.ts`, `package.json`, `turbo.json`, `.github/workflows/ci.yml`

**Deskripsi:** Buat suite integration test yang berjalan terhadap PostgreSQL 17 + Redis 7 dari Docker Compose (database/schema test terpisah, `prisma migrate deploy`, truncate antar-test) dengan Meta, OpenAI, Resend, dan R2 di-mock/diinjeksi (tanpa panggilan jaringan eksternal):
- **Auth:** register → email verifikasi (mock) → login → reset password mencabut sesi lain; blokir login setelah 5 kegagalan/15 menit.
- **Isolasi tenant & RBAC:** akses lintas workspace pada konten, Halaman, jadwal, undangan, notifikasi, dan approval ditolak tanpa membocorkan data; batas peran Owner/Admin/Editor/Approver.
- **Kuota:** anggota 5 kursi (termasuk undangan `PENDING`), 3 akun Meta aktif, 5 Halaman aktif, 30 generate AI sukses/hari/workspace menurut zona waktu (uji `Asia/Jakarta` vs UTC di batas hari), 1 konten maks. 5 Halaman; request paralel tidak dapat melampaui kuota.
- **Konten & approval:** aturan edit per status; tolak approval oleh pengaju sendiri; tolak penolakan tanpa catatan; `approvalRequired = false` → auto-approve + audit.
- **Penjadwalan & publikasi:** tolak jadwal < 10 menit; job ganda dengan payload sama hanya memanggil Meta sekali; retry otomatis berurutan 1/5/15 menit lalu `RETRY_EXHAUSTED`; error permanen tidak di-retry; `UNCERTAIN` tidak di-retry otomatis dan retry manual butuh `confirmUncertain: true`; kegagalan satu Halaman tidak membatalkan Halaman lain; status agregat konten benar.
- **Reconnect Meta:** token invalid → `NEEDS_RECONNECT` + jadwal `SCHEDULED` → `HELD`; pemulihan ≤ 60 menit → `SCHEDULED` + job; > 60 menit → `FAILED`/`RECONNECT_TIMEOUT`; webhook menolak signature salah dan idempoten untuk event ganda.
- **Pengingat profil:** `PROFILE_POST` tidak pernah memanggil Meta; fase `FIRST`/`SECOND` dan pembatalan saat sudah diposting.
- **Hapus akun:** guard `TRANSFER_OWNERSHIP_REQUIRED`, token Meta dihapus, workspace soft-delete, media `PENDING_DELETE`, cleanup menghapus objek R2 (mock) + baris DB.

**Kriteria selesai:**
- [ ] `pnpm test:integration` berjalan deterministik di lokal dan CI dengan Postgres 17 + Redis 7, tanpa kredensial eksternal nyata.
- [ ] Semua skenario di atas tercakup; setiap test mengisolasi datanya dan dapat diulang tanpa state bocor.
- [ ] Test race: request AI paralel tidak melewati kuota; job publish ganda hanya satu posting; dua run rekonsiliasi tidak membuat job/notifikasi ganda.
- [ ] Suite terpasang di CI (`.github/workflows/ci.yml`) dan menggagalkan build saat regresi; perintahnya terdokumentasi.

### T-66 — E2E Playwright dengan mock untuk alur pengguna utama

- **Modul:** M9 — Keamanan, Testing & Deploy Railway
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-02, T-15, T-65
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `playwright.config.ts`, `e2e/setup/global-setup.ts`, `e2e/mocks/{meta,openai,resend,r2}.ts`, `e2e/{auth-onboarding,content-approval-schedule,team-settings,profile-reminder}.spec.ts`, `package.json`, `.github/workflows/ci.yml`

**Deskripsi:** Konfigurasi Playwright (Chromium desktop + viewport mobile, `webServer` menjalankan `apps/web` dengan env test + seed DB/Redis) dan mock test-only untuk Meta OAuth/Graph API, OpenAI, Resend, serta R2 (presigned PUT/GET di-intercept). Mock hanya aktif bila `E2E_MOCKS=1` dan **wajib gagal** bila `NODE_ENV=production`. Skenario:
- **Auth & onboarding:** register → verifikasi (tautan mock) → `/dashboard` checklist onboarding → hubungkan Meta (mock) → pilih Halaman → muncul di `/pages`.
- **Konten → approval → jadwal:** buat konten → upload gambar (mock R2) → generate caption AI → pilih variasi → simpan → ajukan approval → reviewer lain menyetujui → jadwalkan ke Halaman ≥ 10 menit; validasi tombol setujui nonaktif untuk pengaju dan tolak tanpa catatan.
- **Kelola jadwal:** ubah waktu, batalkan, edit konten terjadwal memunculkan dialog konfirmasi pembatalan jadwal.
- **Tim & pengaturan:** undang anggota, terima undangan di konteks browser terpisah, batas peran (Editor tidak bisa mengundang), ubah pengaturan workspace, notifikasi bell + tandai dibaca.
- **Profil pribadi:** buat `PROFILE_POST` → atur pengingat → tandai sudah diposting; pastikan tidak ada aksi auto-post Halaman.
- **Mobile & aksesibilitas dasar:** navigasi utama di viewport mobile, label form, fokus keyboard, tidak ada error console/network tak terduga.

**Kriteria selesai:**
- [ ] `pnpm test:e2e` hijau lokal dan CI tanpa kredensial Meta/OpenAI/Resend/R2 nyata; total berjalan ≤ 15 menit.
- [ ] Semua alur di atas tercakup dengan assertion berbasis web-first (tanpa `waitForTimeout` sebagai penentu); setiap test memakai user/workspace unik.
- [ ] Trace/screenshot tersimpan sebagai artifact CI saat gagal.
- [ ] Flag `E2E_MOCKS` tidak dapat mengaktifkan mock pada build production (ada assertion/test yang membuktikan).

### T-67 — Deploy Railway: `railway.toml`, services, environment, R2 & domain

- **Modul:** M9 — Keamanan, Testing & Deploy Railway
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-15, T-60, T-63
- **Estimasi:** 6 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `railway.toml`, `railway.worker.toml`, `.github/workflows/deploy.yml`, `docs/DEPLOYMENT.md`, `.env.example`

**Deskripsi:**
- **Topologi satu Railway Project** dengan environment `production` (branch `main`) dan `staging` (branch `develop`): service `web`, `worker`, `Postgres 17`, `Redis 7`; Postgres/Redis hanya via private networking (`DATABASE_URL=${{Postgres.DATABASE_URL}}`, `REDIS_URL=${{Redis.REDIS_URL}}`), tanpa TCP proxy publik.
- **Config-as-code:** `railway.toml` untuk web — build `pnpm install --frozen-lockfile && pnpm --filter @autoposter/web build`, start `pnpm --filter @autoposter/web start`, `preDeployCommand = "pnpm --filter @autoposter/db migrate:deploy"`, `healthcheckPath = "/api/health"`, `healthcheckTimeout = 30`, `restartPolicyType = "ALWAYS"`. `railway.worker.toml` untuk worker — build worker, start `pnpm --filter @autoposter/worker start`, `healthcheckPath = "/health"`, timeout 30, restart `ALWAYS`, **tanpa** pre-deploy migrasi dan tanpa domain publik; port internal mengikuti `$PORT`/`WORKER_PORT`.
- **Environment variables** per environment sesuai tabel Tech Spec: reference variable untuk Postgres/Redis; secret di-generate (`BETTER_AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY` base64 32 byte, `CRON_SECRET`, `META_APP_SECRET`, dll.); `APP_URL`/`BETTER_AUTH_URL`, `META_REDIRECT_URI=https://app.domain.com/api/meta/oauth/callback`, `META_WEBHOOK_VERIFY_TOKEN`, `OPENAI_API_KEY`, `AI_MODEL`, `RESEND_API_KEY`, `EMAIL_FROM`, `R2_*`, `SENTRY_DSN`, `LOG_LEVEL`, `META_GRAPH_VERSION`. Tidak ada secret di repo/config-as-code.
- **Cloudflare R2:** bucket terpisah untuk production/staging/dev, bucket privat, CORS hanya origin `APP_URL` (staging/production) untuk `PUT/GET/HEAD` dengan header yang dibutuhkan presigned URL; lifecycle untuk multipart gagal.
- **Meta App per environment:** redirect URI & webhook URL staging/production terdaftar terpisah; domain production `app.domain.com` dengan HTTPS (Railway custom domain + DNS), aktifkan HSTS setelah stabil.
- **CI/CD:** deploy hanya dari CI hijau (`main` → production, `develop` → staging) via integrasi GitHub Railway atau workflow `deploy.yml`; urutan rilis: backup/PITR aktif → pre-deploy migrasi web → web baru → worker baru; migrasi wajib backward-compatible (expand → deploy → contract). Dokumentasikan rollback aplikasi (redeploy deployment sebelumnya) dan rollback DB (restore ke service baru, arahkan `DATABASE_URL`).

**Kriteria selesai:**
- [ ] `railway.toml` & `railway.worker.toml` valid; migrasi hanya berjalan di pre-deploy web; worker tanpa domain publik; healthcheck 30 detik & restart `ALWAYS`.
- [ ] Staging dan production terkonfigurasi penuh dengan kredensial terpisah; tidak ada secret yang tersimpan di repo.
- [ ] Deploy staging dari `develop` sukses; smoke test lolos: `/api/health` 200, heartbeat worker segar, `/api/cron` dengan secret memicu job, OAuth redirect ke Meta staging benar, register/login jalan.
- [ ] `docs/DEPLOYMENT.md` memuat langkah provisioning, daftar env, konfigurasi CORS R2, domain, dan prosedur rollback yang sudah diuji minimal di staging.

### T-68 — Backup, Disaster Recovery & Alerting

- **Modul:** M9 — Keamanan, Testing & Deploy Railway
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-60, T-62, T-67
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `.github/workflows/backup-db.yml`, `scripts/backup-db.ts`, `docs/RUNBOOK.md`, `docs/ALERTING.md`, `docs/DR_DRILL.md`

**Deskripsi:**
- **PITR:** aktifkan Railway Postgres PITR di production & staging; verifikasi status arsip (`railway postgres pitr status`) dan dokumentasikan retensi ±4 minggu.
- **Backup logis harian:** workflow terjadwal (01:00 WIB) menjalankan `pg_dump --format=custom` dari `DATABASE_URL` production (secret CI) lalu mengunggah ke bucket R2 terpisah `autoposter-backups` (kredensial scoped hanya bucket backup), terenkripsi, dengan lifecycle 30 hari dan nama `db/YYYY/MM/DD.dump`; kegagalan backup/upload memicu notifikasi (job gagal GitHub Actions + alert).
- **Uji restore & runbook:** dokumentasikan dan lakukan uji restore ke staging/service Postgres baru — dari dump terbaru dan dari PITR — lalu jalankan smoke test (`/api/health`, login, data konten). Catat langkah, waktu, hasil, serta estimasi **RPO ≤ 1 jam** dan **RTO ≤ 4 jam** di `docs/RUNBOOK.md`/`docs/DR_DRILL.md`; jadwalkan uji restore bulanan.
- **Alerting & metrik:** pasang alert Sentry (issue baru, lonjakan error), uptime monitor eksternal untuk `https://app.domain.com/api/health`, alert healthcheck/restart Railway, alert log untuk `publish_failed_rate > 5%` dalam 15 menit, `queue_delay > 10 menit`, `meta_token_invalid_count` meningkat, dan pemakaian media/R2 > 80% kapasitas. Dokumentasikan metrik operasional (`publish_failed_rate`, `queue_delay`, `active_publish_jobs`, `meta_token_invalid_count`, `ai_quota_used`, `http_5xx_rate`, `db_pool_wait`, `r2_cleanup_backlog`), query/dashboard, ambang, dan penerima alert di `docs/ALERTING.md`.
- Uji alert dengan simulasi (health gagal di staging, error Sentry buatan, publish gagal buatan) dan catat buktinya.

**Kriteria selesai:**
- [ ] PITR aktif & status arsip terverifikasi; backup logis harian ke R2 bucket terpisah berjalan dengan lifecycle 30 hari; kegagalan backup memicu alert.
- [ ] Uji restore (dump dan/atau PITR) ke service baru/staging berhasil dan terdokumentasi di `docs/RUNBOOK.md` dengan estimasi RPO/RTO.
- [ ] Alert terpasang dan teruji untuk minimal: healthcheck gagal, publish failure > 5%/15 menit, antrean > 10 menit, worker restart berulang, kapasitas R2 > 80%.
- [ ] Dashboard/query metrik operasional terdokumentasi; tidak ada kredensial backup di repo.

### T-69 — Release readiness: Meta App Review, audit akhir & dokumentasi

- **Modul:** M9 — Keamanan, Testing & Deploy Railway
- **Prioritas:** High
- **Status:** Todo
- **Dependensi:** T-63, T-64, T-65, T-66, T-67, T-68
- **Estimasi:** 5 jam
- **Tanggal:** 2026-12-28
- **File yang diubah:** `README.md`, `docs/META_APP_REVIEW.md`, `docs/RELEASE_CHECKLIST.md`, `docs/SECURITY.md`, `apps/web/src/content/legal.ts`, `.env.example`

**Deskripsi:**
- **Meta App Review:** siapkan aplikasi Meta production — izin `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `publish_video`; lengkapi App Settings (App Domains, Site URL, Valid OAuth Redirect URIs production, Data Deletion Callback/Instructions URL, webhook subscription); siapkan deskripsi use case, screencast yang memperlihatkan alur OAuth → pilih Halaman → buat konten → jadwalkan → publikasi, serta kebijakan privasi (`/privacy`) dan syarat layanan (`/terms`) yang dapat diakses publik. Ajukan App Review dan tindak lanjuti sampai disetujui; setelah disetujui, aktifkan mode Live dan lakukan posting nyata ke Halaman uji.
- **Audit keamanan akhir:** `pnpm audit --prod` (tindak lanjuti high/critical), pastikan `.env*` ter-ignore & tidak ada secret di riwayat repo (scan dengan gitleaks/trufflehog), tidak ada `dangerouslySetInnerHTML` tanpa sanitasi, route dashboard/API memakai `noindex` (robots/metadata) sementara halaman publik boleh diindeks, rate limit & CSP terverifikasi, `META_GRAPH_VERSION` di-pin, data seed/test tidak ada di production.
- **Dokumentasi rilis:** `README.md` (fitur, arsitektur, prasyarat, setup dev, daftar script, testing, tautan deployment, troubleshooting), `docs/META_APP_REVIEW.md` (checklist izin, bukti, status pengajuan), `docs/RELEASE_CHECKLIST.md` (menyalin checklist rilis Tech Spec dengan bukti/link: CI run, screenshot, hasil restore, uji manual Meta dev mode), `docs/SECURITY.md` (cara lapor kerentanan & praktik keamanan), lengkapi identitas/kontak di `legal.ts`, finalkan `.env.example`.
- **Dry run rilis di staging:** uji manual end-to-end dengan Meta development mode: hubungkan Halaman, jadwalkan teks/foto/video, retry, reconnect, batalkan; cek notifikasi & email; hapus akun + verifikasi cleanup media; ukur LCP halaman utama ≤ 2,5 detik (Lighthouse/Web Vitals) dan tidak ada error console.

**Kriteria selesai:**
- [ ] Meta App Review diajukan/disetujui untuk 4 izin; OAuth redirect URI, webhook, dan data deletion callback production terverifikasi; setelah Live, posting nyata ke Halaman uji berhasil.
- [ ] `README.md`, `docs/DEPLOYMENT.md`, `docs/RUNBOOK.md`, `docs/ALERTING.md`, `docs/META_APP_REVIEW.md`, `docs/SECURITY.md`, dan `docs/RELEASE_CHECKLIST.md` lengkap; developer baru dapat menjalankan proyek dari nol mengikuti README.
- [ ] Checklist rilis Tech Spec tercentang seluruhnya dengan bukti; audit dependensi & scan secret bersih dari temuan kritis; `.env.example` memuat semua variabel tanpa nilai secret.
- [ ] Dry run staging dengan Meta dev mode dan uji Lighthouse lolos; tidak ada bug blocker terbuka sebelum rilis production.

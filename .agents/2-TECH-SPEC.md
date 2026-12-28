# Technical Specification (Tech Spec) — AutoPoster FB

| Item | Keterangan |
|---|---|
| Nama Produk | AutoPoster FB |
| Berdasarkan | `.agents/1-PRD.md` (PRD V1) |
| Versi | 1.0 (Draft V1) |
| Tanggal | 28 Desember 2026 |
| Tech Stack | Next.js 16 + TypeScript + Prisma 7 + BullMQ + PostgreSQL + Redis (Railway) |
| Media | Cloudflare R2 |
| Arsitektur | Web service (Next.js) + Worker service (Node.js/BullMQ) + PostgreSQL + Redis |

---

## Bagian 1 — Tech Stack & Arsitektur

**Keputusan yang dipilih:** Next.js + TypeScript + Prisma + BullMQ, PostgreSQL, hosting Railway (web + worker + database + Redis), media di Cloudflare R2.

### Tech Stack

| Layer | Teknologi | Versi |
|---|---|---|
| Runtime | Node.js LTS | 24.x (minimum Next.js 16: 20.9+) |
| Frontend & Web | Next.js (App Router) + React | Next.js 16.x, React 19.2 |
| Bahasa | TypeScript | 5.x |
| Styling | Tailwind CSS + shadcn/ui (Radix UI) | Tailwind 4.x |
| State & Data Fetching | Server Components + Server Actions; TanStack Query untuk polling status | TanStack Query 5.x |
| Form & Validasi | React Hook Form + Zod | RHF 7.x, Zod 4.x |
| Backend | Next.js Route Handlers + Server Actions (Node.js runtime) | Next.js 16.x |
| Worker | Node.js + BullMQ | BullMQ 5.x |
| Database | PostgreSQL (Railway managed) | 17.x |
| ORM | Prisma ORM + `@prisma/adapter-pg` | 7.x |
| Auth | Better Auth (email/password, sesi database, verifikasi email, reset password) | 1.x |
| Antrean & Cache | Redis (Railway) | 7.x |
| Penyimpanan Media | Cloudflare R2 (S3-compatible) via AWS SDK v3 | SDK v3 |
| AI Caption | OpenAI Responses API (`openai` Node SDK), provider diabstraksi | SDK terbaru |
| Email | Resend Node SDK | Terbaru |
| Monitoring | Sentry + log terstruktur (pino) + Railway logs/metrics | Terbaru |
| Testing | Vitest (unit/integration), Playwright (E2E) | Terbaru |
| CI/CD | GitHub Actions + Railway auto-deploy | — |

> Catatan versi: versi mayor di atas adalah baseline. Saat inisialisasi proyek, pin versi minor/patch di `package.json` dan `pnpm-lock.yaml`. Next.js 16 memakai `proxy.ts` (pengganti `middleware.ts`) dan mewajibkan Node.js ≥ 20.9.

### Arsitektur Sistem

```text
┌─────────────────────────────┐
│ Browser (Next.js Client)    │
└──────┬──────────────┬───────┘
       │ HTTPS        │ Presigned PUT (upload media langsung)
       ▼              ▼
┌──────────────────┐  ┌─────────────────────┐
│ Web Service      │  │ Cloudflare R2       │
│ Next.js 16       │  │ - media pengguna    │
│ - UI / RSC       │  │ - signed GET URL    │
│ - Server Actions │  └─────────┬───────────┘
│ - Route Handlers │            │ diakses worker & Meta
│ - Better Auth    │            │
│ - OAuth callback │            │
│ - Webhook Meta   │            │
└──┬───────┬────┬──┘            │
   │       │    │ enqueue job   │
   ▼       ▼    ▼               │
┌────────┐ ┌───────┐            │
│Postgres│ │ Redis │            │
│source  │ │BullMQ │            │
│of truth│ └─┬───┬─┘            │
└───▲────┘   │   │              │
    │        ▼   │              │
    │   ┌───────────────────────┴─────────┐
    └───┤ Worker Service (Node.js)        │
        │ - Publisher (PageSchedule)      │
        │ - Reminder (konten profil)      │
        │ - Reconcile & cleanup           │
        └───┬──────────┬──────────┬───────┘
            ▼          ▼          ▼
      Meta Graph API  LLM API   Resend
```

**Prinsip arsitektur:**
- **PostgreSQL adalah sumber kebenaran** untuk semua data bisnis (konten, jadwal, status, log). Redis/BullMQ hanya antrean eksekusi yang bisa direkonstruksi dari DB.
- **Web dan Worker adalah dua service terpisah** dari repo yang sama. Web menangani UI, auth, upload, penjadwalan; Worker menangani publikasi ke Meta, retry, pengingat, dan rekonsiliasi.
- **Dua lapis penjadwalan:** saat jadwal dibuat, Web memasukkan *delayed job* ke BullMQ; Worker juga menjalankan job rekonsiliasi setiap menit yang memeriksa `PageSchedule` di DB yang sudah jatuh tempo. Ini menjaga jadwal tetap jalan meski Redis sempat kosong atau worker restart.
- **Upload media langsung dari browser ke R2** melalui presigned PUT URL, sehingga file 50 MB tidak melewati server Next.js dan tidak terkena batas body request.
- **Semua kode yang memakai Prisma/BullMQ berjalan di Node.js runtime**, bukan Edge runtime.
- **Integrasi eksternal diabstraksi** menjadi paket terpisah (`packages/meta`, `packages/ai`, `packages/email`, `packages/storage`) agar perubahan API Meta/LLM mudah diisolasi.

### Struktur Folder (pnpm workspace)

```text
autoposter/
├─ apps/
│  ├─ web/                              # Next.js 16 App Router (@autoposter/web)
│  │  ├─ src/
│  │  │  ├─ app/
│  │  │  │  ├─ (auth)/
│  │  │  │  │  ├─ login/page.tsx
│  │  │  │  │  ├─ register/page.tsx
│  │  │  │  │  ├─ forgot-password/page.tsx
│  │  │  │  │  └─ reset-password/page.tsx
│  │  │  │  ├─ (dashboard)/
│  │  │  │  │  ├─ layout.tsx
│  │  │  │  │  ├─ dashboard/page.tsx
│  │  │  │  │  ├─ content/page.tsx
│  │  │  │  │  ├─ content/[id]/page.tsx
│  │  │  │  │  ├─ calendar/page.tsx
│  │  │  │  │  ├─ pages/page.tsx
│  │  │  │  │  ├─ approvals/page.tsx
│  │  │  │  │  ├─ team/page.tsx
│  │  │  │  │  ├─ notifications/page.tsx
│  │  │  │  │  └─ settings/page.tsx
│  │  │  │  ├─ invite/[token]/page.tsx
│  │  │  │  ├─ api/
│  │  │  │  │  ├─ auth/[...all]/route.ts
│  │  │  │  │  ├─ health/route.ts
│  │  │  │  │  ├─ uploads/presign/route.ts
│  │  │  │  │  ├─ uploads/[mediaId]/complete/route.ts
│  │  │  │  │  ├─ ai/captions/route.ts
│  │  │  │  │  ├─ calendar/route.ts
│  │  │  │  │  ├─ notifications/route.ts
│  │  │  │  │  ├─ meta/oauth/start/route.ts
│  │  │  │  │  ├─ meta/oauth/callback/route.ts
│  │  │  │  │  ├─ meta/webhook/route.ts
│  │  │  │  │  └─ cron/route.ts
│  │  │  │  ├─ layout.tsx
│  │  │  │  └─ globals.css
│  │  │  ├─ components/
│  │  │  │  ├─ ui/                       # shadcn/ui
│  │  │  │  └─ shared/
│  │  │  ├─ features/                    # komponen per domain
│  │  │  │  ├─ auth/
│  │  │  │  ├─ content/
│  │  │  │  ├─ calendar/
│  │  │  │  ├─ pages/
│  │  │  │  ├─ approvals/
│  │  │  │  ├─ team/
│  │  │  │  └─ notifications/
│  │  │  ├─ server/
│  │  │  │  ├─ actions/                  # Server Actions
│  │  │  │  ├─ queries/                  # query RSC
│  │  │  │  └─ auth/                     # session, RBAC guard
│  │  │  ├─ lib/
│  │  │  │  ├─ auth.ts                   # Better Auth server
│  │  │  │  ├─ auth-client.ts
│  │  │  │  └─ env.ts
│  │  │  └─ proxy.ts                     # optimistic auth guard
│  │  ├─ public/
│  │  ├─ next.config.ts
│  │  ├─ components.json
│  │  └─ package.json
│  │
│  └─ worker/                            # Node.js + BullMQ (@autoposter/worker)
│     ├─ src/
│     │  ├─ index.ts                     # bootstrap semua worker + HTTP health
│     │  ├─ workers/
│     │  │  ├─ publisher.worker.ts
│     │  │  ├─ reminder.worker.ts
│     │  │  └─ maintenance.worker.ts
│     │  ├─ jobs/
│     │  │  ├─ reconcile-due-schedules.ts
│     │  │  ├─ check-meta-connections.ts
│     │  │  ├─ send-profile-reminder.ts
│     │  │  ├─ cleanup-deleted-media.ts
│     │  │  ├─ purge-expired-logs.ts
│     │  │  └─ daily-digest.ts
│     │  └─ health.ts                    # health check worker
│     └─ package.json
│
├─ packages/
│  ├─ db/                                # @autoposter/db
│  │  ├─ prisma/schema.prisma
│  │  ├─ prisma.config.ts
│  │  ├─ src/client.ts                   # PrismaClient + adapter-pg
│  │  ├─ src/generated/                  # generated Prisma client
│  │  └─ src/seed.ts
│  ├─ core/                              # @autoposter/core
│  │  ├─ src/content-state.ts            # state machine konten
│  │  ├─ src/schedule-policy.ts          # aturan jadwal, kuota, role
│  │  ├─ src/schemas/                    # Zod schemas
│  │  ├─ src/crypto.ts                   # AES-256-GCM, HMAC
│  │  ├─ src/rate-limit.ts               # Redis rate limiter
│  │  └─ src/errors.ts                   # AppError + kode error
│  ├─ queue/                             # @autoposter/queue
│  │  ├─ src/queues.ts
│  │  ├─ src/jobs.ts
│  │  └─ src/connection.ts
│  ├─ meta/                              # @autoposter/meta
│  ├─ ai/                                # @autoposter/ai
│  ├─ storage/                           # @autoposter/storage
│  ├─ email/                             # @autoposter/email
│  └─ config/                            # @autoposter/config
│
├─ docker-compose.yml                    # Postgres 17 + Redis 7 untuk lokal
├─ pnpm-workspace.yaml
├─ turbo.json
└─ package.json
```

### Justifikasi

- **Next.js 16 + TypeScript:** satu bahasa dan satu repo untuk UI, API, dan validasi; Server Components mempercepat halaman dashboard/kalender; Server Actions mengurangi boilerplate API. Next.js 16 memakai `proxy.ts` untuk pengecekan sesi optimistis di edge, sementara pengecekan otorisasi tetap di server.
- **PostgreSQL + Prisma 7:** data sangat relasional (workspace → anggota → page → konten → jadwal → log) dan butuh transaksi untuk mencegah posting ganda. Prisma memberi type safety dan migrasi berversi; driver adapter `pg` dipakai sesuai arah Prisma 7.
- **Redis + BullMQ:** delayed job, retry berjenjang, deduplikasi berbasis `jobId`, dan lock atomik adalah kebutuhan inti penjadwalan. Worker terpisah tidak membebani server web dan bisa di-scale horizontal.
- **Better Auth:** mendukung email/password, verifikasi email, reset password, sesi berbasis database, Prisma adapter, dan rate limit tanpa membangun auth dari nol.
- **Railway:** satu platform untuk web, worker, PostgreSQL, dan Redis dengan private networking — paling sederhana untuk memenuhi target V1 (1.000 pengguna aktif, 100 concurrent). Web dan worker tetap bisa di-scale terpisah.
- **Cloudflare R2:** kompatibel S3, upload langsung via presigned URL, dan signed URL untuk diambil Meta saat publikasi; tidak membebani bandwidth aplikasi.
- **OpenAI Responses API + abstraksi provider:** structured output JSON Schema cocok untuk menghasilkan 3 variasi caption + hashtag secara konsisten; `packages/ai` memungkinkan ganti model/penyedia lewat env.

> **Catatan dependency Meta:** izin yang diminta adalah `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, ditambah `publish_video` untuk publikasi video. Versi Graph API di-pin lewat env `META_GRAPH_VERSION` (contoh saat ini: v27.0) dan ditinjau berkala.

---

## Bagian 2 — Database Design

### Ringkasan Database

| Item | Detail |
|---|---|
| Database | PostgreSQL 17 (Railway managed) |
| ORM / Driver | Prisma ORM 7.x + `@prisma/adapter-pg` (`pg`) |
| Pendekatan | Relasional, ternormalisasi untuk data inti; `JSONB` hanya untuk metadata fleksibel |
| Tools Migrasi | Prisma Migrate (`prisma migrate dev` / `prisma migrate deploy`) |
| ID | UUID v7 untuk tabel bisnis (terurut waktu), cuid/UUID untuk tabel Better Auth |
| Waktu | Semua kolom waktu `timestamptz` (UTC); konversi ke zona waktu pengguna di aplikasi |
| Enkripsi | Token Meta disimpan sebagai `ciphertext + iv + auth_tag + key_version` (AES-256-GCM) |
| Multi-tenant | Hampir semua tabel bisnis memiliki `workspace_id`; query wajib terfilter `workspace_id` |

### Entity Overview

#### 1. Autentikasi (dikelola Better Auth + perluasan)

| Entity | Key Fields | Relasi |
|---|---|---|
| `User` | `id`, `name`, `email` (unik), `emailVerified`, `image`, `timezone` (default `Asia/Jakarta`), `createdAt`, `updatedAt` | ← `Session`, `Account`, `WorkspaceMember` → Workspace (N:M) |
| `Session` | `id`, `userId`, `token` (unik), `expiresAt`, `ipAddress`, `userAgent`, `createdAt`, `updatedAt` | → User (N:1) |
| `Account` | `id`, `userId`, `providerId`, `accountId`, `password` (hash) | → User (N:1) |
| `Verification` | `id`, `identifier`, `value`, `expiresAt` | dipakai verifikasi email & reset password |
| `NotificationPreference` | `userId` (PK), `emailOnPublishFailed`, `emailOnReconnect`, `emailOnApproval`, `emailOnInvite`, `emailOnProfileReminder`, `dailyDigest`, `updatedAt` | → User (1:1) |

> Catatan Better Auth: sesi disimpan di database dengan masa berlaku sliding 7 hari (diperpanjang maksimal sekali per hari) dan **batas absolut 30 hari** yang ditegakkan di server dari `Session.createdAt`. Reset password mencabut semua sesi lain milik user.

#### 2. Workspace & Kolaborasi

| Entity | Key Fields | Relasi |
|---|---|---|
| `Workspace` | `id`, `name`, `timezone`, `approvalRequired` (default `false`), `deletedAt`, `createdAt`, `updatedAt` | → `WorkspaceMember`, `MetaAccount`, `FacebookPage`, `Content`, dll. |
| `WorkspaceMember` | `id`, `workspaceId`, `userId`, `role` (`OWNER`, `ADMIN`, `EDITOR`, `APPROVER`), `createdAt` | → Workspace (N:1), → User (N:1); unik `(workspaceId, userId)` |
| `WorkspaceInvitation` | `id`, `workspaceId`, `email`, `role`, `tokenHash` (unik), `status` (`PENDING`, `ACCEPTED`, `EXPIRED`, `REVOKED`), `invitedById`, `expiresAt`, `acceptedAt`, `createdAt` | → Workspace (N:1) |
| `AuditLog` | `id`, `workspaceId`, `actorUserId` (nullable), `action`, `entityType`, `entityId`, `metadata` (JSONB), `ipHash`, `createdAt` | → Workspace (N:1), → User (N:1, opsional) |

- Batas kuota (maks. 5 anggota, 3 akun Meta, 5 Halaman aktif) ditegakkan di service layer dalam transaksi, bukan hanya di UI.
- Owner terakhir tidak boleh dihapus/diturunkan perannya (dicek dalam transaksi yang sama saat perubahan peran).

#### 3. Integrasi Meta

| Entity | Key Fields | Relasi |
|---|---|---|
| `MetaAccount` | `id`, `workspaceId`, `fbUserId`, `fbUserName`, `userTokenCiphertext`, `userTokenIv`, `userTokenTag`, `tokenKeyVersion`, `tokenExpiresAt`, `status` (`CONNECTED`, `NEEDS_RECONNECT`, `REVOKED`), `connectedById`, `lastCheckedAt`, `createdAt`, `updatedAt` | → Workspace (N:1); → `FacebookPage` (1:N) |
| `FacebookPage` | `id`, `workspaceId`, `metaAccountId`, `fbPageId` (unik global), `name`, `pictureUrl`, `tasks` (JSONB: `CREATE_CONTENT`, `MANAGE`, dll.), `pageTokenCiphertext`, `pageTokenIv`, `pageTokenTag`, `tokenKeyVersion`, `status` (`CONNECTED`, `NEEDS_RECONNECT`, `DISABLED`), `lastSyncedAt`, `connectedAt`, `updatedAt` | → Workspace (N:1), → MetaAccount (N:1); ← `PageSchedule` (1:N) |

- `fbPageId` unik global: satu Halaman hanya boleh terhubung ke satu workspace.
- `userToken` adalah long-lived user access token (digunakan untuk sinkronisasi ulang daftar Halaman); `pageToken` adalah long-lived Page access token untuk publikasi.
- OAuth state tidak disimpan di DB: memakai cookie `HttpOnly` berisi nonce + `workspaceId` + `userId` yang ditandatangani HMAC dan kedaluwarsa 10 menit.

#### 4. Konten & AI

| Entity | Key Fields | Relasi |
|---|---|---|
| `Content` | `id`, `workspaceId`, `authorId`, `kind` (`PAGE_POST`, `PROFILE_POST`), `title`, `brief`, `caption`, `tone` (`CASUAL`, `FORMAL`, `PROMO`), `status` (lihat enum di bawah), `version` (int), `submittedAt`, `approvedById`, `approvedAt`, `deletedAt`, `createdAt`, `updatedAt` | → Workspace, → User; ← `ContentMedia`, `ContentVersion`, `ContentApproval`, `PageSchedule`, `ProfileReminder` |
| `ContentMedia` | `id`, `contentId`, `workspaceId`, `kind` (`IMAGE`, `VIDEO`), `storageKey` (unik), `originalFilename`, `mimeType`, `sizeBytes`, `width`, `height`, `durationSeconds`, `sortOrder`, `status` (`UPLOADING`, `READY`, `FAILED`, `PENDING_DELETE`), `createdAt` | → Content (N:1) |
| `ContentVersion` | `id`, `contentId`, `versionNo`, `caption`, `mediaSnapshot` (JSONB), `changeSource` (`USER`, `AI`, `SYSTEM`), `changedById`, `createdAt` | → Content (N:1); unik `(contentId, versionNo)`; simpan 5 versi terakhir |
| `ContentApproval` | `id`, `contentId`, `workspaceId`, `requestedById`, `requestedAt`, `reviewerId`, `decision` (`APPROVED`, `REJECTED`), `note`, `decidedAt` | → Content (N:1), → User (reviewer) |
| `AiGeneration` | `id`, `workspaceId`, `contentId`, `requestedById`, `tone`, `model`, `promptTokens`, `completionTokens`, `status` (`SUCCESS`, `FAILED`), `quotaDate` (date, zona waktu workspace), `createdAt` | → Workspace, → Content (opsional), → User; untuk kuota 30 generate/hari & audit biaya |
| `ProfileReminder` | `id`, `contentId` (unik), `workspaceId`, `remindAt`, `channel` (`IN_APP`, `EMAIL`, `BOTH`), `status` (`SCHEDULED`, `REMINDED`, `POSTED`, `CANCELLED`), `firstSentAt`, `secondSentAt`, `postedAt`, `updatedAt` | → Content (1:1); hanya untuk `Content.kind = PROFILE_POST` |

**Enum `ContentStatus`:**
`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `SCHEDULED`, `PROCESSING`, `PUBLISHED`, `PARTIALLY_PUBLISHED`, `FAILED`, `CANCELLED`.

- `REJECTED` ditampilkan sebagai "Ditolak — perlu revisi"; saat editor menyimpan perubahan, status kembali ke `DRAFT` dengan catatan penolakan tersimpan di `ContentApproval`.
- `PARTIALLY_PUBLISHED` adalah status turunan saat sebagian Halaman sudah `PUBLISHED` dan sebagian lain `FAILED`/`CANCELLED`. Status agregat ini memperjelas status konten tanpa mengubah status per Halaman di `PageSchedule`.
- Saat `approvalRequired = false`, konten `DRAFT` boleh langsung dijadwalkan dan otomatis dianggap `APPROVED` (dicatat di audit log).

#### 5. Penjadwalan & Publikasi

| Entity | Key Fields | Relasi |
|---|---|---|
| `PageSchedule` | `id`, `workspaceId`, `contentId`, `pageId`, `scheduledFor` (timestamptz), `status` (`SCHEDULED`, `HELD`, `PROCESSING`, `PUBLISHED`, `FAILED`, `CANCELLED`), `autoRetryCount` (default 0), `attemptCount` (default 0), `nextAttemptAt`, `processingStartedAt`, `externalPostId`, `permalinkUrl`, `publishedAt`, `lastErrorCode`, `lastErrorMessage`, `lastErrorUserMessage`, `uncertain` (bool), `cancelledAt`, `createdById`, `createdAt`, `updatedAt` | → Content (N:1), → FacebookPage (N:1), → Workspace; ← `PublishAttempt` (1:N); unik `(contentId, pageId)` |
| `PublishAttempt` | `id`, `scheduleId`, `workspaceId`, `attemptNo`, `trigger` (`AUTO`, `RETRY`, `MANUAL`), `startedAt`, `finishedAt`, `outcome` (`SUCCESS`, `RETRYABLE_ERROR`, `PERMANENT_ERROR`, `UNCERTAIN`), `httpStatus`, `errorCode`, `errorMessage`, `externalPostId`, `createdAt` | → PageSchedule (N:1); unik `(scheduleId, attemptNo)` |

- Unik `(contentId, pageId)` mencegah dua jadwal untuk konten dan Halaman yang sama. Jika jadwal dibatalkan lalu dijadwalkan ulang, baris yang sama diaktifkan kembali; riwayat percobaan tetap tersimpan di `PublishAttempt`.
- `PageSchedule` menjadi sumber kebenaran untuk kalender, status per Halaman, dan rekonsiliasi worker. `Content.status` adalah status agregat yang diperbarui dalam transaksi yang sama setiap kali `PageSchedule` berubah.
- `uncertain = true` menandai percobaan yang timeout setelah request terkirim (mungkin sudah terbit di Meta). Worker wajib memverifikasi sebelum retry agar tidak terjadi posting ganda.

#### 6. Notifikasi

| Entity | Key Fields | Relasi |
|---|---|---|
| `Notification` | `id`, `workspaceId`, `userId`, `type` (`PUBLISH_SUCCESS`, `PUBLISH_FAILED`, `NEEDS_RECONNECT`, `APPROVAL_REQUESTED`, `APPROVAL_DECIDED`, `WORKSPACE_INVITE`, `PROFILE_REMINDER`), `title`, `body`, `link`, `metadata` (JSONB), `readAt`, `createdAt` | → User (N:1), → Workspace (N:1) |

Email tidak disimpan sebagai entitas terpisah; pengiriman email dicatat di log aplikasi dengan `idempotencyKey` Resend (format `<event-type>/<entity-id>`) untuk mencegah duplikasi saat retry.

### Index Strategy

| Tabel | Index | Tujuan |
|---|---|---|
| `User` | `email` (unik) | login & registrasi |
| `Session` | `userId`, `token` (unik), `expiresAt` | validasi sesi & pembersihan sesi kedaluwarsa |
| `WorkspaceMember` | unik `(workspaceId, userId)`; index `userId` | akses workspace user & daftar anggota |
| `WorkspaceInvitation` | unik `tokenHash`; unik parsial `(workspaceId, email) WHERE status = 'PENDING'`; index `(workspaceId, status)` | cegah undangan ganda & lookup undangan |
| `MetaAccount` | unik `(workspaceId, fbUserId)`; index `(workspaceId, status)` | batas 3 akun & monitoring koneksi |
| `FacebookPage` | unik `fbPageId`; index `(workspaceId, status)`, `(metaAccountId)` | cegah Halaman ganda, filter Halaman aktif |
| `Content` | index `(workspaceId, status, updatedAt DESC)`, `(workspaceId, kind, createdAt DESC)`, `(workspaceId, authorId)` | daftar konten, filter status, laporan |
| `ContentMedia` | index `(contentId, sortOrder)`, `(workspaceId, status)`; unik `storageKey` | urutan media, cleanup media |
| `ContentVersion` | unik `(contentId, versionNo)` | riwayat versi |
| `ContentApproval` | index `(contentId, requestedAt DESC)`, `(workspaceId, reviewerId)` | riwayat approval |
| `AiGeneration` | index `(workspaceId, quotaDate, status)` | hitung kuota harian cepat |
| `ProfileReminder` | unik `contentId`; index `(status, remindAt)`, `(workspaceId, status)` | ambil pengingat jatuh tempo |
| `PageSchedule` | unik `(contentId, pageId)`; index `(status, scheduledFor)`, `(status, nextAttemptAt)`, `(workspaceId, scheduledFor)`, `(pageId, status)`; index parsial `(scheduledFor) WHERE status IN ('SCHEDULED','HELD')` | rekonsiliasi due job, kalender, status per Halaman |
| `PublishAttempt` | unik `(scheduleId, attemptNo)`; index `(scheduleId, startedAt DESC)`, `(outcome, createdAt)` | log publikasi & audit retry |
| `Notification` | index `(userId, readAt, createdAt DESC)`, `(workspaceId, createdAt DESC)` | pusat notifikasi & badge unread |
| `AuditLog` | index `(workspaceId, createdAt DESC)`, `(entityType, entityId)`; BRIN `createdAt` | audit & pembersihan retensi |

> Index parsial dan BRIN dibuat lewat raw SQL di file migrasi Prisma, karena tidak didukung langsung di `schema.prisma`.

### Aturan Foreign Key & Retensi

- `onDelete: Cascade` untuk relasi milik workspace: `ContentMedia`, `ContentVersion`, `ContentApproval`, `PageSchedule`, `PublishAttempt`, `ProfileReminder`, `FacebookPage`, `MetaAccount`, `WorkspaceInvitation`.
- `AuditLog.actorUserId` dan `Content.authorId` memakai `onDelete: SetNull` agar jejak audit tetap ada setelah user dihapus.
- `Notification.userId` memakai `Cascade` (notifikasi pribadi ikut terhapus).
- **Hapus konten:** `Content.deletedAt` diisi (soft delete) → jadwal `SCHEDULED`/`HELD` dibatalkan → `ContentMedia.status = PENDING_DELETE` → worker `cleanup-deleted-media` menghapus objek di R2.
- **Hapus akun/workspace:** token Meta dicabut/dihapus, data pribadi dianonimkan, konten di-soft-delete, objek R2 dihapus maksimal 30 hari; log publikasi & audit dipertahankan 90 hari–1 tahun sesuai PRD.
- **Retensi log:** worker pemeliharaan menghapus `PublishAttempt` > 1 tahun, `AuditLog` > 1 tahun, dan `Notification` > 90 hari (dapat dikonfigurasi lewat env).

### Data Flow Utama

1. **Onboarding & integrasi Meta**
   `User` → `Workspace` (1:1 saat registrasi) → `WorkspaceMember(OWNER)` → `MetaAccount` → `FacebookPage` → `AuditLog`.
2. **Membuat & mengolah konten**
   `Content(DRAFT)` → `ContentMedia(UPLOADING → READY)` → `ContentVersion` → `AiGeneration` (kuota & audit) → `Content(PENDING_APPROVAL / APPROVED)`.
3. **Penjadwalan ke Halaman**
   `Content(APPROVED)` → 1..N `PageSchedule(SCHEDULED)` → `Content.status = SCHEDULED` → delayed job BullMQ `publish:{scheduleId}:{scheduledForMs}`.
4. **Publikasi otomatis**
   Worker klaim `PageSchedule` secara atomik → `PROCESSING` → panggil Meta Graph API → `PublishAttempt(SUCCESS)` → `PageSchedule(PUBLISHED, externalPostId)` → update `Content.status` (agregat) → `Notification` + `AuditLog`.
5. **Gagal & retry**
   `PublishAttempt(RETRYABLE_ERROR)` → `autoRetryCount + 1`, `nextAttemptAt = now + backoff` → setelah 3 retry otomatis habis → `FAILED` → `Notification(PUBLISH_FAILED)`. Retry manual membuat `PublishAttempt` baru dengan `trigger = MANUAL`.
6. **Konten profil pribadi**
   `Content(PROFILE_POST)` → `ProfileReminder(SCHEDULED)` → job pengingat → `Notification` + email → pengguna menandai `POSTED` → `ProfileReminder(POSTED)`; tidak ada pemanggilan API publikasi Meta.
7. **Kalender konten**
   `PageSchedule` (join `Content`, `FacebookPage`) + `ProfileReminder` (join `Content`) → dikelompokkan per tanggal sesuai zona waktu pengguna.

---

## Bagian 3 — Interface Design

**Bentuk interface:** Next.js 16 App Router.
- **Halaman & data awal:** React Server Components membaca database langsung lewat fungsi query server (tanpa API publik tambahan).
- **Mutasi form:** Server Actions (`'use server'`) dengan validasi Zod dan otorisasi di dalam action.
- **Proses async, OAuth, webhook, upload, polling:** Route Handlers di bawah `/api`.
- **Auth:** Better Auth menangani seluruh endpoint autentikasi melalui satu catch-all route.

**Legenda akses:** `Publik` = tanpa sesi; `Sesi` = user login; `Editor+` = Owner/Admin/Editor; `Owner/Admin` = pengelola workspace; `Approver` = Owner/Admin/Approver yang bukan pengaju; `Internal` = wajib secret/signature.

### Halaman (App Router Pages)

| Route | Deskripsi | Akses |
|---|---|---|
| `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email` | Halaman autentikasi | Publik |
| `/invite/[token]` | Terima undangan workspace; arahkan login dulu bila belum punya sesi | Publik/Sesi |
| `/dashboard` | Ringkasan: jadwal terdekat, status publikasi, status koneksi Meta, approval tertunda, checklist onboarding | Sesi |
| `/content` | Daftar konten dengan filter status, jenis, dan Halaman | Anggota workspace |
| `/content/new` | Form buat konten baru | Editor+ |
| `/content/[id]` | Editor konten, AI caption, pratinjau, upload media, riwayat versi, status publikasi | Anggota (lihat); Editor+ (ubah) |
| `/calendar` | Kalender bulanan/mingguan/daftar + filter Halaman & status | Anggota workspace |
| `/pages` | Daftar akun Meta & Halaman, status koneksi, tombol sinkronisasi/reconnect; `?connect=1` menampilkan pemilih Halaman setelah OAuth | Anggota (lihat); Owner/Admin (ubah) |
| `/approvals` | Antrean konten yang menunggu persetujuan dan riwayat keputusan | Owner/Admin/Approver; Editor melihat status pengajuannya |
| `/team` | Daftar anggota, peran, dan undangan | Anggota (lihat); Owner/Admin (kelola) |
| `/notifications` | Pusat notifikasi | Sesi |
| `/settings` | Profil, preferensi notifikasi, dan pengaturan workspace (wajib approval, zona waktu, kuota) | Sesi; pengaturan workspace: Owner/Admin |

### Route Handlers (`/api`)

| Method | Path | Deskripsi | Auth |
|---|---|---|---|
| `GET`, `POST` | `/api/auth/[...all]` | Handler Better Auth: register, login, logout, verifikasi email, lupa/reset password, sesi | Publik/Sesi |
| `GET` | `/api/health` | Health check web (DB + Redis + versi build) | Publik, tanpa data sensitif |
| `GET` | `/api/meta/oauth/start?workspaceId=` | Set cookie state bertanda tangan, redirect ke dialog OAuth Meta | Owner/Admin |
| `GET` | `/api/meta/oauth/callback` | Validasi state, tukar `code` → long-lived user token, enkripsi & simpan `MetaAccount`, redirect ke `/pages?connect=1` | Publik (state valid) |
| `GET` | `/api/meta/webhook` | Verifikasi webhook Meta (`hub.challenge`) | Internal |
| `POST` | `/api/meta/webhook` | Terima event `deauthorize`/penghapusan data: verifikasi `X-Hub-Signature-256`, tandai akun/Halaman `NEEDS_RECONNECT`/`REVOKED`, tahan jadwal terkait | Internal |
| `POST` | `/api/uploads/presign` | Validasi tipe/ukuran file, buat `ContentMedia(UPLOADING)`, kembalikan presigned PUT URL ke R2 | Editor+ |
| `POST` | `/api/uploads/[mediaId]/complete` | Verifikasi objek di R2, ubah media menjadi `READY`, simpan metadata | Editor+ |
| `POST` | `/api/ai/captions` | Generate caption via LLM; cek kuota 30/hari; catat `AiGeneration`; kembalikan 3 variasi | Editor+ |
| `GET` | `/api/calendar?from=&to=&pageId=&status=` | Data kalender (jadwal Halaman + pengingat profil) untuk rentang tanggal | Anggota workspace |
| `GET` | `/api/notifications?unreadOnly=&cursor=` | Polling notifikasi in-app dan jumlah belum dibaca | Sesi |
| `POST` | `/api/cron` | Memicu job pemeliharaan (rekonsiliasi, cek koneksi Meta, cleanup) — cadangan operasional | Internal (`CRON_SECRET`) |

**Worker service (proses terpisah, bukan route web):** `GET /health` di port internal untuk health check Railway.

### Server Actions

#### Konten & AI

| Action | Deskripsi | Akses |
|---|---|---|
| `saveContentDraft({ contentId?, kind, title, brief, caption, tone, mediaIds })` | Membuat atau memperbarui draft; dipakai juga untuk autosave tiap 10 detik | Editor+ |
| `deleteContent({ contentId })` | Soft delete konten, batalkan jadwal yang belum diproses, tandai media `PENDING_DELETE` | Editor+ |
| `submitContentForApproval({ contentId })` | `DRAFT` → `PENDING_APPROVAL`, buat `ContentApproval`, notifikasi ke Approver | Editor+ |
| `approveContent({ contentId, note? })` | `PENDING_APPROVAL` → `APPROVED`, isi `reviewerId`/`decidedAt` | Approver (bukan pengaju) |
| `rejectContent({ contentId, note })` | `PENDING_APPROVAL` → `REJECTED` dengan catatan penolakan | Approver (bukan pengaju) |
| `saveMediaOrder({ contentId, mediaIds })` | Mengatur urutan media (untuk multi-foto) | Editor+ |

#### Penjadwalan & Publikasi

| Action | Deskripsi | Akses |
|---|---|---|
| `scheduleContent({ contentId, pageIds[], scheduledFor, timezone })` | Membuat/mengaktifkan `PageSchedule` per Halaman, validasi status & minimal 10 menit, enqueue delayed job | Editor+ |
| `updateSchedule({ scheduleId, scheduledFor })` | Mengubah waktu jadwal (`SCHEDULED`/`FAILED`), reschedule job | Editor+ |
| `cancelSchedule({ scheduleId })` | Membatalkan jadwal (`SCHEDULED`/`HELD`/`FAILED`), hapus job dari antrean | Editor+ |
| `retrySchedule({ scheduleId, confirmUncertain? })` | Retry manual untuk jadwal `FAILED`; `confirmUncertain` wajib bila `uncertain = true` | Editor+ |
| `scheduleProfileReminder({ contentId, remindAt, channel })` | Membuat/memperbarui pengingat konten profil pribadi | Editor+ |
| `markProfilePosted({ contentId })` | Menandai konten profil sudah diposting manual | Editor+ |
| `cancelProfileReminder({ contentId })` | Membatalkan pengingat konten profil | Editor+ |

#### Koneksi Meta

| Action | Deskripsi | Akses |
|---|---|---|
| `selectFacebookPages({ metaAccountId, fbPageIds[] })` | Menyimpan Halaman terpilih beserta token terenkripsi; maks. 5 Halaman aktif, `fbPageId` unik global | Owner/Admin |
| `syncFacebookPages()` | Sinkronisasi ulang nama, foto, `tasks`, dan status izin; token tidak valid → `NEEDS_RECONNECT` | Owner/Admin |
| `disconnectPage({ pageId })` | Konfirmasi lalu cabut Halaman; jadwal belum terbit dibatalkan, status `DISABLED`, audit log | Owner/Admin |
| `disconnectMetaAccount({ metaAccountId })` | Cabut akun Meta beserta Halaman terkait dan tokennya | Owner/Admin |

#### Persetujuan, Tim & Workspace

| Action | Deskripsi | Akses |
|---|---|---|
| `acceptInvitation({ token })` | Menerima undangan; email sesi harus sama dengan email undangan | Sesi (email terverifikasi) |
| `inviteMember({ email, role })` | Kirim undangan; maks. 5 anggota; role `ADMIN`/`EDITOR`/`APPROVER` | Owner/Admin |
| `resendInvitation({ invitationId })` / `revokeInvitation({ invitationId })` | Kirim ulang atau batalkan undangan | Owner/Admin |
| `changeMemberRole({ memberId, role })` | Ubah peran anggota; transfer `OWNER` hanya oleh Owner saat ini | Owner/Admin |
| `removeMember({ memberId })` | Keluarkan anggota; Owner tidak bisa dikeluarkan | Owner/Admin |
| `updateWorkspaceSettings({ name, timezone, approvalRequired })` | Ubah pengaturan workspace; mengaktifkan `approvalRequired` butuh ≥ 2 anggota yang memenuhi syarat | Owner/Admin |
| `updateProfile({ name, timezone })` | Ubah profil sendiri | Sesi |
| `updateNotificationPreferences({ ... })` | Ubah preferensi notifikasi sendiri | Sesi |
| `markNotificationRead({ notificationId })` / `markAllNotificationsRead()` | Tandai notifikasi dibaca | Sesi |
| `requestAccountDeletion({ password })` | Konfirmasi password, cabut token Meta, jadwalkan penghapusan data & media | Sesi |

### Kontrak API Penting

**Format error standar (Route Handlers):**
```json
{
  "error": {
    "code": "SCHEDULE_TOO_SOON",
    "message": "Jadwal minimal 10 menit dari sekarang.",
    "correlationId": "req_01J..."
  }
}
```
Kode HTTP: `400` validasi, `401` belum login, `403` tanpa izin/role, `404` tidak ditemukan, `409` konflik (mis. Halaman sudah terhubung ke workspace lain), `422` melanggar aturan bisnis, `429` kuota/rate limit, `502` kegagalan penyedia eksternal. Server Action mengembalikan `{ ok: true, data }` atau `{ ok: false, error }` untuk error yang bisa ditampilkan di form.

**Upload media:**
```json
// POST /api/uploads/presign
{ "contentId": "uuid | null", "filename": "foto.jpg", "mimeType": "image/jpeg", "sizeBytes": 2450000, "kind": "IMAGE" }

// 200
{ "mediaId": "uuid", "uploadUrl": "https://<r2>...presigned...", "storageKey": "ws/.../uuid.jpg", "expiresInSeconds": 600 }
```
Setelah browser `PUT` langsung ke `uploadUrl`, panggil `POST /api/uploads/[mediaId]/complete` → `{ "media": { "id": "...", "status": "READY", "urlPreview": "...signed..." } }`.

**Generate caption:**
```json
// POST /api/ai/captions
{ "contentId": "uuid", "brief": "Promo diskon 20% kue basah akhir pekan", "tone": "PROMO", "pageId": "uuid | null", "mediaIds": ["uuid"] }

// 200
{ "variations": [
    { "caption": "...", "hashtags": ["#kuebasah", "#promo"] },
    { "caption": "...", "hashtags": [] },
    { "caption": "...", "hashtags": [] }
  ],
  "usage": { "used": 4, "limit": 30, "remaining": 26 } }
```

**Notifikasi (polling):**
```json
// GET /api/notifications?unreadOnly=true&cursor=...
{ "items": [{ "id": "uuid", "type": "PUBLISH_FAILED", "title": "...", "body": "...", "link": "/content/uuid", "readAt": null, "createdAt": "..." }],
  "nextCursor": "...",
  "unreadCount": 2 }
```

### Otorisasi & Pola Akses

- Setiap halaman dashboard memuat `activeWorkspaceId` dari sesi; **setiap query dan action wajib memverifikasi keanggotaan user di workspace tersebut** sebelum membaca/menulis data.
- Matriks izin ringkas:
  - **Owner/Admin:** kelola akun Meta & Halaman, anggota, pengaturan workspace, serta seluruh aksi konten.
  - **Editor:** buat/edit/hapus konten, generate AI, jadwalkan/ubah/batalkan/retry jadwal, pengingat profil.
  - **Approver:** menyetujui/menolak konten (bukan konten yang ia ajukan); tidak dapat mengubah konten atau koneksi Meta.
  - **Semua anggota:** melihat dashboard, konten, kalender, Halaman, notifikasi, dan mengubah profil/preferensi notifikasi sendiri.
- Approval hanya berlaku bila `workspace.approvalRequired = true`. Jika `false`, `scheduleContent` boleh langsung dari `DRAFT` dan menandai konten `APPROVED` sebelum `SCHEDULED`.

---

## Bagian 4 — Alur Logika & Business Rules

**Prinsip umum:**
- Semua waktu disimpan dalam UTC (`timestamptz`); tampilan dan validasi "10 menit dari sekarang" dihitung dari waktu server.
- Setiap mutasi yang mengubah status konten/jadwal berjalan dalam **satu transaksi database** dan menulis `AuditLog` untuk aksi sensitif.
- Setiap action/route memvalidasi: sesi → keanggotaan workspace → peran → aturan bisnis.
- Database adalah sumber kebenaran; Redis hanya antrean. Semua job harus idempoten dan memvalidasi ulang state di DB sebelum bekerja.

### Alur 1 — Autentikasi, Sesi & Akun

1. **Registrasi:** Better Auth memvalidasi email unik dan password (min. 8 karakter, ada huruf dan angka) → membuat `User`, `Account` (password hash Argon2id), dan mengirim email verifikasi via Resend. Hook setelah user dibuat membuat `Workspace` pribadi + `WorkspaceMember(OWNER)` + `NotificationPreference` default.
2. **Login:** rate limiter Redis mengecek kegagalan per email+IP; 5 kegagalan dalam 15 menit → blokir 15 menit (HTTP 429). Kredensial valid → Better Auth membuat `Session` (cookie `HttpOnly`, `Secure`, `SameSite=Lax`).
3. **Sesi:** masa berlaku sliding 7 hari, diperpanjang maksimal sekali sehari (`updateAge` 24 jam); batas absolut 30 hari sejak `Session.createdAt` dicek di server. Logout menghapus sesi aktif.
4. **Verifikasi email:** tautan Better Auth menandai `emailVerified`. Login tetap boleh sebelum verifikasi, tetapi koneksi Meta diblokir (`EMAIL_NOT_VERIFIED`) dan UI menampilkan banner verifikasi.
5. **Lupa password:** selalu kembalikan respons generik ("Jika email terdaftar, tautan telah dikirim"). Token reset berlaku 30 menit, sekali pakai. Setelah reset berhasil, semua sesi lain dicabut dan email konfirmasi dikirim.
6. **Hapus akun:** konfirmasi password → jika Owner masih punya anggota lain, wajib transfer kepemilikan dulu (`TRANSFER_OWNERSHIP_REQUIRED`); jika tidak, workspace di-soft-delete, token Meta dicabut, data pribadi dianonimkan, media ditandai `PENDING_DELETE` dan dihapus job cleanup ≤ 30 hari.

### Alur 2 — Koneksi Meta & Pemilihan Halaman

1. User (Owner/Admin, email terverifikasi) menekan "Hubungkan Facebook" → server memeriksa jumlah `MetaAccount` aktif (status `CONNECTED`/`NEEDS_RECONNECT`) < 3.
2. Server membuat state OAuth acak + `workspaceId` + `userId` + waktu kedaluwarsa (10 menit), menandatanganinya dengan HMAC, menyimpannya di cookie `HttpOnly`, lalu redirect ke dialog OAuth Meta dengan scope `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `publish_video`.
3. **Callback:** server memverifikasi state (signature, expiry, kecocokan dengan sesi), menghapus cookie state, dan menukar `code` → short-lived user token → **long-lived user token** via `GET /oauth/access_token?grant_type=fb_exchange_token` (hanya di server; App Secret tidak pernah ke client).
4. Jika user menolak izin (`error_access_denied`), tidak ada data disimpan; redirect ke `/pages` dengan pesan.
5. Server mengenkripsi user token (AES-256-GCM) dan melakukan upsert `MetaAccount` (`workspaceId + fbUserId`), status `CONNECTED`.
6. Server mengambil daftar Halaman via `GET /me/accounts` (atau `/{app-scoped-user-id}/accounts`) dengan field `id, name, picture, tasks, access_token`, lalu redirect ke `/pages?connect=1` yang menampilkan Halaman yang bisa dipilih.
7. **Pemilihan Halaman (`selectFacebookPages`):** hanya Halaman dengan task `CREATE_CONTENT` (dan `MANAGE`/`MODERATE` sesuai ketentuan Meta) yang dapat dipilih; maks. 5 Halaman aktif per workspace; `fbPageId` yang sudah terhubung ke workspace lain ditolak (409). Token Halaman diambil dari respons `/me/accounts` dengan user token long-lived, dienkripsi, lalu `FacebookPage` disimpan dengan status `CONNECTED`.
8. Halaman yang tidak dipilih tidak disimpan. Sinkronisasi ulang (`syncFacebookPages`) memperbarui nama, foto, tasks, dan token Halaman aktif.

### Alur 3 — Monitoring Koneksi, Reconnect & Webhook

1. Worker `check-meta-connections` berjalan setiap 6 jam: memvalidasi user token (`GET /me?fields=id,name`) dan Page token (`GET /{fbPageId}?fields=id,name,tasks`) untuk semua akun/Halaman aktif.
2. Jika token tidak valid, izin dicabut, atau task `CREATE_CONTENT` hilang → `FacebookPage.status = NEEDS_RECONNECT` (dan `MetaAccount.status = NEEDS_RECONNECT` bila user token bermasalah), semua `PageSchedule` berstatus `SCHEDULED` pada Halaman itu diubah menjadi `HELD`, lalu Owner/Admin mendapat notifikasi in-app + email.
3. **Saat pengguna menghubungkan ulang** (OAuth ulang + `syncFacebookPages`/`selectFacebookPages`): Halaman kembali `CONNECTED`. Untuk setiap jadwal `HELD`:
   - Jika `now <= scheduledFor + 60 menit` → status kembali `SCHEDULED`; jika sudah lewat waktu, langsung enqueue job publikasi.
   - Jika `now > scheduledFor + 60 menit` → status `FAILED` dengan error `RECONNECT_TIMEOUT`, lalu notifikasi.
4. **Webhook Meta:** `GET` menjawab `hub.challenge` bila `hub.verify_token` cocok; `POST` memverifikasi `X-Hub-Signature-256` dengan App Secret. Event `deauthorize`/penghapusan data → akun `REVOKED`/Halaman `NEEDS_RECONNECT`, token dihapus, jadwal `SCHEDULED` → `HELD`.
5. **Putuskan Halaman/akun oleh pengguna:** konfirmasi → jadwal `SCHEDULED`/`HELD` dibatalkan (`CANCELLED`), Halaman `DISABLED` (atau akun `REVOKED`), token terenkripsi dihapus, audit log dicatat.
6. **Publikasi gagal karena token/izin** (lihat Alur 6): Halaman ditandai `NEEDS_RECONNECT` dan jadwal `SCHEDULED` lainnya ikut `HELD`.

### Alur 4 — Konten, AI Caption & Persetujuan

**4a. Draft & autosave**
1. `saveContentDraft` memvalidasi input (judul, brief, caption, tone, media) dan menyimpan `Content` berstatus `DRAFT` (kecuali disebut lain di bawah).
2. Minimal harus ada caption atau minimal satu media `READY` sebelum konten bisa diajukan/disetujui/dijadwalkan.
3. Media diunggah lewat alur: `presign` (buat `ContentMedia(UPLOADING)`, validasi MIME/ukuran terhadap config Meta) → browser `PUT` ke R2 → `complete` (HEAD objek di R2, cocokkan ukuran, ubah `READY`; jika gagal tetap `UPLOADING`/`FAILED`). Presigned URL berlaku 10 menit; `urlPreview` berupa signed GET berumur pendek.
4. Setiap perubahan caption/media membuat `ContentVersion` baru (maks. 5 terakhir disimpan; versi lebih lama dihapus).
5. **Aturan edit berdasarkan status:**
   - `DRAFT`/`REJECTED`/`APPROVED` → boleh diedit; `REJECTED` kembali ke `DRAFT`.
   - `PENDING_APPROVAL` → tidak boleh diedit (harus ditolak/diputuskan dulu).
   - Ada jadwal `PROCESSING` → edit diblokir (409).
   - Ada jadwal `SCHEDULED`/`HELD` (tidak ada `PROCESSING`/`PUBLISHED`) → edit diizinkan setelah konfirmasi; semua jadwal non-terminal dibatalkan, job dihapus, approval dibatalkan (`approvedAt`/`approvedById` dikosongkan), status → `DRAFT`.
   - Ada jadwal `PUBLISHED` → konten read-only (agar riwayat publikasi tidak berubah).
   - Semua jadwal `FAILED` (tanpa `PUBLISHED`) → edit diizinkan; status → `DRAFT`, baris jadwal `FAILED` tetap ada sampai dijadwalkan ulang.
6. `deleteContent`: blokir bila ada `PROCESSING`; batalkan jadwal non-terminal, soft delete (`deletedAt`), media `PENDING_DELETE`.

**4b. AI Caption**
1. `POST /api/ai/captions` memeriksa peran Editor+, `brief` tidak kosong, dan kuota: hitung `AiGeneration` dengan `status = SUCCESS` dan `quotaDate` = tanggal hari ini di zona waktu workspace. Jika ≥ 30 → 429 `AI_QUOTA_EXCEEDED`.
2. Rate limit burst 5 request/menit per user via Redis.
3. Server menyusun prompt: brief, tone, konteks Halaman (opsional), hashtag, bahasa Indonesia, larangan menambah klaim di luar brief. Bila `mediaIds` berisi gambar, kirim sebagai input gambar; video hanya memakai brief.
4. Panggil OpenAI Responses API dengan **structured output JSON Schema**: `{ variations: [{ caption, hashtags[] }] }` (3 item), timeout 30 detik, retry SDK maksimal 1 kali.
5. Sukses → simpan `AiGeneration(SUCCESS, quotaDate, token usage)` dan kembalikan 3 variasi; **tidak** mengubah `Content.caption` otomatis. Gagal → simpan `AiGeneration(FAILED)`, tidak memotong kuota, kembalikan 502/504 dengan pesan ramah; draft tidak berubah.

**4c. Persetujuan**
1. Jika `workspace.approvalRequired = false`: `scheduleContent` boleh dari `DRAFT` dan otomatis menganggap konten disetujui (mencatat `approvedAt`, audit `content.auto_approved`).
2. Jika `approvalRequired = true`:
   - `submitContentForApproval`: hanya dari `DRAFT`/`REJECTED`, harus ada caption/media; cari reviewer eligible (anggota dengan peran `OWNER`/`ADMIN`/`APPROVER` yang bukan pengaju). Jika tidak ada → 422 `NO_ELIGIBLE_APPROVER`. Status → `PENDING_APPROVAL`, buat `ContentApproval` dengan `requestedById`, notifikasi ke semua reviewer eligible.
   - `approveContent`: aktor harus `OWNER`/`ADMIN`/`APPROVER` dan **bukan `requestedById`**; status → `APPROVED`, isi `approvedById`, `approvedAt`, keputusan `APPROVED`; notifikasi ke pengaju.
   - `rejectContent`: catatan wajib diisi; keputusan `REJECTED` dengan `note`; status konten → `REJECTED` (UI: "Ditolak — perlu revisi"); notifikasi ke pengaju. Saat editor menyimpan perubahan, status kembali `DRAFT`.
   - Perubahan konten setelah `APPROVED` mengosongkan approval dan mengembalikan status ke `DRAFT`; konten harus diajukan dan disetujui ulang.
   - Mengaktifkan `approvalRequired` butuh minimal 2 anggota workspace dan minimal satu anggota dengan peran `OWNER`/`ADMIN`/`APPROVER`; jika tidak terpenuhi → 422 `APPROVAL_NEEDS_TWO_MEMBERS`.

### Alur 5 — Penjadwalan ke Halaman

1. `scheduleContent({ contentId, pageIds[], scheduledFor, timezone })`:
   - Validasi peran Editor+, konten milik workspace, `kind = PAGE_POST`, tidak soft-deleted, tidak memiliki jadwal `PUBLISHED` (read-only), dan tidak sedang `PROCESSING`.
   - Validasi `pageIds` 1–5 Halaman `CONNECTED` milik workspace, tanpa duplikat.
   - Validasi waktu: `scheduledFor >= now + 10 menit` (gunakan waktu UTC dari ISO string; `timezone` hanya untuk tampilan/log).
   - Validasi persetujuan: bila `approvalRequired = true`, konten harus memiliki approval valid (`approvedAt != null`) dan status bukan `PENDING_APPROVAL`/`REJECTED`/`DRAFT`; bila tidak → 422 `APPROVAL_REQUIRED`.
   - Dalam transaksi: untuk setiap Halaman lakukan upsert `PageSchedule` (baris `(contentId, pageId)` yang sudah ada dengan status `CANCELLED`/`FAILED` diaktifkan kembali): set `status = SCHEDULED`, `scheduledFor`, reset `autoRetryCount = 0`, `nextAttemptAt = null`, `uncertain = false`, error fields = null, `cancelledAt = null`; hitung ulang status `Content`; tulis audit.
   - Setelah commit: hapus job lama (jika ada) lalu enqueue `publish-page` dengan `jobId` deterministik `publish:{scheduleId}:{scheduledForMs}` (unik per jadwal/percobaan sehingga enqueue ganda terdeduplikasi), `delay = scheduledFor - now`, payload `{ scheduleId, scheduledFor }`. Jika enqueue gagal, jadwal tetap tersimpan dan job rekonsiliasi (setiap menit) akan mengambilnya.
2. **Status agregat konten** dihitung ulang fungsi `recomputeContentStatus` setiap kali `PageSchedule` berubah:
   - semua jadwal aktif `PUBLISHED` → `PUBLISHED`;
   - semua jadwal aktif `FAILED` → `FAILED`;
   - ada yang `PUBLISHED` dan sisanya `FAILED`/`CANCELLED` serta tidak ada yang berjalan → `PARTIALLY_PUBLISHED`;
   - masih ada `SCHEDULED`/`HELD`/`PROCESSING` → `PROCESSING` bila ada yang sedang diproses, selain itu `SCHEDULED`;
   - tidak ada jadwal aktif (semua `CANCELLED`) → kembali ke `APPROVED` bila approval valid, atau `DRAFT`.
3. **Ubah jadwal (`updateSchedule`):** hanya `SCHEDULED`/`FAILED`; waktu baru ≥ now + 10 menit; reset error/uncertain/`autoRetryCount = 0`; status → `SCHEDULED`; hapus job lama, enqueue job baru; audit log.
4. **Batalkan jadwal (`cancelSchedule`):** hanya `SCHEDULED`/`HELD`/`FAILED`; `PROCESSING`/`PUBLISHED` ditolak (409). Set `CANCELLED`, `cancelledAt`; hapus job delayed bila ada; recompute status konten; audit log.
5. **Retry manual (`retrySchedule`):** hanya `FAILED`; Halaman harus `CONNECTED` (jika `NEEDS_RECONNECT` → 409 minta reconnect dulu). Jika `uncertain = true`, client wajib mengirim `confirmUncertain: true` (UI meminta pengguna memeriksa Halaman). Set `status = SCHEDULED`, `scheduledFor = now`, reset `autoRetryCount = 0`, `uncertain = false`, error fields; enqueue job segera; audit log.

### Alur 6 — Worker Publikasi Otomatis

**6a. Klaim job (atomik & idempoten)**
1. Job `publish-page` diterima worker. Sebelum klaim, worker memeriksa `PageSchedule` di DB: jika status bukan `SCHEDULED`, atau `scheduledFor` berbeda dari payload (job stale), job selesai tanpa aksi.
2. Klaim atomik: `UPDATE page_schedules SET status='PROCESSING', processing_started_at=now(), attempt_count=attempt_count+1 WHERE id=? AND status='SCHEDULED' AND scheduled_for <= now() RETURNING *`. Jika 0 baris → no-op.
3. Jika `now > scheduledFor + 60 menit` → jadwal `FAILED` (`PAST_TOLERANCE`), bukan dipublikasikan.
4. Validasi prasyarat: konten tidak soft-deleted dan masih `PAGE_POST`; Halaman `CONNECTED` (jika `NEEDS_RECONNECT` → jadwal `HELD`; jika `DISABLED` → `FAILED` permanen); semua media `READY`. Token didekripsi hanya di memori worker.

**6b. Pemanggilan Meta Graph API**
| Jenis konten | Endpoint & langkah |
|---|---|
| Teks / tautan | `POST /{pageId}/feed` dengan `message = caption` (URL di dalam caption otomatis menjadi tautan) |
| 1 foto | `POST /{pageId}/photos` dengan `url` = signed GET R2 (TTL 15 menit, dapat diakses Meta) dan `caption` |
| Multi-foto (semua gambar) | Untuk setiap foto: `POST /{pageId}/photos` dengan `published=false` + `url`; kumpulkan `photo_id`; lalu `POST /{pageId}/feed` dengan `message` dan `attached_media[i] = {"media_fbid": "<photo_id>"}` |
| 1 video | Resumable upload ke Meta (Video API) → `POST https://graph-video.facebook.com/{version}/{pageId}/videos` dengan file handle dan `description = caption` |

- V1 tidak mencampur gambar dan video dalam satu konten; jumlah/ukuran media mengikuti batas Meta yang berlaku.
- Semua request memakai versi Graph API dari env `META_GRAPH_VERSION`, timeout terhubung 10 detik dan timeout baca 60 detik.
- Respons sukses (`id` pos/photo/video) disimpan sebagai `externalPostId`; `permalinkUrl = https://www.facebook.com/{postId}`.

**6c. Klasifikasi hasil & retry otomatis**
| Kategori | Contoh | Aksi sistem |
|---|---|---|
| Error sementara sebelum request terkirim | DNS gagal, connection timeout, `ECONNREFUSED`, HTTP 5xx, HTTP 429, rate limit Meta | `PublishAttempt(RETRYABLE_ERROR)`; jika `autoRetryCount < 3`: `autoRetryCount++`, `status = SCHEDULED`, `nextAttemptAt = now + backoff[autoRetryCount]` dengan backoff **1, 5, 15 menit** (atau `Retry-After` Meta jika lebih lama), enqueue delayed job; jika sudah 3 retry → `FAILED` (`RETRY_EXHAUSTED`) + notifikasi |
| Masalah kredensial/izin | Token tidak valid/kedaluwarsa, izin dicabut, `CREATE_CONTENT` hilang (mis. OAuthException code 190/10/200) | `PublishAttempt(PERMANENT_ERROR)`; Halaman/akun `NEEDS_RECONNECT`; jadwal ini dan semua `SCHEDULED` lain di Halaman tersebut → `HELD`; notifikasi reconnect (in-app + email) sesuai Alur 3 |
| Error permanen konten/media | Media gagal diambil/ditolak, format tidak didukung, konten melanggar kebijakan Meta, Halaman dinonaktifkan | `PublishAttempt(PERMANENT_ERROR)`; `status = FAILED`; pesan error ramah + teknis; notifikasi `PUBLISH_FAILED` (in-app + email); tidak ada retry otomatis |
| Tidak pasti (request mungkin sudah diterima Meta) | Read timeout setelah body terkirim, koneksi putus setelah request dikirim, worker crash saat `PROCESSING` > 5 menit | `PublishAttempt(UNCERTAIN)`; `status = FAILED`, `uncertain = true`; **tidak retry otomatis**; notifikasi "Periksa Halaman sebelum mencoba lagi"; retry manual wajib konfirmasi |
| Sukses | Respons Meta berisi ID pos | `PublishAttempt(SUCCESS)`; `status = PUBLISHED`, `externalPostId`, `publishedAt`; recompute status konten; notifikasi in-app `PUBLISH_SUCCESS`; audit log |

- **Maksimal percobaan otomatis = 4** (1 percobaan awal + 3 retry). `attemptCount` menghitung semua percobaan; `autoRetryCount` hanya retry otomatis.
- BullMQ `attempts: 1` untuk queue `publish-page` (retry diatur sendiri oleh worker berdasarkan klasifikasi di atas, bukan retry bawaan BullMQ).
- Email notifikasi memakai idempotency key Resend, mis. `publish-failed/{scheduleId}/{attemptNo}`.
- `PublishAttempt` disimpan untuk log; `Notification` in-app dibuat untuk pembuat konten dan Owner/Admin; email mengikuti preferensi.

**6d. Rekonsiliasi & pemulihan**
- Job `reconcile-due-schedules` berjalan setiap menit:
  - Cari `PageSchedule` berstatus `SCHEDULED` dengan `scheduledFor <= now` dan `scheduledFor > now - 60 menit`; jika belum ada job aktif/delayed, enqueue job (idempoten).
  - `SCHEDULED` dengan `scheduledFor <= now - 60 menit` → `FAILED` (`PAST_TOLERANCE`) + notifikasi.
  - `PROCESSING` dengan `processingStartedAt < now - 5 menit` → dianggap `UNCERTAIN`, set `FAILED`, `uncertain = true`, `PublishAttempt(UNCERTAIN)` bila belum ada, notifikasi.
  - Merekomputasi status konten yang tidak konsisten (mis. setelah crash).
- **Setelah restart/downtime:** job delayed BullMQ yang masih ada akan berjalan; job yang hilang diambil alih rekonsiliasi; jadwal `HELD` hanya diproses setelah Halaman kembali `CONNECTED`.

### Alur 7 — Konten Profil Pribadi (Manual Assist)

1. `Content.kind = PROFILE_POST`; konten tidak bisa dijadwalkan ke Halaman (validasi server menolak `pageIds`).
2. `scheduleProfileReminder({ contentId, remindAt, channel })`: validasi `remindAt >= now + 1 menit`; buat/perbarui `ProfileReminder(SCHEDULED)`; `Content.status = SCHEDULED`; enqueue delayed job `profile-reminder:{contentId}`.
3. Saat jatuh tempo: worker membuat `Notification(PROFILE_REMINDER)` dan mengirim email bila `channel` = `EMAIL`/`BOTH`; set `firstSentAt`, `status = REMINDED`; jadwalkan pengingat kedua 15 menit kemudian.
4. Pengingat kedua hanya dikirim jika `postedAt` masih null dan status belum `POSTED`/`CANCELLED`; set `secondSentAt`.
5. `markProfilePosted`: set `postedAt`, `status = POSTED`, `Content.status = PUBLISHED`; batalkan job pengingat kedua. `cancelProfileReminder`: status `CANCELLED`, `Content.status = CANCELLED`.
6. **Tidak ada panggilan API publikasi Meta untuk profil pribadi.** Statistik publikasi otomatis hanya menghitung `Content.kind = PAGE_POST`.
7. Job rekonsiliasi pengingat (setiap menit) mengambil `ProfileReminder` `SCHEDULED`/`REMINDED` yang jatuh tempo dan belum terkirim.

### Alur 8 — Tim, Peran & Pengaturan Workspace

1. **Undangan:** `inviteMember` (Owner/Admin) memeriksa batas 5 kursi (anggota aktif + undangan `PENDING`), peran yang diizinkan (`ADMIN`, `EDITOR`, `APPROVER`), dan belum ada undangan pending untuk email yang sama. Token acak disimpan sebagai hash, berlaku 7 hari; email undangan dikirim via Resend.
2. **Terima undangan:** user login dengan email terverifikasi yang sama → `WorkspaceMember` dibuat, undangan `ACCEPTED`; jika kursi sudah penuh saat menerima → 409.
3. **Ubah peran:** Owner dapat mengangkat/menurunkan Admin, Editor, Approver; Admin hanya dapat mengubah Editor/Approver. Peran `OWNER` tidak dapat diberikan lewat undangan; **transfer kepemilikan** dilakukan Owner dengan mengubah anggota lain menjadi `OWNER` (dalam satu transaksi, Owner lama otomatis menjadi `ADMIN`).
4. **Keluarkan anggota:** tidak bisa mengeluarkan Owner.
5. **Pengaturan workspace:** nama, zona waktu, `approvalRequired` (Owner/Admin). Perubahan zona waktu hanya memengaruhi tampilan dan perhitungan kuota harian berikutnya, bukan `scheduledFor` yang sudah tersimpan dalam UTC.

### Alur 9 — Notifikasi & Email

1. Event membuat baris `Notification` untuk penerima terkait:
   - `PUBLISH_FAILED` → pembuat konten + Owner/Admin (in-app + email jika preferensi `emailOnPublishFailed`).
   - `PUBLISH_SUCCESS` → pembuat konten (in-app saja; email hanya lewat ringkasan harian bila `dailyDigest = true`).
   - `NEEDS_RECONNECT` → Owner/Admin (in-app + email).
   - `APPROVAL_REQUESTED` → semua reviewer eligible selain pengaju (in-app + email).
   - `APPROVAL_DECIDED` → pengaju (in-app + email).
   - `WORKSPACE_INVITE` → email ke alamat undangan; `PROFILE_REMINDER` → pembuat konten (in-app/email sesuai channel).
2. Pengiriman email memakai Resend dengan idempotency key; kegagalan kirim tidak membatalkan aksi bisnis (retry via BullMQ untuk job email).
3. `daily-digest` berjalan setiap jam dan mengirim ringkasan untuk user dengan `dailyDigest = true` yang waktu lokal workspace-nya menunjukkan pukul 08:00 dan belum dikirim hari itu.
4. Notifikasi > 90 hari dibersihkan worker; pengguna dapat menandai satu atau semua notifikasi sudah dibaca.

### Transisi Status `PageSchedule`

| Dari | Ke | Pemicu |
|---|---|---|
| `SCHEDULED` | `PROCESSING` | Worker mengklaim job saat jatuh tempo |
| `SCHEDULED` | `HELD` | Token/izin Halaman bermasalah atau webhook deauthorize |
| `SCHEDULED` | `CANCELLED` | Pengguna membatalkan |
| `HELD` | `SCHEDULED` | Reconnect berhasil dan masih dalam toleransi 60 menit |
| `HELD` | `FAILED` | Reconnect berhasil tapi sudah lewat 60 menit |
| `HELD` | `CANCELLED` | Pengguna membatalkan |
| `PROCESSING` | `PUBLISHED` | Respons Meta sukses |
| `PROCESSING` | `SCHEDULED` | Error sementara dan retry otomatis masih tersedia |
| `PROCESSING` | `FAILED` | Error permanen, retry habis, `UNCERTAIN`, atau macet > 5 menit |
| `PROCESSING` | `HELD` | Token/izin dicabut saat publikasi |
| `FAILED` | `SCHEDULED` | Retry manual atau ubah jadwal |
| `FAILED` | `CANCELLED` | Pengguna membatalkan |
| `CANCELLED` | `SCHEDULED` | Dijadwalkan ulang (`scheduleContent`) |
| `PUBLISHED` | — | Terminal |

### Background Jobs

| Job | Tipe | Frekuensi | Fungsi |
|---|---|---|---|
| `publish-page` | Delayed / on-demand | Saat jatuh tempo, retry, atau retry manual | Publikasi ke Halaman Facebook |
| `profile-reminder` | Delayed | Saat `remindAt` & +15 menit | Pengingat konten profil pribadi |
| `reconcile-due-schedules` | Repeatable | Setiap 1 menit | Ambil jadwal terlewat, deteksi `PROCESSING` macet, pulihkan antrean |
| `check-meta-connections` | Repeatable | Setiap 6 jam | Validasi token/izin dan tandai `NEEDS_RECONNECT` |
| `cleanup-deleted-media` | Repeatable | Setiap 1 jam | Hapus objek R2 berstatus `PENDING_DELETE`, maks. 30 hari sejak penghapusan akun |
| `purge-expired-logs` | Repeatable | Harian | Hapus `PublishAttempt`/`AuditLog` > 1 tahun, `Notification` > 90 hari |
| `daily-digest` | Repeatable | Setiap 1 jam | Kirim ringkasan harian pada pukul 08:00 waktu lokal workspace |

### Business Rules Ringkas

- **Kuota V1:** maks. 3 akun Meta aktif, 5 Halaman aktif, 5 anggota (aktif + undangan pending), 30 generate AI sukses/hari/workspace (zona waktu workspace), 1 konten maks. 5 Halaman, 5 versi konten terakhir, 1 pengingat profil per konten.
- **Waktu:** jadwal Halaman ≥ now + 10 menit; pengingat profil ≥ now + 1 menit; toleransi reconnect 60 menit; retry otomatis 1/5/15 menit (maks. 3 retry); `PROCESSING` macet > 5 menit → `UNCERTAIN`; token reset password 30 menit; state OAuth 10 menit; presigned upload 10 menit; undangan 7 hari.
- **Sesi & keamanan:** 5 login gagal/15 menit → blokir 15 menit; sesi idle 7 hari, absolut 30 hari; approval hanya oleh peran berwenang yang bukan pengaju.
- **Publikasi:** satu jadwal per `(konten, Halaman)`; tidak ada posting ganda (klaim atomik + status terminal `PUBLISHED` dicek ulang); kegagalan satu Halaman tidak membatalkan Halaman lain; error permanen tidak di-retry otomatis; `UNCERTAIN` tidak di-retry otomatis.
- **Konten:** konten dengan jadwal `PUBLISHED` read-only; edit konten terjadwal membatalkan jadwal non-terminal dan approval; minimal caption atau media sebelum submit/schedule.
- **Audit log wajib:** koneksi/pencabutan Meta, sinkronisasi Halaman, perubahan peran/anggota, pengaturan workspace, pembuatan/perubahan/penghapusan konten, submit/approval, penjadwalan/perubahan/pembatalan/retry, publikasi (sukses/gagal), dan penghapusan akun.

---

## Bagian 5 — Keamanan, Performa, & Deployment

### Keamanan

**Autentikasi & sesi**
- Password di-hash dengan **Argon2id** melalui opsi `emailAndPassword.password.hash/verify` Better Auth (`@node-rs/argon2`; memoryCost 64 MiB, timeCost 3, parallelism 4, outputLen 32). Password asli tidak pernah disimpan atau dicatat.
- Verifikasi email dan reset password memakai Better Auth + Resend; token reset berlaku 30 menit dan sekali pakai; setelah reset semua sesi lain dicabut.
- Cookie sesi: `HttpOnly`, `Secure` (produksi), `SameSite=Lax`, `__Secure-` prefix bila didukung; `trustedOrigins` Better Auth dibatasi ke `APP_URL`.
- Rate limit berbasis Redis (dipakai bersama semua instance web):
  - Login: 5 kegagalan/15 menit per email+IP → blokir 15 menit.
  - Lupa password: 3/15 menit per email dan 10/jam per IP.
  - AI captions: 5/menit per user (di luar kuota 30/hari/workspace).
  - Presign upload: 60/jam per user; API umum: 120/menit per user/IP.
  - Respons `429` + header `Retry-After`; gunakan skrip Lua/atomic INCR+EXPIRE agar aman di multi-instance.
- Endpoint Better Auth memakai `secondaryStorage` Redis untuk rate limit & penyimpanan sesi/verifikasi agar konsisten lintas replika.

**Otorisasi & isolasi tenant**
- Helper terpusat `requireSession()`, `requireWorkspaceMember(role[])`, `requireVerifiedEmail()` dipanggil di awal setiap Server Action, Route Handler, dan fungsi query RSC.
- `workspaceId` dari input klien **tidak pernah dipercaya**; keanggotaan diverifikasi ke DB. Semua query bisnis menyertakan filter `workspaceId`.
- RBAC ditegakkan di server sesuai matriks Bagian 3; UI hanya menyembunyikan tombol, bukan kontrol keamanan.
- Integration test wajib menguji akses lintas workspace (user workspace A tidak bisa membaca/mengubah konten, Halaman, undangan, atau jadwal workspace B) dan akses per peran.

**Token Meta & rahasia**
- Token user/Page dienkripsi AES-256-GCM dengan `TOKEN_ENCRYPTION_KEY` (32 byte, base64) dari Railway variables; simpan `iv`, `authTag`, `keyVersion` untuk rotasi kunci.
- Dekripsi hanya terjadi di memori proses yang membutuhkan (worker publikasi / Meta client); token tidak pernah dikirim ke browser, tidak masuk log, dan tidak dikembalikan API.
- `packages/core/crypto.ts` juga menyediakan HMAC untuk state OAuth; state disimpan di cookie `HttpOnly` berumur 10 menit, sekali pakai, dan diikat ke sesi user.
- OAuth: redirect URI persis terdaftar di Meta App; code exchange dan long-lived token exchange hanya di server; tidak memakai implicit flow; App Secret hanya di env.
- Rotasi kunci: dukung `TOKEN_ENCRYPTION_KEY` + `TOKEN_ENCRYPTION_KEY_PREVIOUS`; job opsional mengenkripsi ulang token dengan `keyVersion` terbaru.
- Secret Railway dipisah per environment (production/staging); `.env*` di-gitignore; tidak ada secret di repo/CI log.

**Upload & media**
- Presign hanya menerima MIME yang diizinkan (JPEG/PNG/WEBP untuk gambar; MP4/MOV untuk video) dan ukuran sesuai batas Meta; object key acak (`ws/{workspaceId}/{mediaId}/{uuid}.ext`), tidak memakai nama file asli.
- Presigned PUT mengikat `Content-Type` dan ukuran; berlaku 10 menit. Bucket R2 privat (tanpa public access); browser & worker memakai signed GET berumur pendek (≤ 15 menit untuk Meta).
- Saat `complete`, server melakukan `HeadObject` untuk memastikan objek ada dan ukuran cocok; verifikasi magic byte/MIME bila memungkinkan. CORS R2 hanya mengizinkan origin aplikasi.
- Bucket lifecycle untuk multipart upload yang gagal/dibatalkan; cleanup objek `PENDING_DELETE` ≤ 30 hari.

**Permukaan serang web**
- Validasi semua input dengan Zod di server (bukan hanya di client); Prisma parameterized query; tidak ada raw SQL tanpa binding.
- React meng-escape output; larang `dangerouslySetInnerHTML`; bila terpaksa, sanitasi dengan DOMPurify.
- Header keamanan via `next.config.ts`: `Strict-Transport-Security` (setelah domain stabil), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy`, dan CSP (minimal `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`; nonce untuk skrip inline bila diperlukan).
- Server Actions memakai pemeriksaan origin bawaan Next.js + `serverActions.allowedOrigins`; Route Handler yang mengubah state memverifikasi header `Origin`.
- Webhook Meta: baca raw body (`await request.text()`), verifikasi `X-Hub-Signature-256` dengan HMAC-SHA256 + perbandingan timing-safe sebelum parsing; tolak bila tidak cocok. `/api/cron` mewajibkan header `Authorization: Bearer <CRON_SECRET>`.
- CSP/CORS tidak membuka endpoint internal; worker tidak memiliki domain publik dan hanya berkomunikasi lewat private networking Railway.

**Rate limit & penyalahgunaan**
- Batasi ukuran body (kecuali upload langsung ke R2), panjang caption/brief, jumlah media per konten, dan jumlah Halaman per jadwal.
- Kuota AI & batas Halaman/akun dicek di transaksi untuk mencegah race condition (mis. dua request bersamaan membuat jadwal ke-6).

**Logging, audit & privasi**
- `pino` JSON log dengan `correlationId` per request/job; redaksi field sensitif (`authorization`, `cookie`, `password`, `token`, `access_token`, `secret`).
- Sentry untuk web & worker: `sendDefaultPii: false`, `beforeSend` menghapus token/cookie/body sensitif; sampling traces 10% produksi.
- `AuditLog` untuk semua aksi sensitif (daftar di Bagian 4) dengan `ipHash` (HMAC), bukan IP mentah.
- Kepatuhan UU PDP: halaman kebijakan privasi, persetujuan saat registrasi, fitur hapus akun, retensi sesuai PRD; data LLM hanya brief/gambar yang diperlukan, tanpa email/token.

### Performa

**Frontend (Next.js)**
- Halaman dashboard dan kalender adalah Server Components; data diambil paralel dengan `Promise.all`, hanya field yang dibutuhkan, dan tidak ada waterfall fetch di client.
- Streaming dengan `Suspense` + skeleton untuk panel yang lambat (kalender, daftar konten); error boundary per segmen.
- Komponen berat (kalender, editor, preview) di-`dynamic import`; gunakan `next/font` dan `next/image` untuk asset UI; hindari library tanggal besar.
- Polling klien dengan TanStack Query: notifikasi setiap 30 detik, status jadwal `PROCESSING` setiap 5 detik; `refetchIntervalInBackground: false`, `staleTime` 10–15 detik, berhenti polling saat tidak ada item aktif.
- Daftar konten & log memakai pagination cursor (default 20, maks. 50); kalender dibatasi rentang maks. 62 hari per request (tampilan bulan + buffer minggu).
- Target LCP ≤ 2,5 detik pada 4G; ukur via Lighthouse CI/Web Vitals.

**Database & query**
- Index sesuai Bagian 2; query kalender memakai `(workspaceId, scheduledFor)` dan hanya mengambil rentang tampil.
- Hindari N+1 dengan `include`/`select` terukur; untuk daftar besar gunakan query terpisah + map di memori.
- Connection pool `pg`: web maks. 10 koneksi per instance, worker maks. 5; total di bawah batas PostgreSQL Railway; siapkan PgBouncer/Railway pooler bila replika bertambah.
- Transaksi klaim publikasi dibuat singkat; **tidak ada transaksi DB yang menunggu panggilan HTTP Meta/LLM**.
- Data yang cepat berubah (status publikasi, koneksi) tidak di-cache; data Halaman boleh di-cache singkat di Redis (≤ 5 menit) dan di-invalidate saat sync.

**Worker & antrean**
- Worker concurrency `PUBLISH_CONCURRENCY` default 5 (dapat dinaikkan 10–20 saat beban naik); tiap job publikasi berdiri sendiri sehingga satu kegagalan tidak memblokir jadwal lain.
- `publish-page` memakai `attempts: 1` di BullMQ; retry diatur worker. Job selesai/gagal dihapus (`removeOnComplete`/`removeOnFail` dengan batas count/age) agar Redis tidak membengkak.
- Job payload kecil (hanya ID + waktu); data besar selalu diambil dari PostgreSQL.
- Repeatable job (`reconcile-due-schedules`, `check-meta-connections`, dll.) memakai job scheduler BullMQ agar hanya ada satu jadwal logis meski worker > 1 replika; eksekusi tetap terdeduplikasi dan idempoten.
- Timeout HTTP: connect 10 detik, baca 60 detik untuk Meta; 30 detik untuk LLM; `Retry-After` dihormati.
- Untuk mencapai target "≥ 99% job mulai diproses ≤ 2 menit dari jadwal", rekonsiliasi berjalan setiap 60 detik dan `PUBLISH_CONCURRENCY` dipantau; alert bila backlog > 10 menit.

**AI & upload**
- Generate caption non-streaming dengan structured output; tampilkan loading & tombol nonaktif selama request; P95 ≤ 10 detik.
- Upload langsung ke R2 (presigned PUT) dengan XHR progress, paralel maks. 10 file; tidak melewati server Next.js.

### Deployment (Railway)

**Topologi layanan dalam satu Railway Project**
| Service | Sumber | Build / Start | Health check | Catatan |
|---|---|---|---|---|
| `web` | Repo GitHub (root repo) | Build: `pnpm install --frozen-lockfile && pnpm --filter @autoposter/web build`; Pre-deploy: `pnpm --filter @autoposter/db migrate:deploy`; Start: `pnpm --filter @autoposter/web start` | `/api/health` | Satu-satunya service dengan domain publik (`app.domain.com`) |
| `worker` | Repo GitHub (root repo) | Build: `pnpm install --frozen-lockfile && pnpm --filter @autoposter/worker build`; Start: `pnpm --filter @autoposter/worker start` | `/health` (port internal `$PORT`, default 3001) | Tanpa domain publik; restart policy `ALWAYS` |
| `Postgres` | Railway managed | — | — | PostgreSQL 17; aktifkan **PITR** di tab Backups |
| `Redis` | Railway managed | — | — | Redis 7; gunakan koneksi private (`REDIS_URL`) |
| Cloudflare R2 | Eksternal | — | — | Bucket privat + CORS untuk `APP_URL` dan `http://localhost:3000` |

- Gunakan **private networking** Railway: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `REDIS_URL=${{Redis.REDIS_URL}}`; jangan ekspos Postgres/Redis ke publik.
- Nomor replika: `web` 1–2, `worker` 1–2 (mulai 1, naikkan saat beban naik). Scale vertikal Postgres/Redis dari dashboard Railway.
- **Environment:** `production` (branch `main`) dan `staging` (branch `develop`/PR) dengan database, Redis, bucket R2, dan kredensial Meta/LLM terpisah.
- **Railway config:** set restart policy `ALWAYS`, healthcheck timeout 30 detik, dan `preDeployCommand` migrasi hanya di service `web` (jangan di worker). Contoh konfigurasi service `web`:
```toml
[deploy]
startCommand = "pnpm --filter @autoposter/web start"
healthcheckPath = "/api/health"
healthcheckTimeout = 30
restartPolicyType = "ALWAYS"
preDeployCommand = "pnpm --filter @autoposter/db migrate:deploy"
```
Service `worker` memakai `startCommand = "pnpm --filter @autoposter/worker start"` dan `healthcheckPath = "/health"` (konfigurasi di dashboard atau file config terpisah).

**Environment Variables utama**
| Variabel | Dipakai | Keterangan |
|---|---|---|
| `APP_URL` | web, worker | URL publik, mis. `https://app.domain.com` |
| `DATABASE_URL` | web, worker, migrasi | Connection string PostgreSQL (private) |
| `REDIS_URL` | web, worker | Koneksi Redis BullMQ/rate limit |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | web | Secret acak ≥ 32 byte; URL = `APP_URL` |
| `META_APP_ID`, `META_APP_SECRET` | web, worker | Dari Meta App Dashboard |
| `META_GRAPH_VERSION` | web, worker | Mis. `v27.0` |
| `META_REDIRECT_URI` | web | Harus sama persis dengan Meta App |
| `META_WEBHOOK_VERIFY_TOKEN` | web | Token verifikasi webhook |
| `TOKEN_ENCRYPTION_KEY` (+ `_PREVIOUS`) | web, worker | Base64 32 byte untuk AES-256-GCM |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT` | web, worker | Kredensial R2 (scoped ke bucket) |
| `OPENAI_API_KEY`, `AI_MODEL` | web | Untuk generate caption |
| `RESEND_API_KEY`, `EMAIL_FROM` | web, worker | Domain pengirim terverifikasi |
| `SENTRY_DSN`, `LOG_LEVEL` | web, worker | Observability |
| `CRON_SECRET` | web | Proteksi `/api/cron` |
| `PUBLISH_CONCURRENCY`, `WORKER_PORT` | worker | Konfigurasi worker |

**CI/CD**
- GitHub Actions pada setiap push/PR: `pnpm install --frozen-lockfile` → `pnpm lint` → `pnpm typecheck` → `pnpm test` → `pnpm build`. E2E Playwright dijalankan pada PR terhadap staging/preview dengan Meta & LLM di-mock (ditambah smoke test manual di Meta development mode).
- `main` → auto-deploy Railway `production`; `develop` → `staging`. Deploy hanya jika CI hijau (branch protection / required checks).
- **Urutan rilis:** backup/PITR aktif → pre-deploy `prisma migrate deploy` → start web baru → worker baru. Migrasi wajib **backward-compatible** (expand → deploy → contract) agar worker versi lama tetap jalan selama rolling deploy.
- Rollback aplikasi: redeploy deployment Railway sebelumnya. Rollback database: restore PITR ke service Postgres baru lalu arahkan `DATABASE_URL` (jangan menimpa sumber secara langsung).

**Backup & Disaster Recovery**
- Aktifkan **Railway Postgres PITR** (Backups → Enable PITR). Railway mengarsipkan WAL via pgBackRest ke bucket `Postgres-PITR` dengan base backup mingguan + incremental harian; retensi ±4 minggu. Verifikasi status arsip secara berkala (`railway postgres pitr status`).
- Tambahan: `pg_dump` harian ke R2 (bucket backup terpisah, lifecycle 30 hari) sebagai cadangan logis; uji restore ke staging minimal sebulan sekali.
- Target **RPO ≤ 1 jam** (WAL archiving berkelanjutan) dan **RTO ≤ 4 jam** (prosedur restore + redeploy terdokumentasi di runbook).
- R2: aktifkan versioning (opsional) dan lifecycle untuk objek `PENDING_DELETE`/multipart; data pengguna hanya dihapus setelah job cleanup mengonfirmasi penghapusan objek.

**Observability & Alerting**
- Sentry (web & worker) untuk exception + performance; `correlationId` disertakan di tags.
- Log JSON pino dikirim ke Railway log drain / agregator; retensi sesuai paket.
- Metrik operasional yang dipantau: `publish_failed_rate` (15 menit), `queue_delay` (usia job tertunda), `active_publish_jobs`, `meta_token_invalid_count`, `ai_quota_used`, `http_5xx_rate`, `db_pool_wait`, `r2_cleanup_backlog`.
- Alert (Railway/Sentry/uptime monitor eksternal): healthcheck gagal, publish failure > 5% dalam 15 menit, antrean tertunda > 10 menit, worker restart berulang, usage media > 80% kapasitas.
- Health check: `web /api/health` mengecek `SELECT 1` + Redis PING dengan timeout 1 detik; `worker /health` mengecek DB, Redis, dan heartbeat worker terakhir < 60 detik. Jangan pernah mengembalikan detail error/secret di respons health publik.

**Graceful shutdown**
- Worker menangani `SIGTERM`: hentikan penerimaan job baru, tunggu job aktif selesai (maks. 30 detik), lalu tutup koneksi Redis/DB dan keluar. Job yang belum selesai akan diambil alih setelah lock/stall kedaluwarsa atau oleh rekonsiliasi.

### Development Setup

**Prasyarat:** Node.js 24 LTS (minimal 20.9), pnpm 10+, Docker Desktop (atau PostgreSQL 17 + Redis 7 lokal), akun Meta Developer (aplikasi mode development dengan akun admin sebagai tester), akun Cloudflare R2 (bucket dev), OpenAI API key, Resend API key/test domain.

```bash
# 1. Clone & install dependency
git clone <repo-url> autoposter
cd autoposter
pnpm install

# 2. Jalankan PostgreSQL 17 + Redis 7 lokal
docker compose up -d

# 3. Siapkan environment
cp .env.example .env
# isi DATABASE_URL, REDIS_URL, BETTER_AUTH_*, META_*, TOKEN_ENCRYPTION_KEY, R2_*, OPENAI_API_KEY, RESEND_API_KEY, dll.

# 4. Generate Prisma Client & jalankan migrasi
pnpm db:generate
pnpm db:migrate
pnpm db:seed          # opsional: data demo

# 5. Jalankan web + worker sekaligus (Turbo)
pnpm dev
```

- Web: `http://localhost:3000`; Worker health: `http://localhost:3001/health`.
- Script root yang disarankan: `dev`, `build`, `lint`, `typecheck`, `test`, `test:e2e`, `db:generate`, `db:migrate`, `db:migrate:deploy`, `db:seed`, `db:studio`.
- Untuk OAuth Meta di lokal, gunakan tunnel HTTPS (mis. Cloudflare Tunnel/ngrok) dan daftarkan URL callback-nya di Meta App; untuk test otomatis gunakan mock `packages/meta` (tanpa memanggil Meta sungguhan).
- R2 dev: bucket terpisah dengan CORS `PUT/GET` untuk origin `http://localhost:3000`; jangan pakai kredensial produksi.
- Test: `pnpm test` (Vitest unit/integration dengan Postgres/Redis dari Docker), `pnpm test:e2e` (Playwright). Alur kritis wajib diuji: registrasi/login/reset, batas kuota, approval (termasuk larangan menyetujui pengajuan sendiri), penjadwalan dan perubahan jadwal, idempotensi publikasi (job ganda tidak membuat dua post), klasifikasi error dan retry 1/5/15 menit, `UNCERTAIN` tidak di-retry otomatis, reconnect Meta menahan/melanjutkan jadwal, pengingat profil, serta isolasi data antar-workspace.

**Checklist rilis V1**
- [ ] Meta App Review disetujui untuk `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `publish_video`; App Secret & redirect URI produksi terpasang.
- [ ] Domain produksi HTTPS + HSTS + CSP aktif; cookie `Secure`; `BETTER_AUTH_URL` dan `APP_URL` sesuai.
- [ ] PITR Railway aktif dan pernah diuji restore; backup logis ke R2 berjalan.
- [ ] Worker berjalan dengan healthcheck, alert, dan graceful shutdown teruji.
- [ ] CI hijau (lint, typecheck, unit/integration, E2E) dan migrasi pre-deploy berhasil di staging.
- [ ] Uji end-to-end nyata di Meta development mode: hubungkan Halaman, jadwalkan posting teks/foto/video, retry, reconnect, dan batalkan.
- [ ] Kebijakan privasi, syarat layanan, dan alur hapus akun tersedia.

---

*Dokumen ini adalah Tech Spec V1 AutoPoster FB berdasarkan PRD `.agents/1-PRD.md`. Langkah berikutnya: Task Generator.*

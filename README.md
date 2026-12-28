# AutoPoster FB

Web app autoposter Facebook Page untuk UMKM: buat konten dengan bantuan AI, jadwalkan ke beberapa Halaman Facebook, dan pantau publikasinya. Profil pribadi hanya didukung sebagai draft + pengingat manual.

## Struktur Monorepo

```
apps/
  web/      Next.js 16 (App Router) — UI, Server Actions, Route Handlers
  worker/   Worker BullMQ — publikasi, reminder, email, maintenance
packages/
  config/   Validasi environment (Zod)
  core/     Error, crypto, rate limiter, konstanta & schema bersama
  db/       Prisma 7 + PostgreSQL
  queue/    BullMQ queue, job payload & job scheduler
```

## Prasyarat

- Node.js 24 LTS (v24.x; lihat `.nvmrc` — disarankan pakai `fnm`/`nvm`, jalankan `fnm use` atau `nvm use`)
- pnpm 10 (`corepack enable` atau `npm i -g pnpm@10`)
- Docker Desktop (PostgreSQL 17 + Redis 7)

## Development Setup

1. Salin `.env.example` menjadi `.env`, lalu isi nilainya. Untuk enkripsi token dan secret, buat nilai acak:
   ```bash
   openssl rand -base64 32   # TOKEN_ENCRYPTION_KEY (wajib tepat 32 byte base64)
   openssl rand -base64 32   # BETTER_AUTH_SECRET
   ```
2. Jalankan PostgreSQL 17 dan Redis 7:
   ```bash
   docker compose up -d
   docker compose ps        # tunggu kedua service berstatus healthy
   ```
3. Install dependency:
   ```bash
   pnpm install
   ```
4. Jalankan migrasi database dan seed data demo:
   ```bash
   pnpm db:migrate
   pnpm db:seed
   ```
5. Jalankan web dan worker:
   ```bash
   pnpm dev
   ```
   Web: http://localhost:3000 — Worker health: http://localhost:3001/health

Reset database lokal: `docker compose down -v` lalu ulangi langkah 2–4.
`docker compose down` (tanpa `-v`) mempertahankan volume.

## Script Root

| Script | Fungsi |
|---|---|
| `pnpm dev` | Jalankan semua app (Turbo) |
| `pnpm build` | Build web dan worker |
| `pnpm lint` | ESLint seluruh workspace |
| `pnpm typecheck` | `tsc --noEmit` seluruh workspace |
| `pnpm test` | Unit/integration test Vitest |
| `pnpm test:e2e` | Playwright e2e |
| `pnpm db:generate` | Generate Prisma Client |
| `pnpm db:migrate` | Migrasi dev |
| `pnpm db:migrate:deploy` | Migrasi produksi |
| `pnpm db:seed` | Seed data demo (khusus non-production) |
| `pnpm db:studio` | Prisma Studio |

## CI & Branch Protection

Workflow `.github/workflows/ci.yml` berjalan pada push ke `main`/`develop` dan setiap pull request: `pnpm install --frozen-lockfile` → `pnpm lint` → `pnpm typecheck` → `pnpm test` → `pnpm build`. Kegagalan salah satu langkah menghentikan workflow.

Aktifkan branch protection di GitHub untuk `main` dan `develop`: wajib PR, wajib status check CI (`Lint, Typecheck, Test, Build`) hijau sebelum merge, dan larang force-push.

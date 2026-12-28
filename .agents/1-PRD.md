# Product Requirements Document (PRD) — AutoPoster FB

| Item | Keterangan |
|---|---|
| Nama Produk | AutoPoster FB |
| Jenis Produk | Aplikasi web (SaaS) untuk membuat, menjadwalkan, dan mempublikasikan konten Facebook |
| Versi | 1.0 (Draft V1) |
| Tanggal | 28 Desember 2026 |
| Platform V1 | Web responsif (mobile, tablet, desktop) |
| Bahasa | Indonesia |

---

## Bagian 1 — Visi & Tujuan Produk

**Nama kerja:** AutoPoster FB  
**Jenis produk:** Aplikasi web untuk membuat, menjadwalkan, dan mempublikasikan konten Facebook secara otomatis.

### Visi Produk
AutoPoster FB adalah asisten konten dan publikasi untuk pemilik UMKM dan admin media sosial yang ingin tampil konsisten di Facebook tanpa harus membuka aplikasi setiap hari. Pengguna cukup menyiapkan konten sekali—dibantu AI untuk menulis caption—lalu menjadwalkannya ke beberapa Halaman Facebook dari satu dashboard. Sistem mempublikasikan konten otomatis sesuai jadwal, memberi laporan status, dan membantu pengguna mengelola konten untuk beberapa halaman sekaligus.

### Tujuan Utama

| Tujuan | Indikator Keberhasilan | Target V1 |
|---|---|---|
| Menghemat waktu posting manual | Rata-rata waktu publikasi per minggu per pengguna | Turun dari ±5 jam menjadi <60 menit |
| Meningkatkan konsistensi konten | Persentase konten yang dijadwalkan lewat aplikasi | ≥80% dari total konten mingguan pengguna aktif |
| Mempercepat pembuatan caption | Waktu rata-rata membuat 1 caption | Turun ≥50% dengan bantuan AI |
| Mendukung pengelolaan multi-halaman | Jumlah Halaman Facebook yang bisa dikelola dari 1 akun | Minimal 5 Halaman dan 3 akun Facebook |
| Menjaga keandalan publikasi | Tingkat keberhasilan posting terjadwal | ≥98% terkirim sesuai jadwal |

### Value Proposition
- **AI bantu caption:** pengguna hanya memasukkan topik, produk, atau foto; AI menghasilkan beberapa pilihan caption yang bisa langsung diedit.
- **Jadwal otomatis, bukan pengingat manual:** konten yang sudah disetujui akan dipublikasikan otomatis ke Halaman Facebook sesuai jadwal.
- **Satu dashboard untuk banyak halaman dan akun:** cocok untuk UMKM yang punya beberapa brand atau admin yang mengelola beberapa Halaman klien.
- **Status publikasi yang transparan:** pengguna melihat konten yang akan datang, sudah terbit, gagal, dan alasannya—lengkap dengan tombol coba lagi.

### Batasan Penting V1 (Asumsi)
- **Auto-posting resmi hanya untuk Facebook Page** melalui Meta Graph API dengan izin yang sesuai.
- **Facebook Profile pribadi tidak memiliki API resmi untuk publikasi otomatis.** Di V1, profil hanya didukung sebagai *draft siap copy-paste + pengingat jadwal*. Auto-post ke profil pribadi tidak disertakan karena berisiko melanggar ketentuan Meta.
- Pengguna harus memiliki akses Admin pada Halaman Facebook yang dihubungkan.

---

## Bagian 2 — User Persona

### Persona 1: Rina — Pemilik UMKM

- **Usia/Pekerjaan:** 34 tahun, pemilik UMKM kuliner rumahan "Dapur Rina" yang menjual lewat Facebook dan marketplace.
- **Level Teknis:** Pemula–menengah; nyaman memakai aplikasi web dan media sosial, tetapi tidak paham API atau tools teknis.
- **Tujuan:**
  - Posting rutin 5–7 kali per minggu agar toko tetap terlihat aktif.
  - Menghemat waktu agar bisa fokus produksi dan melayani pesanan.
  - Menulis caption yang menarik tanpa harus berpikir lama.
- **Pain Points:**
  - Harus membuka Facebook setiap hari dan posting satu per satu secara manual.
  - Bingung menentukan topik dan menulis caption yang konsisten.
  - Sering lupa atau telat posting di jam-jam ramai.
  - Mengelola dua Halaman (toko utama dan cabang) dari satu ponsel.
- **Motivasi:** Ingin punya "admin digital" yang membantu menyiapkan caption dan memposting otomatis ke Halaman Facebook, tanpa perlu memperkerjakan admin khusus.
- **Kebutuhan Utama di V1:** Dashboard sederhana, AI caption, kalender konten, jadwal otomatis ke Halaman Facebook, dan notifikasi jika posting gagal.

### Persona 2: Dimas — Social Media Admin / Freelancer

- **Usia/Pekerjaan:** 26 tahun, freelancer social media admin yang mengelola 5 Halaman Facebook milik klien UMKM dari 3 akun Facebook berbeda.
- **Level Teknis:** Menengah; terbiasa dengan Meta Business Suite, Google Sheets, dan tools desain sederhana.
- **Tujuan:**
  - Memastikan seluruh konten klien terbit tepat waktu sesuai jadwal.
  - Mengelola banyak Halaman dan beberapa akun Facebook dari satu dashboard.
  - Mengurangi pekerjaan repetitif agar bisa menangani lebih banyak klien.
- **Pain Points:**
  - Harus keluar-masuk akun Facebook untuk mengganti Halaman klien.
  - Jadwal dan status konten tercatat di spreadsheet, rawan terlewat.
  - Beberapa konten perlu revisi atau persetujuan klien sebelum terbit.
  - Jika posting gagal, sulit tahu penyebabnya dan harus upload ulang manual.
- **Motivasi:** Ingin proses kerja yang rapi dan terpusat—dari perencanaan, persetujuan, penjadwalan, hingga laporan status publikasi—sehingga pekerjaan lebih cepat dan profesional di mata klien.
- **Kebutuhan Utama di V1:** Multi-halaman dan multi-akun, kalender konten, antrean persetujuan sederhana, riwayat status publikasi, serta retry otomatis saat posting gagal.

**Hubungan dengan V1:** Rina adalah pengguna utama untuk adopsi awal, sedangkan Dimas adalah pengguna power yang memanfaatkan fitur multi-halaman/multi-akun dan laporan. Karena itu, V1 harus tetap sederhana untuk Rina, tetapi cukup kuat untuk kebutuhan Dimas.

---

## Bagian 3 — User Stories

### Modul 1: Autentikasi & Akun
1. Sebagai pengguna baru, saya ingin mendaftar dengan email dan password, agar bisa mulai menggunakan AutoPoster FB.
2. Sebagai pengguna terdaftar, saya ingin login ke aplikasi, agar bisa mengakses konten dan Halaman Facebook milik saya.
3. Sebagai pengguna, saya ingin mengatur ulang password melalui email, agar tetap bisa masuk jika lupa password.

### Modul 2: Koneksi Facebook & Multi-Halaman
4. Sebagai pemilik UMKM, saya ingin menghubungkan akun Facebook dan memilih Halaman yang dikelola, agar konten saya bisa dipublikasikan otomatis ke Halaman tersebut.
5. Sebagai admin, saya ingin melihat daftar Halaman beserta status koneksi dan izinnya, agar tahu jika koneksi terputus dan perlu menghubungkan ulang.
6. Sebagai freelancer, saya ingin menghubungkan hingga 3 akun Facebook dan mengelola minimal 5 Halaman dari satu dashboard, agar tidak perlu keluar-masuk akun saat berpindah klien.

### Modul 3: Pembuatan Konten & AI Caption
7. Sebagai pengguna, saya ingin membuat draft konten dengan mengunggah foto/video serta mengisi topik singkat, agar bahan konten siap diolah.
8. Sebagai pengguna, saya ingin meminta AI menghasilkan beberapa variasi caption berdasarkan topik dan gambar, agar tidak bingung menulis caption.
9. Sebagai pengguna, saya ingin mengedit caption, melihat pratinjau tampilan postingan, dan menyimpannya sebagai draft, agar konten sesuai dengan gaya brand saya.

### Modul 4: Penjadwalan & Publikasi Otomatis
10. Sebagai pengguna, saya ingin menjadwalkan satu konten ke satu atau beberapa Halaman sekaligus, agar posting tetap konsisten tanpa harus upload berulang.
11. Sebagai pengguna, saya ingin melihat kalender konten mingguan dan bulanan, agar jadwal posting terlihat rapi dan tidak bentrok.
12. Sebagai pengguna, saya ingin mengubah atau membatalkan jadwal selama konten belum terbit, agar tetap fleksibel saat ada perubahan rencana.
13. Sebagai pengguna, saya ingin memantau status setiap konten (terjadwal, terbit, gagal) dan mencoba lagi konten yang gagal, agar saya tahu hasil publikasi dan bisa segera pulih.

### Modul 5: Persetujuan & Konten Profil Pribadi
14. Sebagai admin/freelancer, saya ingin mengajukan konten untuk disetujui pemilik Halaman, dan sebagai pemilik saya ingin menyetujui atau menolaknya, agar tidak ada konten yang salah terbit.
15. Sebagai pengguna yang ingin posting ke profil Facebook pribadi, saya ingin menyiapkan caption dan menerima pengingat sesuai jadwal, agar saya bisa memposting manual tepat waktu (karena profil pribadi tidak mendukung auto-post resmi).

> **Catatan cakupan:** User story nomor 15 sengaja dibatasi pada draft + pengingat, bukan publikasi otomatis.

---

## Bagian 4 — Functional Requirements

**Siklus status konten:** `Draft` → `Menunggu Persetujuan` → `Disetujui` → `Terjadwal` → `Diproses` → `Terbit` / `Gagal`. Konten juga bisa `Ditolak` (kembali ke Draft) atau `Dibatalkan`. Semua waktu default menggunakan zona waktu **Asia/Jakarta (WIB)** dan dapat diubah per pengguna.

### Modul 1: Autentikasi & Akun

**FR-01: Registrasi Pengguna**
- **Input:** Nama, email, password, konfirmasi password.
- **Proses:** Validasi format dan keunikan email, hash password, buat workspace pribadi dengan peran Owner, kirim email verifikasi.
- **Output:** Akun dan workspace dibuat; email verifikasi terkirim.
- **Aturan Bisnis:** Email unik (1 email = 1 akun); password minimal 8 karakter dan mengandung huruf serta angka; verifikasi email diperlukan sebelum menghubungkan Facebook.

**FR-02: Login, Sesi & Logout**
- **Input:** Email dan password.
- **Proses:** Verifikasi kredensial, buat sesi aman, catat aktivitas login, sediakan tombol logout.
- **Output:** Akses ke dashboard atau pesan error yang jelas.
- **Aturan Bisnis:** 5 kali gagal dalam 15 menit → akun dikunci sementara 15 menit; sesi memakai cookie `HttpOnly` + `Secure`; logout mencabut sesi aktif.

**FR-03: Lupa & Reset Password**
- **Input:** Email (lupa password), token reset, password baru.
- **Proses:** Kirim tautan reset sekali pakai ke email terdaftar, validasi token, simpan password baru, cabut sesi lain.
- **Output:** Password berhasil diubah dan email konfirmasi terkirim.
- **Aturan Bisnis:** Token berlaku 30 menit dan hanya sekali pakai; respons halaman lupa password selalu sama agar tidak membocorkan email terdaftar.

### Modul 2: Koneksi Facebook & Multi-Halaman

**FR-04: Hubungkan Akun Facebook**
- **Input:** Aksi "Hubungkan Facebook" dan persetujuan izin di halaman Meta.
- **Proses:** Autentikasi OAuth via Meta, meminta izin `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`; menukar kode dengan long-lived token; enkripsi dan simpan token.
- **Output:** Akun Facebook tersambung ke workspace.
- **Aturan Bisnis:** Maksimal 3 akun Facebook per workspace; token tidak pernah ditampilkan di UI/log; jika pengguna menolak izin, tidak ada data yang disimpan.

**FR-05: Pilih & Kelola Halaman Facebook**
- **Input:** Pilihan Halaman dari akun Facebook yang terhubung.
- **Proses:** Ambil daftar Halaman dan peran pengguna via Graph API, simpan `page_id`, nama, foto profil, dan status izin; sediakan sinkronisasi ulang.
- **Output:** Halaman aktif muncul di dashboard dan pilihan tujuan posting.
- **Aturan Bisnis:** Halaman yang sama tidak bisa terhubung ke dua workspace; maksimal 5 Halaman aktif per workspace; hanya Halaman dengan izin publikasi yang bisa dipilih; Halaman nonaktif tidak dapat menerima jadwal baru.

**FR-06: Monitoring Koneksi & Hubungkan Ulang**
- **Input:** Token kedaluwarsa, izin dicabut, atau hasil pengecekan berkala.
- **Proses:** Cek validitas token/izin secara berkala (setiap 6 jam) dan saat publikasi gagal; tandai status Halaman.
- **Output:** Status `Terhubung` / `Perlu Tindakan`, notifikasi, dan tombol "Hubungkan Ulang".
- **Aturan Bisnis:** Jadwal yang belum terbit ditahan (tidak dihapus) saat koneksi bermasalah dan dilanjutkan otomatis setelah pulih; jika melewati batas toleransi 60 menit, jadwal ditandai `Gagal` dan bisa di-retry manual.

### Modul 3: Konten & AI Caption

**FR-07: Buat Draft Konten**
- **Input:** Judul internal, brief/topik, caption (opsional), media foto/video (opsional), Halaman tujuan (opsional).
- **Proses:** Validasi format dan ukuran media, unggah media ke storage, simpan sebagai draft dengan ID konten.
- **Output:** Draft tersimpan dan muncul di daftar konten.
- **Aturan Bisnis:** Minimal harus ada caption atau media; format mengikuti ketentuan Meta saat ini; draft tersimpan otomatis (auto-save) setiap 10 detik saat ada perubahan.

**FR-08: Generate Caption dengan AI**
- **Input:** Topik/brief, Halaman tujuan, gaya bahasa (santai/formal/promosi), media (opsional), aksi "Buat Caption".
- **Proses:** Kirim prompt terstruktur ke penyedia LLM, hasilkan 3 variasi caption beserta hashtag opsional.
- **Output:** Tiga pilihan caption yang dapat dipilih, di-generate ulang, atau diedit.
- **Aturan Bisnis:** Bahasa default Indonesia; AI tidak boleh menambah klaim faktual di luar brief; kuota V1: 30 generate per hari per workspace; kegagalan AI tidak menghapus draft; hasil AI tidak pernah dipublikasikan otomatis tanpa disimpan dan dijadwalkan pengguna.

**FR-09: Edit, Pratinjau & Simpan Konten**
- **Input:** Perubahan caption, media, Halaman tujuan, atau gaya konten.
- **Proses:** Validasi input, simpan versi baru, tampilkan pratinjau yang mendekati tampilan postingan Facebook.
- **Output:** Konten tersimpan dengan status `Draft` atau siap diajukan.
- **Aturan Bisnis:** Mengubah konten yang sudah disetujui membatalkan persetujuan dan mengembalikan status ke `Draft`/`Menunggu Persetujuan`; simpan 5 versi terakhir untuk riwayat.

**FR-10: Konten Profil Pribadi (Manual Assist)**
- **Input:** Caption, media, tanggal & jam pengingat, kanal pengingat (in-app/email).
- **Proses:** Simpan sebagai `Konten Profil`, jadwalkan pengingat, sediakan tombol "Salin Caption" dan "Unduh Media".
- **Output:** Pengingat terkirim sesuai jadwal; pengguna dapat menandai "Sudah Diposting".
- **Aturan Bisnis:** Sistem **tidak** melakukan publikasi otomatis ke profil pribadi (tidak ada API resmi Meta); pengingat dikirim saat jatuh tempo dan 1 pengingat ulang 15 menit kemudian jika belum ditandai; konten profil tidak dihitung dalam statistik publikasi otomatis.

### Modul 4: Penjadwalan & Publikasi Otomatis

**FR-11: Jadwalkan Konten ke Halaman**
- **Input:** Konten, satu atau lebih Halaman tujuan, tanggal & jam, zona waktu.
- **Proses:** Validasi status konten dan izin Halaman, buat jadwal terpisah per Halaman, simpan status `Terjadwal`.
- **Output:** Jadwal tersimpan dan tampil di kalender.
- **Aturan Bisnis:** Waktu jadwal minimal 10 menit dari sekarang; konten dengan mode "Wajib Persetujuan" hanya bisa dijadwalkan jika berstatus `Disetujui`; kegagalan pada satu Halaman tidak membatalkan jadwal Halaman lain; satu konten boleh dijadwalkan ke maksimal 5 Halaman sekaligus.

**FR-12: Kalender Konten**
- **Input:** Filter rentang tanggal, Halaman, dan status.
- **Proses:** Ambil data jadwal dan konten profil, kelompokkan berdasarkan tanggal.
- **Output:** Tampilan bulanan, mingguan, dan daftar dengan warna status (terjadwal, terbit, gagal, menunggu persetujuan).
- **Aturan Bisnis:** Waktu ditampilkan sesuai zona waktu pengguna; klik item membuka panel detail; perubahan jadwal di V1 melalui form (belum drag-and-drop).

**FR-13: Ubah & Batalkan Jadwal**
- **Input:** Jadwal yang sudah ada, waktu baru, atau aksi "Batalkan Jadwal".
- **Proses:** Validasi bahwa jadwal belum masuk tahap `Diproses`, perbarui jadwal atau batalkan job di antrean.
- **Output:** Jadwal baru tersimpan atau status berubah menjadi `Dibatalkan`.
- **Aturan Bisnis:** Hanya bisa diubah/dibatalkan saat status `Terjadwal` atau `Gagal`; waktu baru minimal 10 menit dari waktu perubahan; semua perubahan tercatat di log aktivitas.

**FR-14: Publikasi Otomatis ke Halaman Facebook**
- **Input:** Job `Terjadwal` yang sudah jatuh tempo.
- **Proses:** Worker mengambil job dengan mekanisme lock, memvalidasi token dan konten, mempublikasikan via Meta Graph API (teks/link, foto, atau video), menyimpan `post_id` dan waktu terbit.
- **Output:** Status `Terbit` beserta tautan postingan Facebook.
- **Aturan Bisnis:** Idempotensi per `(jadwal_id, page_id)` agar tidak terjadi posting ganda; retry otomatis maksimal 3 kali dengan jeda 1, 5, dan 15 menit hanya untuk error sementara (timeout, 5xx, rate limit); error permanen (token tidak valid, konten ditolak Meta) langsung `Gagal`; job yang terlewat karena downtime diproses saat worker aktif kembali dengan toleransi maksimal 60 menit.

**FR-15: Log Publikasi & Retry Manual**
- **Input:** Hasil publikasi (sukses/gagal) dan aksi "Coba Lagi" dari pengguna.
- **Proses:** Catat log publikasi (waktu, status, kode error, pesan ringkas, `post_id`, jumlah percobaan), tampilkan riwayat per konten dan per Halaman, izinkan retry manual.
- **Output:** Riwayat publikasi yang bisa diaudit dan jadwal yang berhasil diproses ulang.
- **Aturan Bisnis:** Retry manual hanya untuk status `Gagal` dan tidak sedang `Diproses`; pesan error teknis disimpan terpisah dari pesan ramah pengguna; log disimpan minimal 90 hari.

### Modul 5: Kolaborasi, Persetujuan & Notifikasi

**FR-16: Alur Persetujuan Konten**
- **Input:** Konten `Draft`, aksi "Ajukan Persetujuan", keputusan Approver (setuju/tolak) beserta catatan.
- **Proses:** Ubah status menjadi `Menunggu Persetujuan`, notifikasi ke Approver, simpan keputusan dan catatan.
- **Output:** Status `Disetujui` (siap dijadwalkan) atau `Ditolak` (kembali ke Draft dengan catatan).
- **Aturan Bisnis:** Fitur aktif hanya jika pengaturan workspace "Wajib Persetujuan" dinyalakan (default nonaktif untuk pengguna tunggal); Approver adalah Owner/Admin/Approver yang berbeda dari pengaju; revisi konten setelah disetujui mengembalikan status ke `Menunggu Persetujuan`.

**FR-17: Manajemen Anggota & Peran**
- **Input:** Email undangan dan pilihan peran.
- **Proses:** Kirim undangan bergabung ke workspace, tetapkan peran, batasi akses fitur sesuai peran.
- **Output:** Anggota workspace aktif dengan hak akses masing-masing.
- **Aturan Bisnis:** Peran V1: Owner, Admin, Editor, Approver; maksimal 5 anggota per workspace; Editor membuat/mengedit konten dan jadwal; Approver menyetujui/menolak; Owner/Admin mengelola akun Facebook, Halaman, dan anggota; 1 workspace selalu memiliki 1 Owner.

**FR-18: Notifikasi & Pengingat**
- **Input:** Event: publikasi gagal/berhasil, perlu reconnect, undangan anggota, pengajuan/keputusan persetujuan, pengingat konten profil.
- **Proses:** Buat notifikasi in-app dan kirim email untuk event kritis sesuai preferensi pengguna.
- **Output:** Notifikasi diterima di pusat notifikasi dan/atau email.
- **Aturan Bisnis:** Email dikirim untuk event kritis (gagal, reconnect, undangan, approval, pengingat profil); publikasi sukses hanya muncul in-app kecuali pengguna mengaktifkan ringkasan harian; preferensi notifikasi dapat diatur per pengguna.

**Ringkasan:** 18 Functional Requirements dalam 5 modul, mencakup autentikasi, koneksi Facebook multi-akun/multi-halaman, AI caption, penjadwalan, publikasi otomatis, konten profil manual, persetujuan, dan notifikasi.

---

## Bagian 5 — Non-Functional Requirements

### Performa
- **Waktu muat halaman:** LCP halaman utama (login, dashboard, kalender) ≤ 2,5 detik pada koneksi 4G.
- **Respons API:** p95 ≤ 500 ms untuk operasi baca dan ≤ 1 detik untuk operasi tulis (di luar unggah media dan generate AI).
- **Generate caption AI:** hasil pertama tampil ≤ 10 detik (p95); batas waktu permintaan 30 detik dengan indikator progres dan pesan error yang jelas.
- **Unggah media:** file 50 MB selesai ≤ 60 detik pada koneksi 10 Mbps, dengan indikator progres.
- **Ketepatan publikasi:** ≥ 99% job terjadwal mulai diproses ≤ 2 menit dari waktu jadwal (kondisi normal).
- **Kalender konten:** tampil ≤ 1,5 detik untuk hingga 500 item jadwal.

### Keamanan
- Password di-hash menggunakan Argon2id atau bcrypt (cost factor ≥ 12); password asli tidak pernah disimpan atau dicatat di log.
- Semua komunikasi memakai HTTPS/TLS 1.2+ dan HSTS.
- Sesi login memakai cookie `HttpOnly`, `Secure`, `SameSite`; sesi berakhir otomatis setelah 7 hari tidak aktif atau maksimal 30 hari sejak login.
- Rate limiting pada login, reset password, generate AI, dan endpoint publik.
- Token akses Facebook dienkripsi saat disimpan (AES-256-GCM) dengan kunci di secret manager; token tidak pernah dikirim ke frontend atau ditulis ke log.
- Isolasi data per workspace (setiap query wajib terikat `workspace_id`) dan pembatasan akses berbasis peran (RBAC).
- Validasi tipe dan ukuran file unggahan; media diakses melalui URL bertanda tangan yang kedaluwarsa.
- Audit log untuk aksi sensitif: menghubungkan/mencabut akun Facebook, mengubah peran, menghapus konten, dan publikasi.
- Mengikuti praktik OWASP Top 10 (validasi input, proteksi CSRF/XSS, tidak ada secret di kode).
- Hanya meminta izin Meta yang dibutuhkan (least privilege); menyediakan fitur cabut koneksi Facebook.
- Kepatuhan terhadap UU PDP: kebijakan privasi, persetujuan pengguna, hak akses/hapus data, dan penunjukan pengelola data.

### Skalabilitas & Ketersediaan
- **Target V1:** 1.000 pengguna aktif, 100 pengguna bersamaan (concurrent), dan 10.000 jadwal publikasi per hari.
- Arsitektur siap diskalakan horizontal hingga 10.000 pengguna aktif tanpa perubahan arsitektur besar (aplikasi stateless, worker publikasi terpisah, antrean job).
- Uptime bulanan ≥ 99,5% (di luar pemeliharaan terjadwal yang diumumkan sebelumnya).
- Job scheduler tahan terhadap downtime: tidak ada posting ganda (idempoten), dan job terlewat diproses saat layanan pulih sesuai batas toleransi 60 menit.
- Backup database harian + point-in-time recovery; target **RPO ≤ 1 jam** dan **RTO ≤ 4 jam**.
- Kapasitas penyimpanan media dipantau; peringatan otomatis saat pemakaian mencapai 80%.

### Usability & Aksesibilitas
- Responsif untuk mobile, tablet, dan desktop; tampilan mobile menjadi prioritas utama untuk pemilik UMKM.
- Bahasa Indonesia sebagai bahasa default; format tanggal, angka, dan mata uang mengikuti locale Indonesia.
- Pengguna baru dapat menghubungkan Halaman dan menjadwalkan konten pertama dalam ≤ 10 menit tanpa bantuan (disediakan checklist onboarding).
- Inti alur (login, buat konten, jadwalkan, lihat status) memenuhi pedoman aksesibilitas WCAG 2.1 level AA: kontras warna, navigasi keyboard, label form, dan fokus yang terlihat.
- Semua pesan error menggunakan bahasa Indonesia yang ramah dan menyertakan langkah perbaikan.
- Aksi destruktif (hapus konten, batalkan jadwal, cabut koneksi) selalu meminta konfirmasi.

### Kompatibilitas
- Didukung di dua versi terbaru Chrome, Edge, Safari, dan Firefox, serta Chrome Android.
- Format dan ukuran media mengikuti batasan Meta Graph API yang berlaku saat publikasi.
- Email notifikasi dapat diterima di Gmail, Outlook, dan Apple Mail.

### Reliabilitas & Observabilitas
- Tingkat keberhasilan publikasi terjadwal ≥ 98% (di luar kegagalan akibat konten yang melanggar kebijakan Meta).
- Monitoring untuk error rate, latency, panjang antrean job, tingkat kegagalan publikasi, dan token Facebook yang tidak valid.
- Setiap error memiliki `correlation_id` untuk penelusuran; log tidak memuat data pribadi sensitif atau token.
- Alert otomatis ke tim operasional jika tingkat kegagalan publikasi > 5% dalam 15 menit atau antrean job tertunda > 10 menit.

### Maintainability & Kualitas
- Cakupan automated test minimal 70% untuk logika bisnis; alur kritis (auth, penjadwalan, idempotensi publikasi, approval) wajib memiliki integration/E2E test.
- CI/CD menjalankan lint, type check, dan test sebelum deploy; tersedia environment staging terpisah dari produksi.
- Perubahan skema database melalui migrasi berversi; konfigurasi rahasia dikelola melalui environment/secret manager, bukan di kode.
- Dokumentasi API internal dan runbook operasional (penanganan job gagal, reconnect Meta, restore backup).

### Privasi & Retensi Data
- Data hanya dikumpulkan seperlunya untuk fungsi layanan (data minimization).
- Pengguna dapat menghapus akun dan seluruh kontennya; media terkait dihapus maksimal 30 hari setelah penghapusan akun.
- Log publikasi dan audit disimpan minimal 90 hari dan maksimal 1 tahun.
- Data tidak dijual atau dibagikan ke pihak ketiga selain penyedia layanan yang diperlukan (mis. penyedia LLM, email, hosting) sesuai kebijakan privasi.

---

## Bagian 6 — Out of Scope, Dependensi & Asumsi

### Out of Scope (Tidak Dikerjakan di V1)
- **Auto-post ke Facebook Profile pribadi** — tidak ada API resmi Meta untuk publikasi otomatis; V1 hanya draft + pengingat manual. Otomasi browser tidak akan dipakai karena berisiko melanggar ketentuan Meta.
- **Platform lain:** Instagram, Threads, WhatsApp Business, Telegram, X, dan TikTok — ditunda ke V2.
- **Iklan Meta Ads:** membuat, mengelola, atau mengoptimalkan kampanye iklan — V2.
- **Analitik performa lanjutan:** reach, engagement, klik, ROI, dan laporan pertumbuhan — V2. V1 hanya status publikasi.
- **Drag-and-drop jadwal di kalender** — V2 (V1 lewat form).
- **Aplikasi mobile native** (Android/iOS) — V2; V1 berupa web responsif.
- **Antarmuka multi-bahasa dan caption AI multi-bahasa** — V2; V1 berbahasa Indonesia.
- **Approval berlapis/multi-level, komentar inline, dan riwayat versi tak terbatas** — V2.
- **Integrasi kalender eksternal** (Google Calendar, Outlook Calendar) — V2.
- **Otomasi komentar, DM, chatbot, dan auto-reply** — V2.
- **Template desain grafis, editor gambar/video bawaan, dan impor media dari URL** — V2.
- **Pembayaran/langganan berbayar (billing)** — V1 menggunakan satu paket dengan kuota tetap; monetisasi ditunda.
- **Impor/ekspor massal via CSV** — V2.
- **Login SSO** (Google, Microsoft, Apple) — V2.
- **Kolaborasi real-time dan chat internal** — V2.
- **Dukungan browser lama** (Internet Explorer, versi lama Safari/Chrome) — tidak didukung.

### Dependensi
- **Meta Graph API & Facebook Login** — untuk OAuth akun Facebook, pengambilan daftar Halaman, dan publikasi konten. Membutuhkan Meta App dengan izin `pages_show_list`, `pages_read_engagement`, dan `pages_manage_posts`, serta lolos App Review/verifikasi bisnis untuk penggunaan publik.
- **Facebook Pages** — Halaman harus aktif, pengguna berperan Admin, dan konten mematuhi kebijakan Meta.
- **Penyedia LLM API** (mis. OpenAI, Anthropic, atau Google Gemini) — untuk generate caption; membutuhkan API key, kuota, dan pemantauan biaya.
- **Layanan email transaksional** (mis. Resend, SendGrid, atau Postmark) — untuk verifikasi akun, reset password, undangan, notifikasi, dan pengingat.
- **Object storage** (mis. S3-compatible, Cloudflare R2, atau Supabase Storage) — untuk menyimpan media yang diunggah pengguna.
- **Database PostgreSQL** — untuk data akun, workspace, konten, jadwal, dan log publikasi.
- **Antrean job & scheduler** (mis. Redis + BullMQ atau setara) — untuk penjadwalan, retry, dan pemrosesan publikasi.
- **Hosting aplikasi & domain** — environment produksi dan staging dengan HTTPS.
- **Monitoring & error tracking** (mis. Sentry) — untuk pemantauan error dan performa.
- **Penyimpanan secret** (environment variables/secret manager) — untuk kredensial Meta, LLM, email, dan database.

### Asumsi
- Pengguna memiliki email aktif, koneksi internet yang stabil, dan perangkat modern.
- Pengguna adalah Admin Halaman Facebook dan bersedia memberikan izin yang diminta Meta.
- Meta App sudah lolos App Review sebelum aplikasi diluncurkan ke publik; proses review menjadi risiko jadwal rilis.
- Akun Facebook pengguna tidak sedang dibatasi/terkena checkpoint dan Halaman mematuhi kebijakan Meta.
- Caption AI diperlakukan sebagai draft yang wajib ditinjau pengguna; kualitas dan ketersediaan model bergantung pada penyedia LLM.
- Jam server disinkronkan (NTP); zona waktu default pengguna adalah Asia/Jakarta (WIB).
- Kuota V1: maksimal 3 akun Facebook, 5 Halaman aktif, 30 generate AI per hari, dan 5 anggota per workspace.
- Aplikasi berbasis online; tidak ada mode offline.
- Pengguna memiliki hak atas seluruh konten dan media yang diunggah.

### Risiko Utama & Mitigasi
| Risiko | Dampak | Mitigasi |
|---|---|---|
| App Review Meta terlambat atau ditolak | Peluncuran tertunda | Siapkan verifikasi bisnis, kebijakan privasi, dan data uji lebih awal; buffer jadwal rilis; uji di mode development |
| Perubahan API/kebijakan Meta | Fitur publikasi rusak | Bungkus integrasi Meta dalam satu lapisan layanan, pantau changelog, dan uji berkala |
| Ekspektasi auto-post ke profil pribadi | Ketidakpuasan pengguna | Komunikasikan batasan sejak onboarding dan di halaman fitur |
| Caption AI tidak akurat | Konten kurang tepat | Sediakan 3 variasi, wajib ditinjau manusia, larang klaim di luar brief |
| Token Meta kedaluwarsa/izin dicabut | Publikasi gagal | Monitoring FR-06, notifikasi reconnect, penahanan jadwal sementara |
| Kebocoran token atau data pengguna | Risiko keamanan dan hukum | Enkripsi token, RBAC, audit log, kepatuhan UU PDP |

---

*Dokumen ini adalah PRD V1 AutoPoster FB. Langkah berikutnya: menyusun Tech Spec berdasarkan PRD ini.*

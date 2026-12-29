export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDocument {
  title: string;
  description: string;
  version: string;
  effectiveDate: string;
  effectiveDateLabel: string;
  sections: LegalSection[];
}

// Identitas operator & kontak final dilengkapi sebelum rilis (T-69).
export const LEGAL_ENTITY = {
  productName: "AutoPoster FB",
  operatorName: "AutoPoster FB",
  contactEmail: "support@autoposterfb.id",
  country: "Indonesia",
  governingLaw: "Hukum Republik Indonesia",
} as const;

export const TERMS_VERSION = "1.0";
export const PRIVACY_VERSION = "1.0";
export const LEGAL_EFFECTIVE_DATE = "2026-12-29";
export const LEGAL_EFFECTIVE_DATE_LABEL = "29 Desember 2026";

export const PRIVACY_POLICY: LegalDocument = {
  title: "Kebijakan Privasi",
  description:
    "Kebijakan Privasi AutoPoster FB: data yang dikumpulkan, tujuan pemrosesan, pihak ketiga, retensi, hak pengguna, dan keamanan data.",
  version: PRIVACY_VERSION,
  effectiveDate: LEGAL_EFFECTIVE_DATE,
  effectiveDateLabel: LEGAL_EFFECTIVE_DATE_LABEL,
  sections: [
    {
      heading: "1. Ruang Lingkup",
      paragraphs: [
        `${LEGAL_ENTITY.productName} ("kami") menyediakan layanan untuk menyusun, menjadwalkan, dan mempublikasikan konten ke Halaman Facebook. Kebijakan Privasi ini menjelaskan bagaimana kami mengumpulkan, menggunakan, menyimpan, dan melindungi data pribadi Anda saat menggunakan aplikasi dan layanan kami.`,
        `Dengan membuat akun atau menggunakan layanan, Anda memahami praktik yang dijelaskan dalam kebijakan ini. Jika Anda tidak setuju, jangan gunakan layanan.`,
      ],
    },
    {
      heading: "2. Data yang Kami Kumpulkan",
      paragraphs: [
        "Data akun: nama, alamat email, password yang disimpan dalam bentuk hash (Argon2id), preferensi notifikasi, zona waktu, serta data keanggotaan workspace.",
        "Data Meta: ID akun Meta, ID dan nama Halaman Facebook yang terhubung, izin yang diberikan, serta access token Meta yang disimpan terenkripsi. Kami tidak menerima atau menyimpan password akun Facebook Anda.",
        "Konten dan media: judul, brief, caption, draf, jadwal, status publikasi, hasil generasi AI, dan file media yang Anda unggah ke penyimpanan Cloudflare R2.",
        "Log penggunaan dan audit: tindakan pada akun dan workspace, hasil publikasi, error operasional, alamat IP yang di-hash (HMAC), user agent, dan correlation ID untuk penelusuran masalah.",
      ],
    },
    {
      heading: "3. Tujuan Pemrosesan",
      paragraphs: [
        "Kami memproses data untuk menyediakan layanan (autentikasi, verifikasi email, reset password, pengelolaan konten, penjadwalan, publikasi ke Halaman Facebook, pengingat, dan notifikasi), memproses permintaan dukungan, menjaga keamanan melalui audit log dan pembatasan laju permintaan, serta memenuhi kewajiban hukum.",
        "Kami tidak menjual data pribadi Anda dan tidak menggunakan data Anda untuk iklan pihak ketiga.",
      ],
    },
    {
      heading: "4. Pihak Ketiga",
      paragraphs: [
        "Meta: menerima konten dan media yang Anda publikasikan serta data OAuth saat menghubungkan akun dan Halaman Facebook.",
        "OpenAI: hanya menerima brief dan gambar yang Anda pilih untuk pembuatan caption. Email, token, dan identitas akun Anda tidak dikirim ke OpenAI.",
        "Cloudflare R2: menyimpan file media yang Anda unggah.",
        "Resend: mengirim email transaksional (verifikasi email, reset password, undangan, dan notifikasi) menggunakan alamat email Anda.",
        "Sentry dan Railway: mendukung hosting, observabilitas, dan pemantauan error. Data sensitif seperti token, password, cookie, dan authorization diredaksi sebelum dikirim ke Sentry.",
        "Pihak ketiga tersebut hanya memproses data sebatas diperlukan untuk layanan dan tunduk pada kebijakan privasi masing-masing. Sebagian layanan dapat memproses data di luar Indonesia.",
      ],
    },
    {
      heading: "5. Retensi Data",
      paragraphs: [
        "Notifikasi disimpan maksimal 90 hari. Log publikasi dan audit disimpan maksimal 1 tahun, kecuali diwajibkan lebih lama oleh hukum.",
        "Media dihapus paling lambat 30 hari setelah konten atau akun dihapus. Token Meta dihapus saat akun Meta diputuskan atau akun Anda dihapus.",
        "Data akun aktif disimpan selama akun Anda aktif. Setelah permintaan penghapusan akun selesai diproses, data akun dan workspace dihapus sesuai kebijakan retensi ini dan siklus backup yang berlaku.",
      ],
    },
    {
      heading: "6. Hak Pengguna",
      paragraphs: [
        "Anda dapat meminta akses, koreksi, penghapusan, portabilitas, atau keberatan atas pemrosesan data, serta menarik persetujuan yang telah diberikan. Kami dapat memverifikasi identitas Anda sebelum memproses permintaan.",
        "Untuk menghapus akun, gunakan menu Hapus Akun di halaman /settings atau hubungi kami melalui email kontak di bawah. Penghapusan akun akan menghentikan layanan dan menghapus data sesuai kebijakan retensi.",
      ],
    },
    {
      heading: "7. Keamanan Data",
      paragraphs: [
        "Kami menggunakan HTTPS, enkripsi token Meta, hash password Argon2id, pembatasan akses berbasis peran, masa berlaku sesi, audit log, serta redaksi data sensitif pada log dan pemantauan error.",
        "Meskipun kami berupaya melindungi data, tidak ada sistem yang sepenuhnya bebas risiko. Kami akan memberi tahu Anda dan pihak berwenang bila diwajibkan hukum atas insiden keamanan yang berdampak pada data pribadi Anda.",
      ],
    },
    {
      heading: "8. Perubahan Kebijakan",
      paragraphs: [
        "Kami dapat memperbarui kebijakan ini. Versi dan tanggal berlaku terbaru selalu tercantum di halaman ini. Perubahan material akan diberitahukan melalui email atau notifikasi dalam aplikasi sebelum berlaku.",
      ],
    },
    {
      heading: "9. Kontak",
      paragraphs: [
        `Jika Anda memiliki pertanyaan atau permintaan terkait data pribadi, hubungi ${LEGAL_ENTITY.operatorName} di ${LEGAL_ENTITY.contactEmail}.`,
      ],
    },
  ],
};

export const TERMS_OF_SERVICE: LegalDocument = {
  title: "Syarat Layanan",
  description:
    "Syarat Layanan AutoPoster FB: deskripsi layanan, akun, aturan konten, kuota V1, kepemilikan konten, batasan tanggung jawab, dan hukum yang berlaku.",
  version: TERMS_VERSION,
  effectiveDate: LEGAL_EFFECTIVE_DATE,
  effectiveDateLabel: LEGAL_EFFECTIVE_DATE_LABEL,
  sections: [
    {
      heading: "1. Deskripsi Layanan",
      paragraphs: [
        `${LEGAL_ENTITY.productName} adalah layanan berbasis langganan untuk membantu Anda membuat draf konten, menghasilkan caption dengan AI, menjadwalkan dan mempublikasikan konten ke Halaman Facebook, mengelola persetujuan, serta mengirim notifikasi dan pengingat.`,
        "Layanan ini tidak berafiliasi dengan, tidak disponsori oleh, dan tidak didukung oleh Meta Platforms, Inc. Facebook dan Meta adalah merek dagang pemiliknya masing-masing.",
      ],
    },
    {
      heading: "2. Akun dan Keamanan",
      paragraphs: [
        "Anda wajib memberikan informasi yang benar dan menjaga kerahasiaan kredensial akun. Anda bertanggung jawab atas seluruh aktivitas yang terjadi melalui akun Anda dan harus segera memberitahu kami jika mencurigai akses tanpa izin.",
        "Anda harus memiliki kapasitas hukum untuk menyetujui ketentuan ini dan berusia minimal 18 tahun atau telah mendapat izin dari orang tua/wali sesuai hukum yang berlaku.",
      ],
    },
    {
      heading: "3. Aturan Konten",
      paragraphs: [
        "Anda dilarang menggunakan layanan untuk membuat atau mempublikasikan spam, penipuan, konten menyesatkan, konten melanggar hukum, ujaran kebencian, pelecehan, konten dewasa, malware, pelanggaran hak kekayaan intelektual, atau konten lain yang melanggar kebijakan Meta.",
        "Kami dapat menolak, menahan, atau menghapus konten dan menangguhkan akun yang melanggar ketentuan ini atau kebijakan pihak ketiga.",
      ],
    },
    {
      heading: "4. Kuota V1",
      paragraphs: [
        "Paket V1 memiliki batas: 5 anggota per workspace, 3 akun Meta aktif, 5 Halaman Facebook aktif, 30 generasi AI per hari, 10 media per konten, dan 5 Halaman per jadwal konten.",
        "Kuota dapat berubah dengan pemberitahuan sebelumnya. Kami dapat membatasi penggunaan yang wajar untuk menjaga stabilitas layanan.",
      ],
    },
    {
      heading: "5. Kepemilikan Konten",
      paragraphs: [
        "Anda tetap memiliki seluruh hak atas konten dan media yang Anda unggah. Anda memberikan kami lisensi terbatas, non-eksklusif, dan dapat dicabut dengan menghapus konten atau akun, untuk menyimpan, memproses, menampilkan, dan mempublikasikan konten tersebut melalui layanan dan pihak ketiga yang terhubung.",
        "Anda bertanggung jawab memastikan bahwa Anda memiliki hak yang diperlukan atas konten dan media yang digunakan.",
      ],
    },
    {
      heading: "6. Layanan Pihak Ketiga dan Batasan Tanggung Jawab",
      paragraphs: [
        "Layanan bergantung pada pihak ketiga seperti Meta, OpenAI, Cloudflare R2, Resend, dan Railway. Kami tidak menjamin layanan akan bebas gangguan atau bahwa publikasi ke Facebook akan selalu berhasil, termasuk bila terjadi gangguan API, peninjauan, atau pembatasan dari Meta.",
        "Sejauh diizinkan hukum, layanan disediakan apa adanya dan kami tidak bertanggung jawab atas kerugian tidak langsung, insidental, kehilangan keuntungan, atau kehilangan data. Tanggung jawab kami dibatasi pada biaya berlangganan yang Anda bayarkan dalam 3 bulan terakhir sebelum klaim.",
      ],
    },
    {
      heading: "7. Penghentian",
      paragraphs: [
        "Anda dapat berhenti menggunakan layanan dan menghapus akun melalui halaman /settings. Kami dapat menangguhkan atau menghentikan akun Anda jika terjadi pelanggaran ketentuan, risiko keamanan, atau kewajiban hukum.",
        "Ketentuan mengenai kepemilikan konten, batasan tanggung jawab, dan penyelesaian sengketa tetap berlaku setelah penghentian.",
      ],
    },
    {
      heading: "8. Perubahan Ketentuan",
      paragraphs: [
        "Kami dapat memperbarui Syarat Layanan ini. Versi dan tanggal berlaku terbaru tercantum di halaman ini. Perubahan material akan diberitahukan melalui email atau notifikasi dalam aplikasi sebelum berlaku. Penggunaan layanan setelah tanggal berlaku berarti Anda menyetujui ketentuan yang diperbarui.",
      ],
    },
    {
      heading: "9. Hukum yang Berlaku",
      paragraphs: [
        `Ketentuan ini diatur oleh ${LEGAL_ENTITY.governingLaw}. Setiap sengketa akan diselesaikan terlebih dahulu secara musyawarah, dan jika tidak tercapai kesepakatan, melalui pengadilan yang berwenang di ${LEGAL_ENTITY.country}.`,
      ],
    },
    {
      heading: "10. Kontak",
      paragraphs: [
        `Jika Anda memiliki pertanyaan tentang Syarat Layanan ini, hubungi ${LEGAL_ENTITY.operatorName} di ${LEGAL_ENTITY.contactEmail}.`,
      ],
    },
  ],
};

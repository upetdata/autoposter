import type { ContentDetailVersion } from "@/server/queries/content-detail";

const SOURCE_LABELS: Record<string, string> = {
  USER: "Pengguna",
  AI: "AI",
  SYSTEM: "Sistem",
};

export function VersionHistory({ versions }: { versions: ContentDetailVersion[] }) {
  return (
    <section
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
      aria-labelledby="version-history-heading"
    >
      <div className="mb-3">
        <h2 id="version-history-heading" className="text-base font-semibold">
          Riwayat versi
        </h2>
        <p className="text-sm text-muted-foreground">Maksimal 5 versi terbaru.</p>
      </div>
      {versions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada riwayat versi.</p>
      ) : (
        <ol className="space-y-3">
          {versions.map((version) => (
            <li
              key={version.id}
              className="rounded-lg border border-border bg-background p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium">
                  Versi {version.versionNo} · {SOURCE_LABELS[version.changeSource] ?? version.changeSource}
                </span>
                <span className="text-xs text-muted-foreground">{version.changedAtLabel}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Diubah oleh {version.changedByName}
              </p>
              <p className="mt-2 line-clamp-4 whitespace-pre-wrap text-sm text-muted-foreground">
                {version.caption?.trim() || "Tanpa caption."}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Media:{" "}
                {version.media.length > 0
                  ? version.media
                      .map((media) => `${media.filename} (${media.kind === "IMAGE" ? "gambar" : "video"})`)
                      .join(", ")
                  : "tidak ada"}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from "lucide-react";
import {
  MAX_BRIEF_LENGTH,
  MAX_CAPTION_LENGTH,
  MAX_CONCURRENT_UPLOADS,
  MAX_TITLE_LENGTH,
  type MediaKind,
} from "@autoposter/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { saveContentDraft } from "@/server/actions/content";
import {
  CONTENT_KIND_LABELS,
  CONTENT_TONE_LABELS,
  DEFAULT_NEW_CONTENT_VALUES,
  buildDraftPayload,
  buildDraftSnapshot,
  captionFromAiVariation,
  formatFileSize,
  newContentFormSchema,
  validateMediaFile,
  type AiCaptionVariation,
  type DraftPayload,
  type NewContentFormValues,
} from "./content-utils";

const AUTOSAVE_DELAY_MS = 10_000;
const INITIAL_SNAPSHOT = buildDraftSnapshot(
  buildDraftPayload(DEFAULT_NEW_CONTENT_VALUES, []),
);

const ALERT_CLASS =
  "rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive";
const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";
const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

type MediaUploadStatus = "queued" | "uploading" | "ready" | "error";

interface MediaItem {
  localId: string;
  file: File;
  filename: string;
  kind: MediaKind;
  status: MediaUploadStatus;
  progress: number;
  previewUrl: string;
  mediaId?: string;
  error?: string;
}

interface AiCaptionResponse {
  variations: AiCaptionVariation[];
  usage: { used: number; limit: number; remaining: number };
}

type SaveOutcome = { ok: true; contentId: string } | { ok: false; message: string };
type SaveState = "idle" | "saving" | "saved" | "error";

function putFileWithProgress(
  url: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload gagal (HTTP ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Upload gagal karena masalah jaringan."));
    xhr.onabort = () => reject(new Error("Upload dibatalkan."));
    xhr.send(file);
  });
}

export function NewContentForm({ canGenerate }: { canGenerate: boolean }) {
  const router = useRouter();
  const form = useForm<NewContentFormValues>({
    resolver: zodResolver(newContentFormSchema),
    defaultValues: DEFAULT_NEW_CONTENT_VALUES,
    mode: "onSubmit",
  });

  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [manualSaving, setManualSaving] = useState(false);
  const [autosaveTick, setAutosaveTick] = useState(0);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AiCaptionResponse | null>(null);

  const contentIdRef = useRef<string | null>(null);
  const lastSavedSnapshotRef = useRef<string>(INITIAL_SNAPSHOT);
  const inFlightRef = useRef<Promise<SaveOutcome> | null>(null);
  const pendingUploadsRef = useRef<MediaItem[]>([]);
  const activeUploadsRef = useRef(0);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const watchedValues = form.watch();
  const readyMediaIds = mediaItems
    .filter((item) => item.status === "ready" && item.mediaId)
    .map((item) => item.mediaId as string);
  const hasPendingUploads = mediaItems.some(
    (item) => item.status === "queued" || item.status === "uploading",
  );
  const payload: DraftPayload = buildDraftPayload(watchedValues, readyMediaIds);
  const snapshot = buildDraftSnapshot(payload);
  const latestPayloadRef = useRef<DraftPayload>(payload);
  const latestSnapshotRef = useRef<string>(snapshot);
  latestPayloadRef.current = payload;
  latestSnapshotRef.current = snapshot;

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  function updateMedia(localId: string, patch: Partial<MediaItem>) {
    setMediaItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item)),
    );
  }

  async function uploadSingle(item: MediaItem): Promise<void> {
    updateMedia(item.localId, { status: "uploading", progress: 0, error: undefined });
    try {
      const presignResponse = await fetch("/api/uploads/presign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contentId: contentIdRef.current,
          filename: item.filename,
          mimeType: item.file.type,
          sizeBytes: item.file.size,
          kind: item.kind,
        }),
      });
      const presign = (await presignResponse.json().catch(() => null)) as {
        mediaId?: string;
        uploadUrl?: string;
        error?: { message?: string };
      } | null;
      if (!presignResponse.ok || !presign?.mediaId || !presign.uploadUrl) {
        throw new Error(presign?.error?.message ?? "Gagal menyiapkan upload.");
      }
      const mediaId = presign.mediaId;
      await putFileWithProgress(presign.uploadUrl, item.file, (percent) => {
        updateMedia(item.localId, { progress: Math.min(99, percent) });
      });
      const completeResponse = await fetch(`/api/uploads/${mediaId}/complete`, {
        method: "POST",
      });
      const complete = (await completeResponse.json().catch(() => null)) as {
        media?: { id: string; status: string; urlPreview: string };
        error?: { message?: string };
      } | null;
      if (!completeResponse.ok || !complete?.media) {
        throw new Error(complete?.error?.message ?? "Gagal menyelesaikan upload.");
      }
      updateMedia(item.localId, { status: "ready", progress: 100, mediaId: complete.media.id });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upload gagal.";
      updateMedia(item.localId, { status: "error", error: message });
      toast.error(`${item.filename}: ${message}`);
    }
  }

  function pumpUploadQueue() {
    while (
      activeUploadsRef.current < MAX_CONCURRENT_UPLOADS &&
      pendingUploadsRef.current.length > 0
    ) {
      const next = pendingUploadsRef.current.shift();
      if (!next) break;
      activeUploadsRef.current += 1;
      void uploadSingle(next).finally(() => {
        activeUploadsRef.current -= 1;
        pumpUploadQueue();
      });
    }
  }

  function addFiles(fileList: FileList | File[]) {
    const accepted: MediaItem[] = [];
    for (const file of Array.from(fileList)) {
      const validation = validateMediaFile(file);
      if (!validation.ok) {
        toast.error(`${file.name}: ${validation.message}`);
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.add(previewUrl);
      accepted.push({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        filename: file.name,
        kind: validation.kind,
        status: "queued",
        progress: 0,
        previewUrl,
      });
    }
    if (accepted.length === 0) return;
    setMediaItems((prev) => [...prev, ...accepted]);
    pendingUploadsRef.current.push(...accepted);
    pumpUploadQueue();
  }

  function removeMedia(localId: string) {
    const target = mediaItems.find((item) => item.localId === localId);
    if (!target || target.status === "queued" || target.status === "uploading") return;
    URL.revokeObjectURL(target.previewUrl);
    previewUrlsRef.current.delete(target.previewUrl);
    setMediaItems((prev) => prev.filter((item) => item.localId !== localId));
  }

  function moveMedia(localId: string, direction: -1 | 1) {
    setMediaItems((prev) => {
      const index = prev.findIndex((item) => item.localId === localId);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (!moved) return prev;
      next.splice(nextIndex, 0, moved);
      return next;
    });
  }

  async function performSingleSave(
    savePayload: DraftPayload,
    saveSnapshot: string,
  ): Promise<SaveOutcome> {
    setSaveState("saving");
    let result;
    try {
      result = await saveContentDraft({
        contentId: contentIdRef.current,
        kind: savePayload.kind,
        title: savePayload.title,
        brief: savePayload.brief || null,
        caption: savePayload.caption || null,
        tone: savePayload.tone,
        mediaIds: savePayload.mediaIds,
      });
    } catch {
      setSaveState("error");
      return { ok: false, message: "Terjadi kesalahan jaringan. Coba lagi." };
    }
    if (!result.ok) {
      setSaveState("error");
      return { ok: false, message: result.error.message };
    }
    contentIdRef.current = result.data.contentId;
    lastSavedSnapshotRef.current = saveSnapshot;
    setSaveState("saved");
    return { ok: true, contentId: result.data.contentId };
  }

  function enqueueSave(savePayload: DraftPayload, saveSnapshot: string): Promise<SaveOutcome> {
    const promise = performSingleSave(savePayload, saveSnapshot).finally(() => {
      inFlightRef.current = null;
      setAutosaveTick((tick) => tick + 1);
    });
    inFlightRef.current = promise;
    return promise;
  }

  function finishRedirect(contentId: string) {
    toast.success("Draft tersimpan.");
    router.push(`/content/${contentId}`);
  }

  async function saveLatest(options: {
    redirect: boolean;
  }): Promise<SaveOutcome> {
    if (inFlightRef.current) {
      const pendingOutcome = await inFlightRef.current;
      if (!pendingOutcome.ok) return pendingOutcome;
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const currentPayload = latestPayloadRef.current;
      const currentSnapshot = latestSnapshotRef.current;
      if (!currentPayload.title) {
        const message = "Judul wajib diisi.";
        if (options.redirect) {
          form.setError("title", { type: "manual", message });
          toast.error(message);
        }
        return { ok: false, message };
      }
      if (contentIdRef.current && currentSnapshot === lastSavedSnapshotRef.current) {
        if (options.redirect) finishRedirect(contentIdRef.current);
        return { ok: true, contentId: contentIdRef.current };
      }

      const outcome = await enqueueSave(currentPayload, currentSnapshot);
      if (!outcome.ok) {
        if (options.redirect) toast.error(outcome.message);
        return outcome;
      }
      if (!options.redirect) return outcome;
      if (latestSnapshotRef.current === currentSnapshot) {
        finishRedirect(outcome.contentId);
        return outcome;
      }
    }

    if (contentIdRef.current) {
      if (options.redirect) finishRedirect(contentIdRef.current);
      return { ok: true, contentId: contentIdRef.current };
    }
    return { ok: false, message: "Gagal menyimpan draft." };
  }

  useEffect(() => {
    if (!payload.title || hasPendingUploads) return;
    if (snapshot === lastSavedSnapshotRef.current) return;
    if (inFlightRef.current) return;
    const timer = window.setTimeout(() => {
      if (!inFlightRef.current) void saveLatest({ redirect: false });
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
    // saveLatest membaca ref terbaru; effect cukup dipicu perubahan snapshot/status upload.
  }, [snapshot, hasPendingUploads, autosaveTick]);

  async function onSubmit() {
    if (hasPendingUploads) {
      toast.error("Tunggu upload media selesai sebelum menyimpan.");
      return;
    }
    setSubmitError(null);
    setManualSaving(true);
    try {
      const outcome = await saveLatest({ redirect: true });
      if (!outcome.ok) setSubmitError(outcome.message);
    } finally {
      setManualSaving(false);
    }
  }

  async function handleGenerateCaptions() {
    if (!canGenerate || aiLoading) return;
    if (hasPendingUploads) {
      toast.error("Tunggu upload media selesai sebelum generate caption.");
      return;
    }
    const brief = form.getValues("brief").trim();
    if (!brief) {
      form.setError("brief", {
        type: "manual",
        message: "Brief wajib diisi untuk generate caption.",
      });
      return;
    }
    setAiLoading(true);
    setAiError(null);
    try {
      const saved = await saveLatest({ redirect: false });
      if (!saved.ok) {
        setAiError(saved.message);
        return;
      }
      const mediaIds = mediaItems
        .filter((item) => item.status === "ready" && item.mediaId)
        .map((item) => item.mediaId as string);
      const response = await fetch("/api/ai/captions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contentId: saved.contentId,
          brief,
          tone: form.getValues("tone"),
          pageId: null,
          mediaIds,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | (AiCaptionResponse & { error?: undefined })
        | { error?: { message?: string } }
        | null;
      if (!response.ok || !data || !("variations" in data) || !data.variations) {
        throw new Error(
          (data as { error?: { message?: string } } | null)?.error?.message ??
            "Gagal membuat caption.",
        );
      }
      setAiResult({ variations: data.variations, usage: data.usage });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gagal membuat caption.";
      setAiError(message);
    } finally {
      setAiLoading(false);
    }
  }

  function applyVariation(variation: AiCaptionVariation) {
    form.setValue("caption", captionFromAiVariation(variation), {
      shouldDirty: true,
      shouldValidate: true,
    });
    toast.success("Caption AI diterapkan ke form.");
  }

  const isDirty = snapshot !== lastSavedSnapshotRef.current;
  let autosaveLabel = "Belum ada perubahan";
  if (hasPendingUploads) autosaveLabel = "Mengunggah media...";
  else if (saveState === "saving") autosaveLabel = "Menyimpan...";
  else if (saveState === "error") autosaveLabel = "Gagal menyimpan";
  else if (saveState === "saved" && !isDirty) autosaveLabel = "Tersimpan";
  else if (isDirty) autosaveLabel = contentIdRef.current ? "Ada perubahan" : "Belum disimpan";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <Link
            href="/content"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Kembali ke daftar konten
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">Buat konten</h1>
          <p className="text-sm text-muted-foreground">
            Susun draft, unggah media, dan minta bantuan caption AI.
          </p>
        </div>
        <p
          role="status"
          aria-live="polite"
          className="rounded-md border border-border bg-muted px-3 py-1.5 text-xs text-muted-foreground"
        >
          {autosaveLabel}
        </p>
      </header>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
          <section className={CARD_CLASS} aria-labelledby="content-details-heading">
            <h2 id="content-details-heading" className="mb-4 text-base font-semibold">
              Detail konten
            </h2>
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="kind"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Jenis konten</FormLabel>
                      <FormControl>
                        <select className={SELECT_CLASS} {...field}>
                          {Object.entries(CONTENT_KIND_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </FormControl>
                      <FormMessage role="alert" />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="tone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Gaya bahasa</FormLabel>
                      <FormControl>
                        <select className={SELECT_CLASS} {...field}>
                          {Object.entries(CONTENT_TONE_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </FormControl>
                      <FormMessage role="alert" />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="title"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Judul</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Promo akhir tahun"
                        maxLength={MAX_TITLE_LENGTH}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage role="alert" />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="brief"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Brief</FormLabel>
                    <FormControl>
                      <textarea
                        rows={4}
                        maxLength={MAX_BRIEF_LENGTH}
                        placeholder="Tuliskan poin utama konten, penawaran, dan ajakan."
                        className="flex min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      Dipakai sebagai konteks saat generate caption AI. Maksimal {MAX_BRIEF_LENGTH}{" "}
                      karakter.
                    </FormDescription>
                    <FormMessage role="alert" />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="caption"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between gap-2">
                      <FormLabel>Caption</FormLabel>
                      <span
                        className={cn(
                          "text-xs text-muted-foreground",
                          field.value.length > MAX_CAPTION_LENGTH && "text-destructive",
                        )}
                      >
                        {field.value.length}/{MAX_CAPTION_LENGTH}
                      </span>
                    </div>
                    <FormControl>
                      <textarea
                        rows={7}
                        maxLength={MAX_CAPTION_LENGTH}
                        placeholder="Caption siap tempel, atau gunakan caption dari AI."
                        className="flex min-h-36 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage role="alert" />
                  </FormItem>
                )}
              />
            </div>
          </section>

          <section className={CARD_CLASS} aria-labelledby="content-media-heading">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id="content-media-heading" className="text-base font-semibold">
                  Media
                </h2>
                <p className="text-sm text-muted-foreground">
                  JPG/PNG/WebP maks. 10 MB, MP4/MOV maks. 50 MB. Maksimal 10 unggahan paralel.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload aria-hidden="true" className="size-4" />
                Pilih file
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
                className="sr-only"
                onChange={(event) => {
                  if (event.target.files) addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
            </div>

            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragActive(false);
                if (event.dataTransfer.files.length > 0) addFiles(event.dataTransfer.files);
              }}
              className={cn(
                "rounded-lg border border-dashed px-4 py-6 text-center text-sm transition-colors",
                dragActive
                  ? "border-primary bg-primary/5 text-primary"
                  : "border-border bg-muted/30 text-muted-foreground",
              )}
            >
              Tarik & lepas file ke sini atau klik tombol "Pilih file".
            </div>

            {mediaItems.length > 0 ? (
              <ul className="mt-4 space-y-3" aria-label="Daftar media">
                {mediaItems.map((item, index) => (
                  <li
                    key={item.localId}
                    className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background p-3"
                  >
                    <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                      {item.previewUrl ? (
                        item.kind === "IMAGE" ? (
                          <img
                            src={item.previewUrl}
                            alt=""
                            className="size-full object-cover"
                          />
                        ) : (
                          <video
                            src={item.previewUrl}
                            muted
                            playsInline
                            preload="metadata"
                            className="size-full object-cover"
                          />
                        )
                      ) : item.kind === "IMAGE" ? (
                        <ImageIcon aria-hidden="true" className="size-5 text-muted-foreground" />
                      ) : (
                        <Video aria-hidden="true" className="size-5 text-muted-foreground" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="truncate text-sm font-medium">{item.filename}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.kind === "IMAGE" ? "Gambar" : "Video"} ·{" "}
                        {formatFileSize(item.file.size)}
                        {item.status === "uploading" || item.status === "queued"
                          ? ` · ${item.status === "queued" ? "Menunggu" : `${item.progress}%`}`
                          : null}
                      </p>
                      {item.status === "uploading" || item.status === "queued" ? (
                        <div
                          role="progressbar"
                          aria-label={`Progres upload ${item.filename}`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={item.progress}
                          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                        >
                          <div
                            className="h-full rounded-full bg-primary transition-all"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      ) : null}
                      {item.status === "error" ? (
                        <p role="alert" className="flex items-center gap-1 text-xs text-destructive">
                          <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" />
                          {item.error ?? "Upload gagal."}
                        </p>
                      ) : null}
                      {item.status === "ready" ? (
                        <p className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 aria-hidden="true" className="size-3.5" />
                          Siap dipakai
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Naikkan ${item.filename}`}
                        disabled={index === 0}
                        onClick={() => moveMedia(item.localId, -1)}
                      >
                        <ChevronUp aria-hidden="true" className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Turunkan ${item.filename}`}
                        disabled={index === mediaItems.length - 1}
                        onClick={() => moveMedia(item.localId, 1)}
                      >
                        <ChevronDown aria-hidden="true" className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Hapus ${item.filename}`}
                        disabled={item.status === "queued" || item.status === "uploading"}
                        onClick={() => removeMedia(item.localId)}
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section className={CARD_CLASS} aria-labelledby="content-ai-heading">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 id="content-ai-heading" className="flex items-center gap-2 text-base font-semibold">
                  <Sparkles aria-hidden="true" className="size-4" />
                  Caption AI
                </h2>
                <p className="text-sm text-muted-foreground">
                  Buat 3 variasi caption dari brief, tone, dan media gambar. Caption tidak
                  disimpan otomatis ke konten sampai kamu memilih variasi.
                </p>
              </div>
              {canGenerate ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleGenerateCaptions()}
                  disabled={aiLoading || hasPendingUploads}
                >
                  {aiLoading ? (
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  ) : (
                    <Sparkles aria-hidden="true" className="size-4" />
                  )}
                  {aiLoading ? "Membuat caption..." : "Generate Caption AI"}
                </Button>
              ) : null}
            </div>

            {!canGenerate ? (
              <p className="mt-4 rounded-md border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
                Peranmu tidak memiliki izin generate caption AI.
              </p>
            ) : null}

            {aiError ? (
              <p role="alert" className={cn(ALERT_CLASS, "mt-4")}>
                {aiError}
              </p>
            ) : null}

            {aiResult ? (
              <div className="mt-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <Badge variant="secondary">Sisa kuota {aiResult.usage.remaining}</Badge>
                  <span>
                    Terpakai {aiResult.usage.used} dari {aiResult.usage.limit} generate hari ini.
                  </span>
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  {aiResult.variations.map((variation, index) => (
                    <article
                      key={`${index}-${variation.caption.slice(0, 24)}`}
                      className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-background p-3"
                    >
                      <div className="space-y-2">
                        <p className="whitespace-pre-wrap text-sm">{variation.caption}</p>
                        {variation.hashtags.length > 0 ? (
                          <p className="text-xs text-primary">{variation.hashtags.join(" ")}</p>
                        ) : null}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => applyVariation(variation)}
                      >
                        Pakai ini
                      </Button>
                    </article>
                  ))}
                </div>
              </div>
            ) : null}
          </section>

          {submitError ? (
            <p role="alert" className={ALERT_CLASS}>
              {submitError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" asChild>
              <Link href="/content">Batal</Link>
            </Button>
            <Button
              type="submit"
              disabled={manualSaving || hasPendingUploads}
              aria-busy={manualSaving}
            >
              {manualSaving ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : null}
              {manualSaving ? "Menyimpan..." : "Simpan draft"}
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
}

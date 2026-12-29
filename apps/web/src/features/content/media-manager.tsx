"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Trash2,
  Upload,
  Video,
} from "lucide-react";
import { MAX_CONCURRENT_UPLOADS, MAX_MEDIA_PER_CONTENT, type MediaKind } from "@autoposter/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatFileSize, validateMediaFile } from "./content-utils";

export interface MediaManagerItem {
  id: string;
  kind: MediaKind;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl: string | null;
}

interface PendingUpload {
  localId: string;
  filename: string;
  kind: MediaKind;
  sizeBytes: number;
  previewUrl: string;
  progress: number;
  status: "queued" | "uploading" | "error";
  error?: string;
}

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

export function MediaManager({
  contentId,
  items,
  onChange,
  editable,
  onUploadingChange,
}: {
  contentId: string;
  items: MediaManagerItem[];
  onChange: (items: MediaManagerItem[]) => void;
  editable: boolean;
  onUploadingChange?: (uploading: boolean) => void;
}) {
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const itemsRef = useRef(items);
  const pendingRef = useRef<PendingUpload[]>([]);
  const filesRef = useRef<Map<string, File>>(new Map());
  const queueRef = useRef<Array<{ upload: PendingUpload; file: File }>>([]);
  const activeRef = useRef(0);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  itemsRef.current = items;

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    onUploadingChange?.(pending.some((item) => item.status !== "error"));
  }, [pending, onUploadingChange]);

  function setPendingItems(updater: (prev: PendingUpload[]) => PendingUpload[]) {
    setPending((prev) => {
      const next = updater(prev);
      pendingRef.current = next;
      return next;
    });
  }

  function updatePending(localId: string, patch: Partial<PendingUpload>) {
    setPendingItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item)),
    );
  }

  async function uploadSingle(upload: PendingUpload, file: File): Promise<void> {
    updatePending(upload.localId, { status: "uploading", progress: 0 });
    try {
      const presignResponse = await fetch("/api/uploads/presign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contentId,
          filename: upload.filename,
          mimeType: file.type,
          sizeBytes: file.size,
          kind: upload.kind,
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
      await putFileWithProgress(presign.uploadUrl, file, (percent) => {
        updatePending(upload.localId, { progress: Math.min(99, percent) });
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
      const readyItem: MediaManagerItem = {
        id: complete.media.id,
        kind: upload.kind,
        originalFilename: upload.filename,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: complete.media.urlPreview,
      };
      setPendingItems((prev) => prev.filter((item) => item.localId !== upload.localId));
      URL.revokeObjectURL(upload.previewUrl);
      previewUrlsRef.current.delete(upload.previewUrl);
      onChange([...itemsRef.current, readyItem]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upload gagal.";
      updatePending(upload.localId, { status: "error", error: message });
      toast.error(`${upload.filename}: ${message}`);
    }
  }

  function pumpQueue() {
    while (activeRef.current < MAX_CONCURRENT_UPLOADS && queueRef.current.length > 0) {
      const next = queueRef.current.shift();
      if (!next) break;
      activeRef.current += 1;
      void uploadSingle(next.upload, next.file).finally(() => {
        activeRef.current -= 1;
        pumpQueue();
      });
    }
  }

  function addFiles(fileList: FileList | File[]) {
    if (!editable) return;
    const slots = MAX_MEDIA_PER_CONTENT - itemsRef.current.length - pendingRef.current.length;
    if (slots <= 0) {
      toast.error(`Maksimal ${MAX_MEDIA_PER_CONTENT} media per konten.`);
      return;
    }
    const accepted: PendingUpload[] = [];
    for (const file of Array.from(fileList)) {
      if (accepted.length >= slots) {
        toast.error(`Maksimal ${MAX_MEDIA_PER_CONTENT} media per konten.`);
        break;
      }
      const validation = validateMediaFile(file);
      if (!validation.ok) {
        toast.error(`${file.name}: ${validation.message}`);
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.add(previewUrl);
      const localId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      filesRef.current.set(localId, file);
      accepted.push({
        localId,
        filename: file.name,
        kind: validation.kind,
        sizeBytes: file.size,
        previewUrl,
        progress: 0,
        status: "queued",
      });
      queueRef.current.push({
        upload: accepted[accepted.length - 1]!,
        file,
      });
    }
    if (accepted.length === 0) return;
    setPendingItems((prev) => [...prev, ...accepted]);
    pumpQueue();
  }

  function removePending(localId: string) {
    const target = pendingRef.current.find((item) => item.localId === localId);
    if (!target) return;
    filesRef.current.delete(localId);
    URL.revokeObjectURL(target.previewUrl);
    previewUrlsRef.current.delete(target.previewUrl);
    setPendingItems((prev) => prev.filter((item) => item.localId !== localId));
  }

  function removeItem(id: string) {
    if (!editable) return;
    onChange(itemsRef.current.filter((item) => item.id !== id));
  }

  function moveItem(id: string, direction: -1 | 1) {
    if (!editable) return;
    const index = itemsRef.current.findIndex((item) => item.id === id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= itemsRef.current.length) return;
    const next = [...itemsRef.current];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(nextIndex, 0, moved);
    onChange(next);
  }

  return (
    <div className="space-y-3">
      {editable ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            JPG/PNG/WebP maks. 10 MB, MP4/MOV maks. 50 MB. Maks. {MAX_MEDIA_PER_CONTENT} media.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
            <Upload aria-hidden="true" className="size-4" />
            Tambah media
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
      ) : null}

      {editable ? (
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
            "rounded-lg border border-dashed px-4 py-4 text-center text-sm transition-colors",
            dragActive
              ? "border-primary bg-primary/5 text-primary"
              : "border-border bg-muted/30 text-muted-foreground",
          )}
        >
          Tarik & lepas file ke sini atau klik "Tambah media".
        </div>
      ) : null}

      {items.length === 0 && pending.length === 0 ? (
        <p className="rounded-md border border-border bg-muted/30 px-3 py-4 text-center text-sm text-muted-foreground">
          Belum ada media.
        </p>
      ) : null}

      {items.length > 0 || pending.length > 0 ? (
        <ul className="space-y-3" aria-label="Daftar media konten">
          {items.map((item, index) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background p-3"
            >
              <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                {item.previewUrl ? (
                  item.kind === "IMAGE" ? (
                    <img src={item.previewUrl} alt="" className="size-full object-cover" />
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
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{item.originalFilename}</p>
                <p className="text-xs text-muted-foreground">
                  {item.kind === "IMAGE" ? "Gambar" : "Video"} · {formatFileSize(item.sizeBytes)}
                </p>
              </div>
              {editable ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Naikkan ${item.originalFilename}`}
                    disabled={index === 0}
                    onClick={() => moveItem(item.id, -1)}
                  >
                    <ChevronUp aria-hidden="true" className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Turunkan ${item.originalFilename}`}
                    disabled={index === items.length - 1}
                    onClick={() => moveItem(item.id, 1)}
                  >
                    <ChevronDown aria-hidden="true" className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Hapus ${item.originalFilename}`}
                    onClick={() => removeItem(item.id)}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}

          {pending.map((upload) => (
            <li
              key={upload.localId}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background p-3"
            >
              <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                {upload.kind === "IMAGE" ? (
                  <img src={upload.previewUrl} alt="" className="size-full object-cover" />
                ) : (
                  <video
                    src={upload.previewUrl}
                    muted
                    playsInline
                    preload="metadata"
                    className="size-full object-cover"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm font-medium">{upload.filename}</p>
                <p className="text-xs text-muted-foreground">
                  {upload.kind === "IMAGE" ? "Gambar" : "Video"} · {formatFileSize(upload.sizeBytes)}
                  {upload.status === "uploading" ? ` · ${upload.progress}%` : null}
                  {upload.status === "queued" ? " · Menunggu" : null}
                </p>
                {upload.status === "uploading" || upload.status === "queued" ? (
                  <div
                    role="progressbar"
                    aria-label={`Progres upload ${upload.filename}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={upload.progress}
                    className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${upload.progress}%` }}
                    />
                  </div>
                ) : null}
                {upload.status === "error" ? (
                  <p role="alert" className="flex items-center gap-1 text-xs text-destructive">
                    <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" />
                    {upload.error ?? "Upload gagal."}
                  </p>
                ) : null}
              </div>
              {upload.status === "error" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Hapus ${upload.filename}`}
                  onClick={() => removePending(upload.localId)}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

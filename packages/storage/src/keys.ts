import { randomUUID } from "node:crypto";
import { AppError } from "@autoposter/core";

export interface BuildObjectKeyInput {
  workspaceId: string;
  mediaId: string;
  ext: string;
}

const EXT_PATTERN = /^[a-z0-9]{1,10}$/;
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export function buildObjectKey(input: BuildObjectKeyInput): string {
  const ext = input.ext.replace(/^\./, "").toLowerCase();
  if (!EXT_PATTERN.test(ext)) {
    throw new AppError("VALIDATION_ERROR", { message: "Ekstensi media tidak valid." });
  }
  if (!ID_PATTERN.test(input.workspaceId) || !ID_PATTERN.test(input.mediaId)) {
    throw new AppError("VALIDATION_ERROR", { message: "ID workspace atau media tidak valid." });
  }
  return `ws/${input.workspaceId}/${input.mediaId}/${randomUUID()}.${ext}`;
}

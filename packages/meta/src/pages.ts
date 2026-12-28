import { MetaClient } from "./client";
import { MetaApiError } from "./errors";
import {
  META_ACCOUNTS_PAGE_FIELDS,
  META_ACCOUNTS_PAGE_LIMIT,
  META_CAN_CREATE_CONTENT_TASK,
  META_PAGE_INFO_FIELDS,
} from "./constants";

const MAX_ACCOUNT_PAGES = 50;

export interface ManagedPage {
  fbPageId: string;
  name: string;
  pictureUrl: string | null;
  tasks: string[];
  pageAccessToken: string;
  canCreateContent: boolean;
}

export interface PageInfo {
  fbPageId: string;
  name: string;
  pictureUrl: string | null;
  tasks: string[];
  canCreateContent: boolean;
}

interface RawPage {
  id?: unknown;
  name?: unknown;
  picture?: unknown;
  tasks?: unknown;
  access_token?: unknown;
}

interface AccountsResponse {
  data?: unknown;
  paging?: {
    cursors?: { after?: unknown };
    next?: unknown;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractPictureUrl(picture: unknown): string | null {
  if (!isRecord(picture) || !isRecord(picture.data)) return null;
  return typeof picture.data.url === "string" ? picture.data.url : null;
}

function extractTasks(tasks: unknown): string[] {
  if (!Array.isArray(tasks)) return [];
  return tasks.filter((task): task is string => typeof task === "string");
}

function parsePage(raw: unknown): (ManagedPage & { fbPageId: string }) | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || raw.id === "") return null;
  const tasks = extractTasks(raw.tasks);
  return {
    fbPageId: raw.id,
    name: typeof raw.name === "string" ? raw.name : "",
    pictureUrl: extractPictureUrl(raw.picture),
    tasks,
    pageAccessToken: typeof raw.access_token === "string" ? raw.access_token : "",
    canCreateContent: tasks.includes(META_CAN_CREATE_CONTENT_TASK),
  };
}

function nextAfterCursor(response: AccountsResponse): string | null {
  const nextUrl = response.paging?.next;
  if (typeof nextUrl !== "string" || nextUrl === "") return null;
  const after = response.paging?.cursors?.after;
  if (typeof after === "string" && after !== "") return after;
  try {
    const parsed = new URL(nextUrl);
    const fromNext = parsed.searchParams.get("after");
    return fromNext && fromNext !== "" ? fromNext : null;
  } catch {
    return null;
  }
}

/**
 * Daftar Halaman Facebook yang dikelola user (pagination cursor sampai habis).
 * Halaman tanpa task CREATE_CONTENT tetap dikembalikan dengan canCreateContent=false.
 */
export async function listManagedPages(
  userToken: string,
  client: MetaClient = new MetaClient(),
): Promise<ManagedPage[]> {
  const pages: ManagedPage[] = [];
  const seenCursors = new Set<string>();
  let after: string | null = null;

  for (let pageIndex = 0; pageIndex < MAX_ACCOUNT_PAGES; pageIndex += 1) {
    const response = await client.request<AccountsResponse>("/me/accounts", {
      query: {
        fields: META_ACCOUNTS_PAGE_FIELDS,
        limit: META_ACCOUNTS_PAGE_LIMIT,
        ...(after ? { after } : {}),
      },
      accessToken: userToken,
    });
    const rows = Array.isArray(response?.data) ? response.data : [];
    for (const row of rows) {
      const parsed = parsePage(row);
      if (parsed) pages.push(parsed);
    }
    if (rows.length === 0) break;
    const cursor = nextAfterCursor(response);
    if (!cursor || seenCursors.has(cursor)) break;
    seenCursors.add(cursor);
    after = cursor;
  }

  return pages;
}

export interface GetPageInfoInput {
  pageId: string;
  accessToken: string;
}

/** Validasi Page access token dan ambil info Halaman (termasuk izin CREATE_CONTENT). */
export async function getPageInfo(
  input: GetPageInfoInput,
  client: MetaClient = new MetaClient(),
): Promise<PageInfo> {
  const pageId = input.pageId.trim();
  if (pageId === "") throw new Error("pageId wajib diisi.");
  const data = await client.request<RawPage>(`/${encodeURIComponent(pageId)}`, {
    query: { fields: META_PAGE_INFO_FIELDS },
    accessToken: input.accessToken,
  });
  const parsed = parsePage({
    ...data,
    access_token: input.accessToken,
  });
  if (!parsed || typeof data?.id !== "string" || data.id === "") {
    throw new MetaApiError("Respons info Halaman Meta tidak valid.", {
      httpStatus: 200,
      requestSent: true,
    });
  }
  return {
    fbPageId: data.id,
    name: parsed.name,
    pictureUrl: parsed.pictureUrl,
    tasks: parsed.tasks,
    canCreateContent: parsed.canCreateContent,
  };
}

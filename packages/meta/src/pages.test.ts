import { describe, expect, it } from "vitest";
import {
  META_ERROR_FIXTURES,
  classifyMetaError,
  createMockMetaClient,
  getPageInfo,
  listManagedPages,
} from "./index";

describe("Halaman Meta T-30", () => {
  it("listManagedPages mengikuti cursor lintas halaman dan menandai CREATE_CONTENT", async () => {
    const { client, calls } = createMockMetaClient(
      [
        {
          status: 200,
          body: {
            data: [
              {
                id: "page-1",
                name: "Halaman Bisa Post",
                picture: { data: { url: "https://img.test/page-1.png" } },
                tasks: ["MANAGE", "CREATE_CONTENT", "MODERATE"],
                access_token: "page-token-1",
              },
              {
                id: "page-2",
                name: "Halaman Hanya Lihat",
                tasks: ["ANALYZE", "MODERATE"],
                access_token: "page-token-2",
              },
            ],
            paging: {
              cursors: { after: "cursor-1" },
              next: "https://graph.facebook.com/v27.0/me/accounts?after=cursor-1&access_token=user-token",
            },
          },
        },
        {
          status: 200,
          body: {
            data: [
              {
                id: "page-3",
                name: "Halaman Ketiga",
                picture: { data: { url: "https://img.test/page-3.png" } },
                tasks: ["CREATE_CONTENT"],
                access_token: "page-token-3",
              },
            ],
            paging: { cursors: { after: "cursor-2" } },
          },
        },
      ],
      { graphVersion: "v27.0" },
    );

    const pages = await listManagedPages("user-token", client);

    expect(pages).toEqual([
      {
        fbPageId: "page-1",
        name: "Halaman Bisa Post",
        pictureUrl: "https://img.test/page-1.png",
        tasks: ["MANAGE", "CREATE_CONTENT", "MODERATE"],
        pageAccessToken: "page-token-1",
        canCreateContent: true,
      },
      {
        fbPageId: "page-2",
        name: "Halaman Hanya Lihat",
        pictureUrl: null,
        tasks: ["ANALYZE", "MODERATE"],
        pageAccessToken: "page-token-2",
        canCreateContent: false,
      },
      {
        fbPageId: "page-3",
        name: "Halaman Ketiga",
        pictureUrl: "https://img.test/page-3.png",
        tasks: ["CREATE_CONTENT"],
        pageAccessToken: "page-token-3",
        canCreateContent: true,
      },
    ]);

    expect(calls).toHaveLength(2);
    expect(calls[0]!.query).toEqual({
      fields: "id,name,picture,tasks,access_token",
      limit: "100",
      access_token: "[redacted]",
    });
    expect(calls[1]!.query).toMatchObject({ after: "cursor-1", limit: "100" });
    expect(JSON.stringify(calls)).not.toContain("user-token");
  });

  it("mengambil after dari paging.next bila cursors.after tidak ada", async () => {
    const { client, calls } = createMockMetaClient(
      [
        {
          status: 200,
          body: {
            data: [{ id: "p-1", name: "Satu", tasks: ["CREATE_CONTENT"], access_token: "tok" }],
            paging: {
              next: "https://graph.facebook.com/v27.0/me/accounts?after=from-next&access_token=user-token",
            },
          },
        },
        { status: 200, body: { data: [] } },
      ],
      { graphVersion: "v27.0" },
    );
    const pages = await listManagedPages("user-token", client);
    expect(pages).toHaveLength(1);
    expect(calls[1]!.query.after).toBe("from-next");
  });

  it("listManagedPages meneruskan error token invalid yang bisa diklasifikasikan", async () => {
    const { client } = createMockMetaClient(META_ERROR_FIXTURES.auth, { graphVersion: "v27.0" });
    const error = await listManagedPages("token-invalid", client).catch((caught: unknown) => caught);
    expect(classifyMetaError(error)).toBe("AUTH");
  });

  it("getPageInfo memvalidasi token Halaman dan mengembalikan izin CREATE_CONTENT", async () => {
    const { client, calls } = createMockMetaClient(
      {
        status: 200,
        body: {
          id: "page-1",
          name: "Halaman Satu",
          tasks: ["CREATE_CONTENT", "MANAGE"],
          picture: { data: { url: "https://img.test/page-1.png" } },
        },
      },
      { graphVersion: "v27.0" },
    );

    const info = await getPageInfo({ pageId: "page-1", accessToken: "page-token-1" }, client);
    expect(info).toEqual({
      fbPageId: "page-1",
      name: "Halaman Satu",
      pictureUrl: "https://img.test/page-1.png",
      tasks: ["CREATE_CONTENT", "MANAGE"],
      canCreateContent: true,
    });
    expect(calls[0]!.url).toContain("/v27.0/page-1");
    expect(calls[0]!.query).toEqual({
      fields: "id,name,tasks,picture",
      access_token: "[redacted]",
    });
    await expect(getPageInfo({ pageId: "  ", accessToken: "x" }, client)).rejects.toThrow();
  });

  it("getPageInfo meneruskan error Graph API terklasifikasi", async () => {
    const { client } = createMockMetaClient(META_ERROR_FIXTURES.permanent, {
      graphVersion: "v27.0",
    });
    const error = await getPageInfo({ pageId: "page-1", accessToken: "x" }, client).catch(
      (caught: unknown) => caught,
    );
    expect(classifyMetaError(error)).toBe("PERMANENT");
  });
});

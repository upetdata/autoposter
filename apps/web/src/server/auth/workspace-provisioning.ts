import { DEFAULT_TIMEZONE, WORKSPACE_NAME_MAX_LENGTH } from "@autoposter/core";
import { getPrisma, type PrismaClient } from "@autoposter/db";

/**
 * Buat workspace pribadi + keanggotaan OWNER + preferensi notifikasi default
 * dalam satu transaksi. Rollback otomatis bila salah satu insert gagal.
 */
export async function provisionPersonalWorkspace(
  userId: string,
  userName: string,
  db: PrismaClient = getPrisma(),
) {
  const displayName = userName.trim() || "Pengguna";
  const workspaceName = `${displayName}'s Workspace`.slice(0, WORKSPACE_NAME_MAX_LENGTH);

  return db.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({
      data: {
        name: workspaceName,
        timezone: DEFAULT_TIMEZONE,
      },
    });

    await tx.workspaceMember.create({
      data: {
        workspaceId: workspace.id,
        userId,
        role: "OWNER",
      },
    });

    await tx.notificationPreference.create({
      data: { userId },
    });

    return workspace;
  });
}

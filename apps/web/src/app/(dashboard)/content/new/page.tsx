import { can } from "@autoposter/core";
import { NewContentForm } from "@/features/content/new-content-form";
import { requirePermission } from "@/server/auth/rbac";

export const dynamic = "force-dynamic";

export default async function NewContentPage() {
  const context = await requirePermission("content.create");
  return <NewContentForm canGenerate={can(context.membership.role, "ai.generate")} />;
}

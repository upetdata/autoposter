"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  CalendarDays,
  FileText,
  Globe,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { WorkspaceRole } from "@autoposter/core";
import { visibleNavItems, type DashboardNavIcon } from "@/features/dashboard/nav";
import { cn } from "@/lib/utils";

const ICONS: Record<DashboardNavIcon, LucideIcon> = {
  dashboard: LayoutDashboard,
  content: FileText,
  calendar: CalendarDays,
  pages: Globe,
  approvals: ShieldCheck,
  team: Users,
  notifications: Bell,
  settings: Settings,
};

function isActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === href || pathname.startsWith(`${href}/`);
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppSidebar({ role }: { role: WorkspaceRole }) {
  const pathname = usePathname() ?? "";
  const items = visibleNavItems(role);

  return (
    <aside className="border-b border-border bg-card lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:border-b-0 lg:border-r">
      <div className="hidden items-center px-5 py-5 lg:flex">
        <span className="text-sm font-semibold tracking-tight">AutoPoster FB</span>
      </div>
      <nav
        aria-label="Navigasi utama"
        className="flex gap-1 overflow-x-auto p-2 lg:flex-1 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:p-3"
      >
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.key}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon aria-hidden="true" className="size-4" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

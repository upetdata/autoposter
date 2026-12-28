"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ChevronDown, LogOut, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signOut } from "@/lib/auth-client";

export interface TopbarProps {
  workspaceName: string;
  user: { name: string; email: string };
  /** Slot untuk NotificationBell milik T-28. */
  notificationSlot?: ReactNode;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part[0] ?? "").join("");
  return (letters || "?").toUpperCase();
}

export function Topbar({ workspaceName, user, notificationSlot }: TopbarProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignOut() {
    setBusy(true);
    setError(null);
    try {
      await signOut();
      window.location.assign("/login");
    } catch {
      setError("Gagal keluar. Coba lagi.");
      setBusy(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-background/95 px-4 backdrop-blur sm:px-6">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">Workspace</p>
        <p className="truncate text-sm font-semibold">{workspaceName}</p>
      </div>
      <div className="flex items-center gap-1 sm:gap-2">
        <div data-slot="notification-bell" className="flex items-center">
          {notificationSlot}
        </div>
        <DropdownMenu
          onOpenChange={(open) => {
            if (!open) setError(null);
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-2"
              aria-label={`Menu akun ${user.name}`}
            >
              <span
                aria-hidden="true"
                className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
              >
                {initials(user.name)}
              </span>
              <span className="hidden max-w-32 truncate sm:inline">{user.name}</span>
              <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel className="font-normal">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted-foreground">{user.email}</p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings aria-hidden="true" className="mr-2 size-4" />
                Profil
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy}
              onSelect={(event) => {
                event.preventDefault();
                void handleSignOut();
              }}
            >
              <LogOut aria-hidden="true" className="mr-2 size-4" />
              {busy ? "Keluar..." : "Keluar"}
            </DropdownMenuItem>
            {error ? (
              <p role="alert" className="px-2 py-1.5 text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

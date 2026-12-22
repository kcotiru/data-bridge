"use client";

import { ArrowRightLeft, Database, FileUp, LayoutDashboard, Settings, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

const nav = [
  { label: "Dashboard", path: "dashboard", icon: LayoutDashboard },
  { label: "Datasets", path: "datasets", icon: Database },
  { label: "Imports", path: "imports", icon: FileUp },
  { label: "Members", path: "members", icon: Users },
  { label: "Settings", path: "settings", icon: Settings },
];

/** `orgId` is null only while `/profile` waits for `["me"]`; the items then render disabled. */
export function AppSidebar({ orgId }: { orgId: string | null }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-8 items-center gap-2 px-2 text-sm font-semibold">
          <ArrowRightLeft className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate group-data-[collapsible=icon]:hidden">DataBridge</span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main">
          <SidebarGroup>
            <SidebarMenu>
              {nav.map(({ label, path, icon: Icon }) => {
                const href = `/orgs/${orgId}/${path}`;
                // Dashboard matches exactly; the others by prefix, so /datasets/new keeps Datasets active.
                const active = orgId !== null && (path === "dashboard" ? pathname === href : pathname.startsWith(href));
                return (
                  <SidebarMenuItem key={path}>
                    <SidebarMenuButton
                      isActive={active}
                      // No tooltip while disabled: TooltipTrigger would drop `disabled` from the button.
                      tooltip={orgId === null ? undefined : label}
                      disabled={orgId === null}
                      // No prefetch: every page load fetched each of these routes twice in the background (perf review).
                      render={
                        orgId === null ? undefined : (
                          <Link href={href} prefetch={false} aria-current={active ? "page" : undefined} onClick={() => setOpenMobile(false)} />
                        )
                      }
                    >
                      <Icon aria-hidden="true" />
                      <span>{label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        </nav>
      </SidebarContent>
    </Sidebar>
  );
}

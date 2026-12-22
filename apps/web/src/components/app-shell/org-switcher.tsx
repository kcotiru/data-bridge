"use client";

import { Building2, Check, ChevronsUpDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { guardAction } from "@/components/unsaved-changes-guard";
import type { Me } from "@/lib/auth";
import { roles } from "@/lib/roles";
import { cn } from "@/lib/utils";

export function OrgSwitcher({ me, orgId }: { me: Me | undefined; orgId: string | null }) {
  const router = useRouter();
  const name = me?.memberships.find((m) => m.orgId === orgId)?.orgName;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={!name}
        aria-label={name ? `${name}, switch organization` : "Switch organization"}
        render={<Button variant="ghost" className="h-11 min-w-0 flex-1 justify-start gap-2 px-2 md:h-9 md:flex-none" />}
      >
        <Building2 aria-hidden="true" />
        {name ? (
          <span className="truncate md:max-w-64" title={name}>
            {name}
          </span>
        ) : (
          <Skeleton className="h-4 w-32" />
        )}
        <ChevronsUpDown className="text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto max-w-80 min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Organizations</DropdownMenuLabel>
          {me?.memberships.map((m) => {
            const current = m.orgId === orgId;
            return (
              <DropdownMenuItem
                key={m.orgId}
                aria-current={current ? "true" : undefined}
                onClick={() => !current && guardAction(() => router.push(`/orgs/${m.orgId}/dashboard`))}
              >
                <Check className={cn(!current && "invisible")} aria-hidden="true" />
                <span className="truncate" title={m.orgName}>
                  {m.orgName}
                </span>
                <span className="ml-auto pl-3 text-muted-foreground">{roles[m.role].label}</span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

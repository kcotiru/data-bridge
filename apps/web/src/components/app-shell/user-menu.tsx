"use client";

import { LogOut, User } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { guardAction } from "@/components/unsaved-changes-guard";
import { useLogout, type User as AuthUser } from "@/lib/auth";

/** "Jane Doe" gives "JD"; with no usable name, the email's first letter. */
function initials({ name, email }: AuthUser) {
  const fromName = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("");
  return (fromName || email[0] || "?").toUpperCase();
}

export function UserMenu({ user }: { user: AuthUser | undefined }) {
  const router = useRouter();
  const logout = useLogout();
  if (!user) {
    return (
      <div className="flex size-11 items-center justify-center md:size-9">
        <Skeleton className="size-8 rounded-full" />
      </div>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${initials(user)}, account menu`}
        render={<Button variant="ghost" size="icon" className="size-11 rounded-full md:size-9" />}
      >
        <Avatar>
          <AvatarFallback>{initials(user)}</AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col text-sm font-normal">
            <span className="truncate font-medium text-foreground">{user.name}</span>
            <span className="truncate text-muted-foreground">{user.email}</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href="/profile" />}>
          <User aria-hidden="true" />
          Profile
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            guardAction(() =>
              logout.mutate(undefined, {
                onSuccess: () => router.replace("/login"),
                // The only error toast in the product: the menu has closed, so there is no inline place for it.
                onError: () => toast.error("Couldn't log out. Check your connection and try again."),
              }),
            )
          }
        >
          <LogOut aria-hidden="true" />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

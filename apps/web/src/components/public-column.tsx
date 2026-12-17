import { ArrowRightLeft } from "lucide-react";
import Link from "next/link";
import { Card } from "@/components/ui/card";

/** The logged-out column (auth, invite, `/`): product mark, then one narrow card. */
export function PublicColumn({ children, busy }: { children: React.ReactNode; busy?: boolean }) {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 p-4 md:p-6">
      <Link
        href="/"
        className="flex items-center gap-2 rounded-sm text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ArrowRightLeft className="size-4" aria-hidden="true" />
        DataBridge
      </Link>
      <Card className="w-full max-w-sm" aria-busy={busy || undefined}>
        {children}
      </Card>
    </main>
  );
}

export const pageTitle = "text-2xl font-semibold tracking-tight";
/** Full width, 44 px below md (brief section 9 touch targets). */
export const authButton = "h-11 w-full md:h-8";
export const textLink =
  "rounded-sm text-foreground underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

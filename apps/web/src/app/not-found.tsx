import Link from "next/link";
import { authButton, pageTitle, PublicColumn } from "@/components/public-column";
import { buttonVariants } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// Also covers cross-tenant 404s: the org layout renders this when GET /api/orgs/:orgId is 404.
export default function NotFound() {
  return (
    <PublicColumn>
      <CardHeader>
        <h1 className={pageTitle}>Page not found</h1>
        <CardDescription>It may have been deleted, or you may not have access to it.</CardDescription>
      </CardHeader>
      <CardContent>
        <Link href="/" className={cn(buttonVariants(), authButton)}>
          Go to dashboard
        </Link>
      </CardContent>
    </PublicColumn>
  );
}

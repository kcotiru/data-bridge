import { cookies } from "next/headers";
import { OrgShell } from "@/components/app-shell/org-shell";

export default async function OrgLayout({ children, params }: LayoutProps<"/orgs/[orgId]">) {
  const [{ orgId }, jar] = await Promise.all([params, cookies()]);
  return (
    <OrgShell orgId={orgId} defaultOpen={jar.get("sidebar_state")?.value !== "false"}>
      {children}
    </OrgShell>
  );
}

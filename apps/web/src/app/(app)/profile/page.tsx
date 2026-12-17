import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell/app-shell";
import { ProfileForms } from "./profile-forms";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const jar = await cookies();
  return (
    <AppShell defaultOpen={jar.get("sidebar_state")?.value !== "false"}>
      <ProfileForms />
    </AppShell>
  );
}

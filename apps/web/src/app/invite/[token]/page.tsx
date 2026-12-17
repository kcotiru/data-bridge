import type { Metadata } from "next";
import { InviteCard } from "./invite-card";

// Never the org name or email in the title: titles leak into history and tab sync.
export const metadata: Metadata = { title: "Invitation", robots: { index: false } };

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  return <InviteCard token={token} />;
}

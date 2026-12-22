import { HydrationBoundary } from "@tanstack/react-query";
import { apiPath } from "@/lib/api";
import { prefetch } from "@/lib/prefetch";
import { ImportView } from "./import-view";

/** The first poll comes with the HTML (the progress card paints without waiting for hydration). */
export default async function ImportPage({ params }: PageProps<"/orgs/[orgId]/imports/[importId]">) {
  const { orgId, importId } = await params;
  // importKey() in use-import.ts; not imported, that module holds client hooks.
  const state = await prefetch(["import", orgId, importId], () => apiPath`/orgs/${orgId}/imports/${importId}`);
  return (
    <HydrationBoundary state={state}>
      <ImportView orgId={orgId} importId={importId} />
    </HydrationBoundary>
  );
}

"use client";

import { useParams } from "next/navigation";
import { ImportSkeleton } from "./import-view";

/** Client navigation shows the skeleton at once while the page's server fetch runs (loading UI gets no params). */
export default function Loading() {
  const { orgId } = useParams<{ orgId: string }>();
  return <ImportSkeleton orgId={orgId} />;
}

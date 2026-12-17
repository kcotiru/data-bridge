"use client";

import { use } from "react";
import { ImportWizard } from "@/components/import-wizard/wizard";

export default function NewImportPage({ params }: PageProps<"/orgs/[orgId]/imports/new">) {
  const { orgId } = use(params);
  return <ImportWizard orgId={orgId} />;
}

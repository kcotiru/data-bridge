"use client";

import { useQueryClient } from "@tanstack/react-query";
import { use, useRef, useState } from "react";
import { InvitationsTable } from "@/components/members/invitations-table";
import { InviteDialog } from "@/components/members/invite-dialog";
import { MembersTable } from "@/components/members/members-table";
import { LoadError, SkeletonRows, TableFrame } from "@/components/members/parts";
import { pageTitle } from "@/components/public-column";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table } from "@/components/ui/table";
import { useMe, useOrg } from "@/lib/auth";
import { canInvite } from "@/lib/roles";

export default function MembersPage({ params }: PageProps<"/orgs/[orgId]/members">) {
  const { orgId } = use(params);
  const queryClient = useQueryClient();
  const org = useOrg(orgId, { refetchOnMount: false });
  const me = useMe();
  const inviteRef = useRef<HTMLButtonElement>(null);
  const [inviting, setInviting] = useState(false);

  if (org.isError) {
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <h1 className={pageTitle}>Members</h1>
        <LoadError
          title="Couldn't load members"
          retrying={org.isFetching}
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ["org", orgId] })}
        />
      </div>
    );
  }

  if (!org.data || !me.data) {
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6" aria-busy="true">
        <div className="flex flex-col gap-1">
          <h1 className={pageTitle}>Members</h1>
          <Skeleton className="h-5 w-72 max-w-full" />
        </div>
        <TableFrame busy>
          <Table>
            <SkeletonRows rows={5} columns={4} />
          </Table>
        </TableFrame>
      </div>
    );
  }

  const { name, role } = org.data;
  const inviter = canInvite(role);
  const openInvite = () => setInviting(true);

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <title>{`Members - ${name} - DataBridge`}</title>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className={pageTitle}>Members</h1>
          <p className="text-sm text-muted-foreground wrap-anywhere">
            {inviter ? `People in ${name} and the invitations waiting to be accepted.` : `People in ${name}.`}
          </p>
        </div>
        {inviter && (
          <Button ref={inviteRef} className="h-11 w-full md:h-8 md:w-auto" onClick={openInvite}>
            Invite member
          </Button>
        )}
      </div>
      <MembersTable orgId={orgId} orgName={name} viewer={{ userId: me.data.user.id, role }} />
      {inviter && (
        <>
          <InvitationsTable orgId={orgId} orgName={name} viewerRole={role} onInvite={openInvite} />
          <InviteDialog
            orgId={orgId}
            orgName={name}
            viewerRole={role}
            open={inviting}
            onOpenChange={setInviting}
            finalFocus={inviteRef}
          />
        </>
      )}
    </div>
  );
}

"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, MailPlus, MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, apiPath, errorCopy, isApiError } from "@/lib/api";
import { canRevoke, type Role } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { formatDateTime, type InvitationStatus, InvitationStatusBadge, LoadError, RoleBadge, SkeletonRows, TableFrame } from "./parts";

export type Invitation = {
  id: string;
  email: string;
  role: Role;
  status: InvitationStatus;
  createdAt: string;
  expiresAt: string;
  invitedBy: { id: string; name: string };
};

/** Only rendered for owners and admins (canInvite); Members never call the API. */
export function InvitationsTable({ orgId, orgName, viewerRole, onInvite }: {
  orgId: string;
  orgName: string;
  viewerRole: Role;
  onInvite: () => void;
}) {
  const queryClient = useQueryClient();
  const invitations = useQuery({
    queryKey: ["invitations", orgId],
    queryFn: () => api<Invitation[]>(apiPath`/orgs/${orgId}/invitations`),
  });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [revoke, setRevoke] = useState<{ invite?: Invitation; open: boolean; done?: boolean }>({ open: false });

  // A 403 means our role changed meanwhile: refetching the org hides this section.
  const forbidden = isApiError(invitations.error, 403);
  useEffect(() => {
    if (forbidden) void queryClient.invalidateQueries({ queryKey: ["org", orgId] });
  }, [forbidden, orgId, queryClient]);

  const revokeInvite = useMutation({
    mutationFn: (invite: Invitation) => api<void>(apiPath`/orgs/${orgId}/invitations/${invite.id}`, { method: "DELETE" }),
    onSuccess: (_, invite) => {
      setRevoke({ invite, open: false, done: true });
      void queryClient.invalidateQueries({ queryKey: ["invitations", orgId] });
      toast.success("Invitation revoked");
    },
    onError: (err) => {
      if (isApiError(err, 404)) {
        // It may have been accepted: both lists can be stale.
        void queryClient.invalidateQueries({ queryKey: ["invitations", orgId] });
        void queryClient.invalidateQueries({ queryKey: ["members", orgId] });
      }
      if (isApiError(err, 403)) void queryClient.invalidateQueries({ queryKey: ["org", orgId] });
    },
  });

  if (forbidden) return null;

  const list = invitations.data;
  const ownerInviteHidden = viewerRole === "ADMIN" && list?.some((i) => i.role === "OWNER");

  let content: React.ReactNode;
  if (invitations.isError) {
    content = (
      <LoadError title="Couldn't load invitations" retrying={invitations.isFetching} onRetry={() => void invitations.refetch()} />
    );
  } else if (list && list.length === 0) {
    content = (
      <Empty className="border py-8">
        <EmptyHeader>
          <EmptyMedia variant="icon" className="text-muted-foreground">
            <MailPlus aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle className="text-base font-semibold">No pending invitations</EmptyTitle>
          <EmptyDescription>Invite people by creating a link and sharing it with them.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onInvite}>
            Invite member
          </Button>
        </EmptyContent>
      </Empty>
    );
  } else {
    content = (
      <TableFrame busy={invitations.isFetching} dim={invitations.isFetching && !invitations.isPending}>
        <Table>
          <caption className="sr-only">Pending invitations for {orgName}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Invited by</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          {!list ? (
            <SkeletonRows rows={3} columns={7} />
          ) : (
            <TableBody>
              {list.map((i) => (
                <TableRow key={i.id} className="*:py-3 md:h-12 md:*:py-2">
                  <TableCell>
                    <div className="max-w-80 min-w-56 truncate font-medium" title={i.email}>
                      {i.email}
                    </div>
                  </TableCell>
                  <TableCell>
                    <RoleBadge role={i.role} />
                  </TableCell>
                  <TableCell>
                    <InvitationStatusBadge status={i.status} />
                  </TableCell>
                  <TableCell>
                    <div className="max-w-56 min-w-40 truncate" title={i.invitedBy.name}>
                      {i.invitedBy.name}
                    </div>
                  </TableCell>
                  <TableCell className="tabular-nums">{formatDateTime(i.createdAt)}</TableCell>
                  <TableCell className={cn("tabular-nums", i.status === "EXPIRED" && "text-muted-foreground")}>
                    {formatDateTime(i.expiresAt)}
                  </TableCell>
                  <TableCell className="w-12">
                    {canRevoke(viewerRole, i.role) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              id={`revoke-${i.id}`}
                              variant="ghost"
                              size="icon"
                              className="size-11 md:size-8"
                              aria-label={`Actions for invitation to ${i.email}`}
                            />
                          }
                        >
                          <MoreHorizontal aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-auto">
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => {
                              revokeInvite.reset();
                              setRevoke({ invite: i, open: true });
                            }}
                          >
                            <Ban aria-hidden="true" />
                            Revoke invitation
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          )}
        </Table>
      </TableFrame>
    );
  }

  return (
    <section aria-labelledby="invitations-title" className="flex flex-col gap-3">
      <div>
        <h2 id="invitations-title" ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
          Pending invitations
        </h2>
        <p className="text-sm text-muted-foreground">
          Links are shown once. If someone lost theirs, revoke it and create a new one.
        </p>
        {ownerInviteHidden && (
          <p className="text-sm text-muted-foreground">Only owners can revoke an owner invitation.</p>
        )}
      </div>
      {content}
      {/* The API caps the list at 200, like datasets. */}
      {list?.length === 200 && <p className="text-sm text-muted-foreground">Showing the first 200 invitations, oldest first.</p>}
      <ConfirmDialog
        open={revoke.open}
        onOpenChange={(open) => setRevoke((r) => ({ ...r, open }))}
        title={`Revoke the invitation for ${revoke.invite?.email}?`}
        description="The link stops working right away. You can create a new invitation later."
        confirmLabel="Revoke invitation"
        busyLabel="Revoking..."
        busy={revokeInvite.isPending}
        error={
          revokeInvite.isError
            ? isApiError(revokeInvite.error, 404)
              ? "This invitation was already used or revoked."
              : errorCopy(revokeInvite.error)
            : null
        }
        confirmDisabled={isApiError(revokeInvite.error, 404) || isApiError(revokeInvite.error, 403)}
        onConfirm={() => revokeInvite.mutate(revoke.invite!)}
        // Back to the row's actions button, or to the heading when the row is gone (revoked, or a 404).
        finalFocus={() =>
          revoke.done || isApiError(revokeInvite.error, 404)
            ? headingRef.current
            : document.getElementById(`revoke-${revoke.invite?.id}`)
        }
      />
    </section>
  );
}

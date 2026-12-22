"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, UserMinus } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, ApiError, apiPath, errorCopy, isApiError } from "@/lib/api";
import { type Member, useMembers } from "@/lib/auth";
import { canInvite, canManage, grantableRoles, type Role, roles } from "@/lib/roles";
import { formatDate, LoadError, RoleBadge, SkeletonRows, TableFrame } from "./parts";

const memberErrorCopy = (err: unknown, name: string) =>
  isApiError(err, 409, "LAST_OWNER")
    ? "An organization must keep at least one owner. Make someone else an owner first."
    : isApiError(err, 404)
      ? `${name} is no longer a member.`
      : errorCopy(err);

export function MembersTable({ orgId, orgName, viewer }: {
  orgId: string;
  orgName: string;
  viewer: { userId: string; role: Role };
}) {
  const queryClient = useQueryClient();
  const members = useMembers(orgId);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState<string | null>(null);
  // Dialog targets outlive `open`, so the text stays put during the close transition.
  const [promote, setPromote] = useState<{ member?: Member; open: boolean }>({ open: false });
  const [remove, setRemove] = useState<{ member?: Member; open: boolean; done?: boolean }>({ open: false });

  // A 403, 404 or 409 means our copy of the list (or our role) is stale.
  const refetchAfter = (err: unknown) => {
    if (!(err instanceof ApiError) || ![403, 404, 409].includes(err.status)) return;
    void queryClient.invalidateQueries({ queryKey: ["members", orgId] });
    if (err.status === 403) void queryClient.invalidateQueries({ queryKey: ["org", orgId] });
  };

  const changeRole = useMutation({
    mutationFn: ({ member, role }: { member: Member; role: Role }) =>
      api<Member>(apiPath`/orgs/${orgId}/members/${member.userId}`, { method: "PATCH", body: JSON.stringify({ role }) }),
    onSuccess: (updated, { member }) => {
      queryClient.setQueryData<Member[]>(["members", orgId], (old) => old?.map((m) => (m.userId === updated.userId ? updated : m)));
      void queryClient.invalidateQueries({ queryKey: ["members", orgId] });
      setError(null);
      toast.success(`${member.name} is now ${roles[updated.role].article} ${roles[updated.role].label}`);
    },
    onError: (err, { member }) => {
      setError(memberErrorCopy(err, member.name));
      refetchAfter(err);
    },
  });

  const removeMember = useMutation({
    mutationFn: (member: Member) => api<void>(apiPath`/orgs/${orgId}/members/${member.userId}`, { method: "DELETE" }),
    onSuccess: (_, member) => {
      setRemove({ member, open: false, done: true });
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["members", orgId] });
      toast.success(`${member.name} removed`);
    },
    onError: refetchAfter,
  });

  const onRoleChange = (member: Member, role: Role) => {
    if (role === member.role) return;
    // Owner is not optimistic: the select keeps the old value until "Make owner" succeeds.
    if (role === "OWNER") setPromote({ member, open: true });
    else changeRole.mutate({ member, role });
  };

  const manager = canInvite(viewer.role);
  const grantable = grantableRoles(viewer.role);
  const roleItems = grantable.map((r) => ({ value: r, label: roles[r].label }));
  const inFlight = changeRole.isPending ? changeRole.variables : undefined;

  return (
    <section aria-labelledby="members-title" className="flex flex-col gap-3">
      <div>
        <h2 id="members-title" ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
          Current members
        </h2>
        {viewer.role === "ADMIN" && (
          <p className="text-sm text-muted-foreground">Only owners can change or remove an owner.</p>
        )}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {members.isError ? (
        <LoadError title="Couldn't load members" retrying={members.isFetching} onRetry={() => void members.refetch()} />
      ) : (
        <TableFrame
          busy={members.isFetching}
          dim={members.isFetching && !members.isPending}
          scrollLabel={manager ? undefined : "Members table"}
        >
          <Table>
            <caption className="sr-only">Members of {orgName}</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Joined</TableHead>
                {manager && (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            {members.isPending ? (
              <SkeletonRows rows={5} columns={manager ? 5 : 4} />
            ) : (
              <TableBody>
                {members.data.map((m) => {
                  const self = m.userId === viewer.userId;
                  const manageable = canManage(viewer.role, m.role, self);
                  const busy = inFlight?.member.userId === m.userId;
                  const shown = busy && inFlight.role !== "OWNER" ? inFlight.role : m.role;
                  return (
                    <TableRow key={m.userId} className="*:py-3 md:h-12 md:*:py-2">
                      <TableCell>
                        <div className="flex max-w-72 min-w-48 items-center gap-2">
                          <span className="truncate font-medium" title={m.name}>
                            {m.name}
                          </span>
                          {self && <Badge variant="secondary">You</Badge>}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="max-w-80 min-w-56 truncate text-muted-foreground" title={m.email}>
                          {m.email}
                        </div>
                      </TableCell>
                      <TableCell aria-busy={busy || undefined}>
                        {manageable ? (
                          <Select
                            value={shown}
                            items={roleItems}
                            // readOnly, not disabled: a keyboard pick returns focus to this trigger, and a
                            // native-disabled trigger would drop it to <body> while the PATCH runs.
                            readOnly={changeRole.isPending}
                            onValueChange={(role) => role && onRoleChange(m, role)}
                          >
                            <SelectTrigger
                              id={`role-${m.userId}`}
                              aria-label={`Role for ${m.name}`}
                              className="w-32 data-readonly:opacity-50 data-readonly:focus-visible:ring-ring data-[size=default]:h-11 md:data-[size=default]:h-8"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {roleItems.map((r) => (
                                <SelectItem key={r.value} value={r.value}>
                                  {r.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <RoleBadge role={m.role} />
                        )}
                      </TableCell>
                      <TableCell className="tabular-nums">{formatDate(m.joinedAt)}</TableCell>
                      {manager && (
                        <TableCell className="w-12">
                          {manageable && (
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button
                                    id={`actions-${m.userId}`}
                                    variant="ghost"
                                    size="icon"
                                    className="size-11 md:size-8"
                                    aria-label={`Actions for ${m.name}`}
                                  />
                                }
                              >
                                <MoreHorizontal aria-hidden="true" />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-auto">
                                <DropdownMenuItem
                                  variant="destructive"
                                  onClick={() => {
                                    removeMember.reset();
                                    setRemove({ member: m, open: true });
                                  }}
                                >
                                  <UserMinus aria-hidden="true" />
                                  Remove member
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            )}
          </Table>
        </TableFrame>
      )}
      {/* The API caps the list at 200, like datasets. */}
      {members.data?.length === 200 && <p className="text-sm text-muted-foreground">Showing the first 200 members by join date.</p>}

      <ConfirmDialog
        open={promote.open}
        onOpenChange={(open) => setPromote((p) => ({ ...p, open }))}
        title={`Make ${promote.member?.name} an owner?`}
        description="Owners can rename the organization, manage every member and invite other owners."
        confirmLabel="Make owner"
        busyLabel="Making owner..."
        variant="default"
        busy={changeRole.isPending && inFlight?.role === "OWNER"}
        // Opened from a select option, which is gone by now: back to that row's select.
        finalFocus={() => document.getElementById(`role-${promote.member?.userId}`)}
        onConfirm={() =>
          changeRole.mutate(
            { member: promote.member!, role: "OWNER" },
            { onSettled: () => setPromote((p) => ({ ...p, open: false })) },
          )
        }
      />
      <ConfirmDialog
        open={remove.open}
        onOpenChange={(open) => setRemove((r) => ({ ...r, open }))}
        title={`Remove ${remove.member?.name}?`}
        description={`They'll lose access to ${orgName} right away. Imports they started stay in the organization.`}
        confirmLabel="Remove member"
        busyLabel="Removing..."
        busy={removeMember.isPending}
        error={removeMember.isError ? memberErrorCopy(removeMember.error, remove.member!.name) : null}
        confirmDisabled={isApiError(removeMember.error, 409) || isApiError(removeMember.error, 403)}
        onConfirm={() => removeMember.mutate(remove.member!)}
        // Opened from a menu item: back to the row's actions button, or to the section heading when the
        // row is gone (removed, or a 404).
        finalFocus={() =>
          remove.done || isApiError(removeMember.error, 404)
            ? headingRef.current
            : document.getElementById(`actions-${remove.member?.userId}`)
        }
      />
    </section>
  );
}

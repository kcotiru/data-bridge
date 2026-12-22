"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiPath, isApiError } from "./api";
import type { Role } from "./roles";

export type User = { id: string; email: string; name: string };
export type Membership = { orgId: string; orgName: string; role: Role };
export type Me = { user: User; memberships: Membership[]; lastOrgId: string | null };

/** `["me"]`. Pages that render their own logged-out state pass `redirectOn401: false`. */
export function useMe({ redirectOn401 = true } = {}) {
  return useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/auth/me", { redirectOn401 }) });
}

export type InvitePreview =
  | { status: "PENDING"; orgName: string; role: Role; email: string }
  | { status: "ACCEPTED" | "REVOKED" | "EXPIRED" };

/** `["invite", token]`: the public, read-only preview. Never accepts anything. */
export function useInvite(token: string | null) {
  return useQuery({
    queryKey: ["invite", token],
    queryFn: () => api<InvitePreview>(apiPath`/invitations/${token!}`, { redirectOn401: false }),
    enabled: token !== null,
  });
}

export type Org = { id: string; name: string; role: Role };

/**
 * `["org", orgId]`. The API also stores it as the user's lastOrgId, so only call it for the route's org.
 * The default 30 s staleTime: switching back to an org refetches (and records it again server-side) once
 * the copy is 30 s old; the cached `["me"]` follows, so `/` and /profile use the org the user is in now.
 * Pages under the org layout pass `refetchOnMount: false`: they read the layout's copy and add no GET of their own.
 */
export function useOrg(orgId: string, { refetchOnMount = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["org", orgId],
    queryFn: async () => {
      const org = await api<Org>(apiPath`/orgs/${orgId}`);
      queryClient.setQueryData<Me>(["me"], (old) => old && { ...old, lastOrgId: orgId });
      return org;
    },
    refetchOnMount,
  });
}

export type Member = { userId: string; name: string; email: string; role: Role; joinedAt: string };

/** `["members", orgId]`: every role may list members. Settings reads it only for owners (last-owner check). */
export function useMembers(orgId: string, enabled = true) {
  return useQuery({
    queryKey: ["members", orgId],
    queryFn: () => api<Member[]>(apiPath`/orgs/${orgId}/members`),
    enabled,
  });
}

/** The org to open after login: lastOrgId while still a member, else the oldest membership. */
export function homeOrgId(me: Me): string | null {
  const ids = me.memberships.map((m) => m.orgId);
  return me.lastOrgId && ids.includes(me.lastOrgId) ? me.lastOrgId : (ids[0] ?? null);
}

/** Invite tokens are url-safe base64. Anything else is an invalid link and never reaches the API. */
export function validInviteToken(token: string | null | undefined): string | null {
  return token && /^[A-Za-z0-9_-]+$/.test(token) ? token : null;
}

export function inviteTokenFrom(next: string | null): string | null {
  return validInviteToken(next?.match(/^\/invite\/([^/]+)$/)?.[1]);
}

/** Set by an accept error; it wins over the cached preview. */
export type InviteOverride = "gone" | "member" | "invalid";
export type InviteState =
  | "loading"
  | "previewError"
  | "loggedOut"
  | "ready"
  | "mismatch"
  | "EXPIRED"
  | "REVOKED"
  | "ACCEPTED"
  | InviteOverride;
type QueryLike<T> = { isPending: boolean; isError: boolean; error: unknown; data?: T };

/** The invite page's state table (brief section 4). `invite` is null when the token is invalid. */
export function pickInviteState(
  invite: QueryLike<InvitePreview> | null,
  me: QueryLike<Me>,
  override: InviteOverride | null,
): InviteState {
  // `me` decides the link under every state (dashboard or log in), so it loads first.
  if (me.isPending) return "loading";
  if (!invite) return "invalid";
  if (invite.isPending) return "loading";
  if (override) return override;
  if (invite.isError || !invite.data) return isApiError(invite.error, 404) ? "invalid" : "previewError";
  if (invite.data.status !== "PENDING") return invite.data.status;
  // A 401 is the logged-out case; any other failure shows it too, with a "reload" hint. isError, not
  // just !data: after a failed refetch TanStack Query keeps the last good data (Accept 401, me 401).
  if (me.isError || !me.data) return "loggedOut";
  return me.data.user.email === invite.data.email ? "ready" : "mismatch";
}

/** POST /auth/logout, then drop every cached query. The caller decides where to go next. */
export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/auth/logout", { method: "POST", redirectOn401: false }),
    onSuccess: () => queryClient.clear(),
  });
}

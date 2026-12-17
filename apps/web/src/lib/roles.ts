export type Role = "OWNER" | "ADMIN" | "MEMBER";

/** The single source for role copy (design-system section 6). */
export const roles: Record<Role, { label: string; article: string; description: string }> = {
  OWNER: { label: "Owner", article: "an", description: "Full access, including renaming the organization and managing owners." },
  ADMIN: { label: "Admin", article: "an", description: "Can also manage datasets, members and invitations." },
  MEMBER: { label: "Member", article: "a", description: "Can view everything and run imports." },
};

// Permission mirrors of spec section 8. The API stays the authority; these only decide what the UI shows.
export const canRename = (role: Role) => role === "OWNER";
export const canInvite = (role: Role) => role === "OWNER" || role === "ADMIN";
/** Create dataset, the Schema tab form and Delete dataset. Hidden, not disabled, for Members. */
export const canManageDatasets = (role: Role) => role === "OWNER" || role === "ADMIN";
export const grantableRoles = (actor: Role): Role[] =>
  actor === "OWNER" ? ["OWNER", "ADMIN", "MEMBER"] : actor === "ADMIN" ? ["ADMIN", "MEMBER"] : [];
/** Role select and remove on a members row. Never your own row: leaving is in Settings. */
export const canManage = (actor: Role, target: Role, self: boolean) =>
  !self && (actor === "OWNER" || (actor === "ADMIN" && target !== "OWNER"));
export const canRevoke = (actor: Role, invite: Role) => actor === "OWNER" || (actor === "ADMIN" && invite !== "OWNER");
export const isLastOwner = (role: Role, members: { role: Role }[]) =>
  role === "OWNER" && members.filter((m) => m.role === "OWNER").length === 1;

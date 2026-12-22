import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, Role } from "../generated/prisma/client";
import { PrismaService } from "../prisma.service";
import type { OrgContext } from "./roles.decorator";

// Spec section 8 RBAC matrix for changing a role (newRole given) or removing a member (newRole omitted).
// OWNER: anyone. ADMIN: only MEMBER/ADMIN targets and never grants OWNER. MEMBER: nobody (leaving is
// handled by the caller). The last-OWNER rule is separate (needs the DB).
export function assertCanManage(actor: Role, targetRole: Role, newRole?: Role) {
  const ok = actor === "OWNER" || (actor === "ADMIN" && targetRole !== "OWNER" && newRole !== "OWNER");
  if (!ok) throw forbidden();
}

const forbidden = () => new ForbiddenException({ code: "FORBIDDEN", message: "Your role does not allow this action" });

const memberSelect = {
  userId: true,
  role: true,
  createdAt: true,
  user: { select: { name: true, email: true } },
} as const;

type MemberRow = Prisma.MembershipGetPayload<{ select: typeof memberSelect }>;
const toMember = (m: MemberRow) => ({
  userId: m.userId,
  name: m.user.name,
  email: m.user.email,
  role: m.role,
  joinedAt: m.createdAt,
});

@Injectable()
export class OrgsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string, org: OrgContext) {
    const { lastOrg } = await this.prisma.user.update({
      where: { id: userId },
      data: { lastOrgId: org.orgId },
      select: { lastOrg: { select: { id: true, name: true } } },
    });
    return { ...lastOrg!, role: org.role };
  }

  async rename(org: OrgContext, name: string) {
    const o = await this.prisma.organization.update({ where: { id: org.orgId }, data: { name }, select: { id: true, name: true } });
    return { ...o, role: org.role };
  }

  // ponytail: first 200 members by join date, no paging (like datasets: the client reads length 200 as capped).
  // Add cursor paging if orgs grow large.
  async members(org: OrgContext) {
    const rows = await this.prisma.membership.findMany({
      where: { orgId: org.orgId },
      select: memberSelect,
      orderBy: { createdAt: "asc" },
      take: 200,
    });
    return rows.map(toMember);
  }

  async changeRole(actorId: string, org: OrgContext, targetId: string, role: Role) {
    if (org.role === "MEMBER") throw forbidden(); // MEMBERs manage nobody; fail before the lock
    return this.inOrgLock(org.orgId, async (tx) => {
      const actor = await this.findMember(tx, org.orgId, actorId);
      const target = await this.findMember(tx, org.orgId, targetId);
      assertCanManage(actor.role, target.role, role);
      if (target.role === "OWNER" && role !== "OWNER") await this.assertNotLastOwner(tx, org.orgId);
      const m = await tx.membership.update({
        where: { userId_orgId: { userId: targetId, orgId: org.orgId } },
        data: { role },
        select: memberSelect,
      });
      await tx.auditEvent.create({
        data: { orgId: org.orgId, actorId, action: "member.role_changed", targetType: "member", targetId, meta: { oldRole: target.role, newRole: role } },
      });
      return toMember(m);
    });
  }

  // Self-removal is "leave" and is open to every role, subject to the last-OWNER rule.
  // Roles are re-read under the lock: org.role from the guard may be stale by then.
  async remove(actorId: string, org: OrgContext, targetId: string) {
    const self = targetId === actorId;
    if (!self && org.role === "MEMBER") throw forbidden(); // fail before the lock
    await this.inOrgLock(org.orgId, async (tx) => {
      const actor = await this.findMember(tx, org.orgId, actorId);
      const target = self ? actor : await this.findMember(tx, org.orgId, targetId);
      if (!self) assertCanManage(actor.role, target.role);
      if (target.role === "OWNER") await this.assertNotLastOwner(tx, org.orgId);
      await tx.membership.delete({ where: { userId_orgId: { userId: targetId, orgId: org.orgId } } });
      await tx.user.updateMany({ where: { id: targetId, lastOrgId: org.orgId }, data: { lastOrgId: null } });
      await tx.auditEvent.create({
        data: { orgId: org.orgId, actorId, action: "member.removed", targetType: "member", targetId, meta: { role: target.role } },
      });
    });
  }

  // Serialises role changes and removals per org, so the last-OWNER count and the actor's role are
  // current. NO KEY UPDATE does not block FK checks (FOR KEY SHARE) from other writes to the org.
  private inOrgLock<T>(orgId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Organization" WHERE id = ${orgId} FOR NO KEY UPDATE`;
      return fn(tx);
    });
  }

  private async findMember(tx: Prisma.TransactionClient, orgId: string, userId: string) {
    const m = await tx.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: { role: true } });
    if (!m) throw new NotFoundException({ code: "NOT_FOUND", message: "Member not found" });
    return m;
  }

  private async assertNotLastOwner(tx: Prisma.TransactionClient, orgId: string) {
    if ((await tx.membership.count({ where: { orgId, role: "OWNER" } })) <= 1) {
      throw new ConflictException({ code: "LAST_OWNER", message: "An organization must keep at least one owner" });
    }
  }
}

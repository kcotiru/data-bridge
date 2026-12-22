import { ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException } from "@nestjs/common";
import { hashToken, newSessionToken } from "../auth/auth.service";
import type { AuthUser } from "../auth/decorators";
import { config } from "../config";
import { Prisma, type InvitationStatus, type Role } from "../generated/prisma/client";
import type { OrgContext } from "../orgs/roles.decorator";
import { PrismaService } from "../prisma.service";

const DAY_MS = 24 * 60 * 60 * 1000;

const forbidden = () => new ForbiddenException({ code: "FORBIDDEN", message: "Your role does not allow this action" });
const notFound = () => new NotFoundException({ code: "NOT_FOUND", message: "Invitation not found" });
const unavailable = () =>
  new GoneException({ code: "INVITE_UNAVAILABLE", message: "This invitation has already been used, revoked or has expired" });
const alreadyMember = () => new ConflictException({ code: "ALREADY_MEMBER", message: "This person is already a member" });

const inviteSelect = { id: true, email: true, role: true, status: true, createdAt: true, expiresAt: true } as const;
// newSessionToken() output: 32 bytes as base64url. Anything else cannot exist, so 404 without a lookup.
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

// An inviter may grant MEMBER/ADMIN as OWNER or ADMIN, and OWNER only as OWNER (spec RBAC matrix).
const canGrant = (actor: Role | undefined, role: Role) =>
  actor === "OWNER" || (actor === "ADMIN" && role !== "OWNER");

// EXPIRED is computed, never stored: a PENDING row past expiresAt.
const shownStatus = (i: { status: InvitationStatus; expiresAt: Date }) =>
  i.status === "PENDING" && i.expiresAt <= new Date() ? "EXPIRED" : i.status;

// Emails arrive trimmed and lowercased by the request schema (invitations.controller.ts); the DB
// CHECK rejects anything else. User.email is stored lowercase too.
@Injectable()
export class InvitationsService {
  constructor(private readonly prisma: PrismaService) {}

  // Runs under the org row lock (same as OrgsService) so the actor's role is current and the
  // member/pending checks cannot race another create. The partial unique index is the backstop.
  async create(actorId: string, org: OrgContext, email: string, role: Role) {
    const token = newSessionToken();
    const invitation = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Organization" WHERE id = ${org.orgId} FOR NO KEY UPDATE`;
      const actor = await tx.membership.findUnique({
        where: { userId_orgId: { userId: actorId, orgId: org.orgId } },
        select: { role: true },
      });
      if (!actor) throw new NotFoundException({ code: "NOT_FOUND", message: "Organization not found" });
      if (!canGrant(actor.role, role)) throw forbidden();
      if (await tx.membership.findFirst({ where: { orgId: org.orgId, user: { email } }, select: { userId: true } })) {
        throw alreadyMember();
      }
      const now = new Date();
      await tx.invitation.updateMany({
        where: { orgId: org.orgId, email, status: "PENDING", expiresAt: { lte: now } },
        data: { status: "REVOKED" },
      });
      if (await tx.invitation.findFirst({ where: { orgId: org.orgId, email, status: "PENDING" }, select: { id: true } })) {
        throw new ConflictException({ code: "INVITE_EXISTS", message: "A pending invitation already exists for this email" });
      }
      const created = await tx.invitation.create({
        data: {
          orgId: org.orgId,
          email,
          role,
          tokenHash: hashToken(token),
          invitedById: actorId,
          expiresAt: new Date(now.getTime() + config.inviteTtlDays * DAY_MS),
        },
        select: inviteSelect,
      });
      await tx.auditEvent.create({
        data: { orgId: org.orgId, actorId, action: "invitation.created", targetType: "invitation", targetId: created.id, meta: { email, role } },
      });
      return created;
    });
    return { invitation, url: `/invite/${token}` };
  }

  // ponytail: first 200 pending invitations, no paging (like datasets: the client reads length 200 as capped).
  // Add cursor paging if they grow.
  async list(org: OrgContext) {
    const rows = await this.prisma.invitation.findMany({
      where: { orgId: org.orgId, status: "PENDING" },
      select: { ...inviteSelect, invitedBy: { select: { id: true, name: true } } },
      orderBy: { createdAt: "asc" },
      take: 200,
    });
    return rows.map((i) => ({ ...i, status: shownStatus(i) }));
  }

  // Mirrors create: an ADMIN cannot revoke an OWNER invitation.
  async revoke(org: OrgContext, id: string) {
    const where = { id, orgId: org.orgId, status: "PENDING" } as const;
    const i = await this.prisma.invitation.findFirst({ where, select: { role: true, email: true } });
    if (!i) throw notFound();
    if (!canGrant(org.role, i.role)) throw forbidden();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.invitation.updateMany({ where, data: { status: "REVOKED" } });
      if (count !== 1) throw notFound();
      await tx.auditEvent.create({
        data: { orgId: org.orgId, actorId: org.userId, action: "invitation.revoked", targetType: "invitation", targetId: id, meta: { email: i.email, role: i.role } },
      });
    });
  }

  // A used, revoked or expired invite reveals only its status.
  async preview(token: string) {
    if (!TOKEN_RE.test(token)) throw notFound();
    const i = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { role: true, email: true, status: true, expiresAt: true, org: { select: { name: true } } },
    });
    if (!i) throw notFound();
    const status = shownStatus(i);
    return status === "PENDING" ? { orgName: i.org.name, role: i.role, email: i.email, status } : { status };
  }

  async accept(user: AuthUser, token: string) {
    if (!TOKEN_RE.test(token)) throw notFound();
    const i = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, orgId: true, role: true, email: true, status: true, expiresAt: true, invitedById: true },
    });
    if (!i) throw notFound();
    if (i.email !== user.email) {
      throw new ForbiddenException({ code: "EMAIL_MISMATCH", message: "This invitation was sent to a different email" });
    }
    if (shownStatus(i) !== "PENDING") throw unavailable();
    const where = { userId_orgId: { userId: user.id, orgId: i.orgId } };
    if (await this.prisma.membership.findUnique({ where, select: { role: true } })) throw alreadyMember();
    try {
      await this.prisma.$transaction(async (tx) => {
        // An invite is valid only while its inviter could still create it. Same org lock as create
        // and OrgsService, so a concurrent demotion or removal is seen. Throwing leaves it PENDING.
        await tx.$queryRaw`SELECT 1 FROM "Organization" WHERE id = ${i.orgId} FOR NO KEY UPDATE`;
        const inviter = await tx.membership.findUnique({
          where: { userId_orgId: { userId: i.invitedById, orgId: i.orgId } },
          select: { role: true },
        });
        if (!canGrant(inviter?.role, i.role)) throw unavailable();
        const now = new Date();
        const { count } = await tx.invitation.updateMany({
          where: { id: i.id, status: "PENDING", expiresAt: { gt: now } },
          data: { status: "ACCEPTED", acceptedAt: now, acceptedById: user.id },
        });
        if (count !== 1) throw unavailable();
        await tx.membership.create({ data: { userId: user.id, orgId: i.orgId, role: i.role } });
        await tx.user.update({ where: { id: user.id }, data: { lastOrgId: i.orgId } });
      });
    } catch (e) {
      // Membership PK hit: joined by another path between the check above and the insert.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw alreadyMember();
      throw e;
    }
    return { orgId: i.orgId };
  }
}

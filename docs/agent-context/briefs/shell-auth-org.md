# Brief: app shell, auth, invitations, profile, org settings, members

Plan task 15. Built by tasks 16 (shell, `/login`, `/register`, `/invite/[token]`, `/profile`, the `/` no-organization state) and 17 (`/orgs/[orgId]/settings`, `/orgs/[orgId]/members`).

Follow `docs/agent-context/design-system.md` first. This brief only adds what that file leaves open for these screens. It introduces no new tokens. It adds three small shared patterns (role map, `RoleBadge`, invitation status tones), now listed in `design-system.md` section 6. For control sizes, radius and hover styles, read the installed component in `apps/web/src/components/ui/` rather than any number quoted here. Every API field, status and error code named here exists in `apps/api/src/auth`, `apps/api/src/orgs` and `apps/api/src/invitations` as of this brief.

Vocabulary, used the same way on every screen: **Log in**, **Log out**, **Create account**, **Invite member**, **Accept invitation**, **Revoke invitation**, **Remove member**, **Leave organization**. Roles are shown as **Owner**, **Admin**, **Member** (API `OWNER`, `ADMIN`, `MEMBER`).

---

## 0. Shared rules for these screens

### API contracts consumed

All errors arrive as `{ statusCode, code, message, details? }`. The UI maps on `status` and `code` and writes its own copy. It never shows `message` raw, except where this brief says so.

| Call | Success | Errors the UI handles |
|---|---|---|
| `POST /api/auth/register` `{ name, email, password }` | 201 `{ user, orgId }`, sets the cookie | 409 `EMAIL_TAKEN`, 400 `VALIDATION_FAILED`, 429 |
| `POST /api/auth/login` `{ email, password }` | 200 `{ user }`, sets the cookie | 401 `INVALID_CREDENTIALS`, 400 `VALIDATION_FAILED`, 429 |
| `POST /api/auth/logout` | 204 | network only |
| `GET /api/auth/me` | `{ user: { id, email, name }, memberships: [{ orgId, orgName, role }], lastOrgId }` | 401 `UNAUTHENTICATED` |
| `PATCH /api/auth/me` `{ name }` | `{ user }` | 400 |
| `POST /api/auth/me/password` `{ currentPassword, newPassword }` | 204, other sessions deleted | 400 `INVALID_CREDENTIALS`, 400 `VALIDATION_FAILED`, 429 |
| `GET /api/orgs/:orgId` | `{ id, name, role }`, also stores lastOrgId | 404 `NOT_FOUND` |
| `PATCH /api/orgs/:orgId` `{ name }` (OWNER) | `{ id, name, role }` | 403 `FORBIDDEN`, 400 |
| `GET /api/orgs/:orgId/members` (any member) | `[{ userId, name, email, role, joinedAt }]` | 404 |
| `PATCH /api/orgs/:orgId/members/:userId` `{ role }` | member row | 403 `FORBIDDEN`, 409 `LAST_OWNER`, 404 `NOT_FOUND` |
| `DELETE /api/orgs/:orgId/members/:userId` (self = leave) | 204 | 403 `FORBIDDEN`, 409 `LAST_OWNER`, 404 |
| `GET /api/orgs/:orgId/invitations` (OWNER, ADMIN) | `[{ id, email, role, status: "PENDING" or "EXPIRED", createdAt, expiresAt, invitedBy: { id, name } }]` | 403 for MEMBER |
| `POST /api/orgs/:orgId/invitations` `{ email, role }` | `{ invitation, url }`, `url` is the relative `/invite/<token>` | 403 `FORBIDDEN`, 409 `ALREADY_MEMBER`, 409 `INVITE_EXISTS`, 400 |
| `DELETE /api/orgs/:orgId/invitations/:id` | 204 | 404 `NOT_FOUND`, 403 `FORBIDDEN` |
| `GET /api/invitations/:token` (public) | PENDING: `{ orgName, role, email, status }`; otherwise `{ status }` with `ACCEPTED`, `REVOKED` or `EXPIRED` | 404 `NOT_FOUND` |
| `POST /api/invitations/:token/accept` | `{ orgId }` | 403 `EMAIL_MISMATCH`, 410 `INVITE_UNAVAILABLE`, 409 `ALREADY_MEMBER`, 404 `NOT_FOUND`, 401 |

Generic mappings used everywhere unless a screen overrides them:

| Condition | Copy |
|---|---|
| 429 (any code) | "Too many attempts. Wait a minute and try again." |
| Network failure or 5xx | "Couldn't reach the server. Check your connection and try again." |
| 403 `FORBIDDEN` on an org action | "Your role doesn't allow this. Reload the page to see what you can do." |

### Role helpers (one map, like `ImportStatusBadge`)

One `roles` map in `lib/` holds label, article and description. The role badge, the role selects, the invite dialog, the invite page and the role-change toast all read from it. "an {Role}" in copy below means `{article} {label}`.

| Role | Label | Article | Description (help text) |
|---|---|---|---|
| `OWNER` | Owner | an | Full access, including renaming the organization and managing owners. |
| `ADMIN` | Admin | an | Can also manage datasets, members and invitations. |
| `MEMBER` | Member | a | Can view everything and run imports. |

### Invitation status tones (one map, same shape as `ImportStatusBadge`)

| Status | Label | Tone (design-system section 7 classes) | Icon (lucide) |
|---|---|---|---|
| `PENDING` | Pending | info | `Hourglass` |
| `EXPIRED` | Expired | neutral | `CalendarX` |

The UI mirrors the permission rules from spec section 8. The API stays the authority, and every 403 or 409 still renders readable copy.

- `canRename = role === OWNER`
- `canInvite = role in { OWNER, ADMIN }` (also the gate for seeing the invitations section)
- `grantableRoles(actor)`: OWNER can grant Owner, Admin, Member. ADMIN can grant Admin, Member.
- `canManage(actor, target)`: OWNER can manage anyone. ADMIN can manage a target only when the target is not OWNER. MEMBER can manage nobody. Never your own row (see members).
- `canRevoke(actor, invite)`: OWNER yes; ADMIN only when `invite.role !== OWNER`.
- `isLastOwner = role === OWNER && members.filter(m => m.role === OWNER).length === 1`

Role-gated actions are **hidden**, as `design-system.md` section 9 requires. When hiding one would leave the user asking why, a one-line reason in `text-sm text-muted-foreground` sits where the control would have been. The one exception is **Leave organization** for the last owner: it stays visible but disabled (Base UI `disabled` plus `focusableWhenDisabled`, section 7), because every role can leave and a hidden button would read as a bug. Recorded in `design-system.md` section 15.

### Security rulings for the auth and invite surfaces

- `/invite/[token]` responds with `Referrer-Policy: no-referrer`. Set it in `next.config.ts` `headers()` for `/invite/:token`. `/login` and `/register` get the same header, because their URL can carry the token in `?next=/invite/<token>`. Also set `robots: { index: false }` metadata on all three.
- Accepting is **only** the `POST /api/invitations/:token/accept` fired by the "Accept invitation" button. No accept on GET, on page load, on returning from login or register, or on any effect. The preview GET is read-only.
- The invite page and the auth pages load no third-party resources (fonts are self-hosted by `next/font`).
- `?next=` accepts only same-origin relative paths that start with `/` and not `//` (plan task 16). Anything else is dropped silently and the normal post-login target is used.
- The `["me"]` probe and the accept POST on `/invite/[token]`, and the `["me"]` call on `/`, must not use the `api()` 401 redirect: a 401 there means "logged out", which those pages render themselves. `api()` needs an opt-out, `{ redirectOn401: false }`.
- Do not redirect away from `/login` or `/register` on cookie presence alone. A stale cookie would loop `/login` to `/` to `/login`.

### Post-login target (shared by login, register, no-org and "Go to my dashboard")

1. A valid `next`, if present.
2. Otherwise `GET /api/auth/me`, then `/orgs/{lastOrgId}/dashboard`, falling back to `memberships[0].orgId`.
3. With no memberships, show the no-organization state at `/` (section 6).

Register skips step 2 when there is no `next`: it goes straight to `/orgs/{orgId}/dashboard` with the `orgId` from the response.

### Tokens used (all screens)

All from `design-system.md`. **New tokens: none.**

- Color: `background`, `foreground`, `card`, `popover`, `primary`, `primary-foreground`, `secondary`, `muted`, `muted-foreground`, `accent`, `destructive`, `border`, `input`, `ring`, `sidebar`, `sidebar-accent`, `sidebar-border`, `sidebar-ring`, `info` (Pending invitation badge tint `/10` and `/30`), `success` (copied check icon only).
- Type: page title `text-2xl font-semibold tracking-tight`, section title `text-lg font-semibold`, `CardTitle`, body `text-sm`, description `text-sm text-muted-foreground`, meta `text-xs text-muted-foreground`, `font-mono text-sm` for the invitation link, `tabular-nums` on dates.
- Spacing: steps `1`, `2`, `3`, `4`, `6`, `8` only. Page wrapper `p-4 md:p-6`, sections `gap-6`.
- Radius: controls keep what the installed component ships (base-nova `Button` is `rounded-lg`); `rounded-lg` table container and dialogs, `rounded-xl` cards. Shadows: stock only.
- Control heights: the installed defaults (base-nova `Button` is `h-8`, 32 px), raised to `h-11` below `md` where this brief says 44 px. Skeletons for a control use that control's height (read `ui/button.tsx`, `ui/input.tsx`, `ui/select.tsx` after install); this brief writes them as "control height".
- Widths: shell list pages `max-w-7xl` (members); forms and settings `max-w-2xl` (settings, profile); auth column `max-w-sm`.

### Components (all stock shadcn, `base-nova` style on Base UI)

Install in `apps/web` (only `button` exists today): `sidebar` (brings `sheet`, `separator`, `tooltip`, `skeleton`, `input`), `dropdown-menu`, `avatar`, `card`, `field` (or `form`), `label`, `select`, `table`, `badge`, `alert`, `alert-dialog`, `dialog`, `sonner`, `empty`.

New shared patterns (added to `design-system.md` section 6), all built from stock parts:
- `roles` map in `lib/roles.ts`: label, article, description per role. Stock options would scatter role copy across five screens.
- `RoleBadge`: `Badge variant="outline"` plus the role label from the map. Used in the members table, the invitations table and any read-only role.
- Invitation status tone map (section 0 above), rendered as `Badge variant="outline"` with design-system section 7 tone classes, icon and label.

Screen-local composition (not shared patterns): `components/app-shell/*` (`AppSidebar`, `OrgSwitcher`, `UserMenu`), `components/members/*` (`MembersTable`, `InvitationsTable`, `InviteDialog`).

### Interaction states (every interactive element on these screens)

Use the installed component's own styles; the values below are what base-nova ships today, quoted so the reviewer can check them, not to be retyped. Per element:

| Element | Hover | Focus-visible | Disabled | Loading |
|---|---|---|---|---|
| `default` button (primary) | installed: `bg-primary/80` | installed: `focus-visible:ring-3 ring-ring/50 border-ring` | installed: `disabled:opacity-50`; reason as help text when not obvious | `LoaderCircle animate-spin` + progressive label ("Logging in..."), disabled |
| `outline` / `ghost` button | installed: `bg-muted` | same ring | same | same as above |
| Button kept focusable while disabled (Leave, section 7) | none | same ring | Base UI `disabled` + `focusableWhenDisabled` sets `data-disabled`, not the native attribute, so add `data-disabled:opacity-50` | n/a |
| Text link (auth footers, "Log in instead") | `underline` | same ring, `rounded-sm` | n/a | n/a |
| Input | none | `border-ring` + ring | n/a. Locked email uses `readOnly`, not `disabled` (see accessibility) | n/a |
| Select trigger (role) | installed | same ring | while its PATCH is in flight: disabled | in-flight value stays shown, `aria-busy="true"` on the cell |
| Dropdown menu item | installed highlight (same on keyboard highlight); destructive items use `DropdownMenuItem variant="destructive"` | installed highlight | n/a | n/a |
| Sidebar menu button | `bg-sidebar-accent` | `ring-sidebar-ring` | n/a | n/a |
| Table row | `bg-muted/50` | n/a (rows are not focusable) | n/a | refetch: table `opacity-60` + `aria-busy` |
| Dialog / AlertDialog action buttons | as their variant | as their variant | as their variant | as their variant; Cancel stays enabled except during a destructive request |

---

## 1. App shell (sidebar and top bar)

**Goal:** frame every org page with navigation and an always-visible organization context. **Primary action:** none of its own; the org selector is the most important control.

The structure, nav items, icons, top bar classes, org selector anatomy, user menu, skip link and mobile sheet are already fixed in `design-system.md` section 9. Build it exactly as written there. This section adds behaviour and states only.

### Layout per breakpoint

| Width | Sidebar | Top bar | Content |
|---|---|---|---|
| 390 | Hidden; left `Sheet` from `SidebarTrigger` (`size-11`). Tapping a link closes it. | Trigger, separator, org selector (`flex-1 min-w-0`, name truncates), user menu (`size-11`) | `p-4`, full width |
| 768 | Expanded 16 rem by default, collapsible to icons, choice persisted by the stock cookie | Trigger, separator, org selector (`max-w-64` name), user menu (`size-9`) | `p-6` |
| 1440 | Same as 768 | Same as 768 | `p-6`, page sets its own max width |

### Wireframes

1440 and 390 are in `design-system.md` section 9. 390 with the sheet open:

```
390 px, sheet open
+--------------------------+---------+
| <> DataBridge        [x] |/////////|
|                          |/////////|  page dimmed behind the sheet
| > Dashboard              |/////////|
|   Datasets               |/////////|
|   Imports                |/////////|
|   Members                |/////////|
|   Settings               |/////////|
+--------------------------+---------+

Org selector open (any width)
+-------------------------------+
| Organizations                 |
| v Acme Corp           Owner   |
|   Northwind           Member  |
|   Jane's workspace    Owner   |
+-------------------------------+

User menu open
+-------------------------------+
| Jane Doe                      |
| jane@example.com              |
|-------------------------------|
| [person] Profile              |
| [exit]   Log out              |
+-------------------------------+
```

### Hierarchy

1. Page `h1` in the content area (largest type).
2. Org selector: org name in `text-sm font-medium` with the `Building2` icon. It's the only text in the top bar, so it reads as the context label.
3. Active nav item (`bg-sidebar-accent`, `font-medium`).

### Behaviour

- **Nav hrefs:** `/orgs/{orgId}/dashboard`, `/datasets`, `/imports`, `/members`, `/settings`. Active match: Dashboard on exact path; the others on path prefix (so `/datasets/new` keeps Datasets active).
- **Org context:** the `orgs/[orgId]` layout fetches `["org", orgId]` (`GET /api/orgs/:orgId`) once on mount. That call also stores lastOrgId. A 404 renders the stock not-found page ("Page not found", "It may have been deleted, or you may not have access to it.", "Go to dashboard" linking to `/`).
- **Org selector data:** `["me"].memberships`, in API order (oldest membership first). The current org is the route `orgId` and shows `Check` (`aria-hidden`) plus `aria-current="true"` on the item. Each item shows the org name (`truncate`, `title`) and the role label in `text-muted-foreground`. Selecting another org navigates to `/orgs/{orgId}/dashboard`; selecting the current one just closes the menu. With one membership it is still a menu, so the control doesn't change shape when a second org appears. No "Create organization" item (no endpoint, see section 11, open questions).
- **After rename or role change in this org:** invalidate `["me"]` and `["org", orgId]` so the selector updates.
- **User menu:** `Avatar` initials are the first letter of the first two words of `name`, uppercased ("Jane Doe" gives "JD"), falling back to the first letter of the email. The label shows name (`font-medium`, truncate) and email (`text-muted-foreground`, truncate). Items: Profile (`User` icon) goes to `/profile`. Log out (`LogOut` icon) runs `POST /api/auth/logout`, then `queryClient.clear()`, then `router.replace("/login")`.
- **`/profile` in the shell:** `/profile` has no `orgId` in its URL. It renders the same shell, with sidebar links and the org selector pointing at `me.lastOrgId` (fallback `memberships[0]`). No nav item is active. With no memberships, `/profile` renders without the sidebar: just a top bar with the product name and the user menu.

### States

| State | Treatment |
|---|---|
| Loading `["me"]` | Sidebar renders immediately (static). Org selector: `Skeleton h-4 w-32` in place of the name, button disabled. User menu: `Skeleton` at the avatar's installed size, `rounded-full`. |
| Loading `["org", orgId]` | Page content waits behind its own skeleton (each page defines one). The top bar doesn't block on it. |
| Error `["me"]` (non-401) | Selector and user menu stay as skeletons. An `Alert variant="destructive"` at the top of `main`: "Couldn't load your account" / "Check your connection and try again." / `outline` "Try again" (refetch). |
| 401 anywhere | `api()` redirects to `/login?next=<current path>`. |
| Empty | n/a (nav is static; memberships always include the current org inside the shell). |
| Log out fails (network) | Stay on the page and fire `toast.error("Couldn't log out. Check your connection and try again.")`. This is the only error toast in the product, because the shell menu that triggered it has closed and has no inline place for a message (recorded in `design-system.md` section 15). Every other logout button (invite page, `/`) shows its error inline. |

### Accessibility

- Focus order follows the real DOM order of the stock `SidebarProvider` (the `Sidebar` renders before `SidebarInset`): skip link "Skip to content", sidebar nav, `SidebarTrigger` (stock sr-only "Toggle Sidebar"), org selector, user menu, `main#content`. Below `md` the sidebar is a closed `Sheet`, so its nav is not in the tab order until opened. The skip link is what lets keyboard users jump past the nav.
- Org selector button: `aria-label="{orgName}, switch organization"` (the visible name truncates; the label starts with the visible text, per WCAG 2.5.3).
- User menu button: `aria-label="Account menu"` (design system).
- Menus are stock Base UI menus: arrow keys move, Enter selects, Esc closes and returns focus to the trigger.
- On org switch, Next's route announcer reads the new page title. Each page's `<title>` is "{Page} - {orgName} - DataBridge". `orgName` only arrives client-side, so render a React 19 `<title>` element from the org layout (or the page's client component) once `["org", orgId]` resolves, with static `metadata.title` "{Page} - DataBridge" as the server fallback.
- Mobile sheet traps focus, Esc closes it, and focus returns to `SidebarTrigger`.
- Touch: trigger, selector and user menu are 44 px tall below `md` (`h-11` / `size-11`).

---

## 2. `/login`

**Goal:** let a returning user into their organization. **Primary action:** "Log in".

### Layout per breakpoint

Public page, no shell. `min-h-svh flex flex-col items-center justify-center gap-6 p-4 md:p-6`. Above the card: product mark (`ArrowRightLeft` icon + "DataBridge", `text-sm font-semibold`, links to `/`). Under it, a `Card` that is `w-full max-w-sm`.

| Width | Change |
|---|---|
| 390 | Card spans the width minus `p-4` (358 px). Everything fits above the fold, with the button at about y 400. |
| 768, 1440 | Same column, `max-w-sm`, centered. Nothing else changes. |

### Wireframe (all widths; 390 is the same column at full width)

```
            <> DataBridge

   +--------------------------------+
   | Log in to DataBridge           |
   | Enter your email and password. |
   |                                |
   | Email                          |
   | [jane@example.com            ] |
   | Password                       |
   | [••••••••                    ] |
   |                                |
   | [! Email or password is wrong] |   server error Alert, only when present
   | [           Log in           ] |
   |                                |
   | No account? Create one         |
   +--------------------------------+
```

Invite context (`next=/invite/<token>` and the preview is PENDING):

```
   +--------------------------------+
   | Log in to join Acme Corp       |
   | Log in with the invited email  |
   | to accept your invitation.     |
   | Email                          |
   | [jane@example.com        (lk)] |   readOnly, Lock icon
   | This invitation is for this    |
   | email.                         |
   | Password                       |
   | [                            ] |
   | [           Log in           ] |
   | No account? Create one         |
   +--------------------------------+
```

### Hierarchy

1. `CardTitle` rendered as `h1` (`text-2xl font-semibold tracking-tight`).
2. Fields.
3. Full-width `default` "Log in".
4. Footer link in `text-sm text-muted-foreground` with the link in `text-foreground underline`.

### Behaviour

- Fields: Email (`type="email"`, `autocomplete="email"`, autofocus unless locked), Password (`type="password"`, `autocomplete="current-password"`, autofocus when the email is locked). Client zod: email required and valid; password required. No minimum length on login, which mirrors the API.
- **Invite context:** when `next` matches `/invite/<token>`, fetch `GET /api/invitations/<token>`. If it's PENDING, pre-fill the email, make it `readOnly` with `bg-muted` and a trailing `Lock` icon (`aria-hidden`), and switch the title and description to the invite copy. If the preview is not PENDING or fails, render the normal page and keep `next` (the invite page will explain).
- Footer link "Create one" goes to `/register`, carrying the same `next`.
- Success: post-login target (section 0).

### States

| State | Treatment |
|---|---|
| Loading (invite preview) | Email field shows `Skeleton w-full` at input control height until the preview resolves (under 300 ms normally). The submit button stays enabled for the plain case. |
| Submitting | Button: spinner + "Logging in...", disabled. Fields stay editable. |
| Error 401 `INVALID_CREDENTIALS` | `Alert variant="destructive"` above the button: "Email or password is incorrect." Focus moves to Password, whose value is cleared. |
| Error 429 / network | Same Alert slot, generic copy from section 0. |
| Field errors (client) | "Enter your email address." / "Enter a valid email address." / "Enter your password." |
| Empty | n/a |

### Content

| Item | Copy |
|---|---|
| Title | Log in to DataBridge |
| Description | Enter your email and password. |
| Title (invite) | Log in to join {orgName} |
| Description (invite) | Log in with the invited email to accept your invitation. |
| Locked email help | This invitation is for this email. |
| Button | Log in |
| Footer | No account? Create one |
| `<title>` | Log in - DataBridge |

### Accessibility

- Focus order: product mark link, Email, Password, Log in, "Create one".
- Every field has a visible `Label`. Errors are linked with `aria-describedby` and set `aria-invalid`. The server Alert uses stock `role="alert"`.
- Locked email: `readOnly`, not `disabled`, with `bg-muted` added to the input so it reads as fixed. It stays focusable, readable and above contrast (`foreground` on `muted`, 18:1). Its help text is linked via `aria-describedby`.
- The button is the installed default height (`h-8`, 32 px) at `md`+ and `h-11` below `md`.

---

## 3. `/register`

**Goal:** create an account (and its own workspace). **Primary action:** "Create account".

### Layout per breakpoint

Same column and card as `/login`. One more field.

### Wireframe

```
            <> DataBridge

   +--------------------------------+
   | Create your account            |
   | You'll get your own workspace, |
   | which you can rename later.    |
   |                                |
   | Name                           |
   | [Jane Doe                    ] |
   | Email                          |
   | [jane@example.com            ] |
   | Password                       |
   | [                            ] |
   | At least 8 characters.         |
   |                                |
   | [       Create account       ] |
   | Already have an account? Log in|
   +--------------------------------+
```

### Hierarchy

Same as login.

### Behaviour

- Fields: Name (`autocomplete="name"`, autofocus, 1 to 100 chars), Email (`autocomplete="email"`, max 254), Password (`autocomplete="new-password"`, 8 to 200 chars, help "At least 8 characters." always visible). No confirm-password field: one field with visible rules is the stock pattern.
- **Invite context:** same detection and locking as login. Title "Create an account to join {orgName}", description "You'll also get your own workspace. Use the invited email to accept." Autofocus stays on Name.
- Footer link "Log in" carries `next`.
- Success: valid `next` goes there (the invite page then shows the matching state, and the user still clicks Accept). Otherwise `/orgs/{orgId}/dashboard` from the response.

### States

| State | Treatment |
|---|---|
| Submitting | Spinner + "Creating account...", disabled. |
| 409 `EMAIL_TAKEN` | Field error under Email: "An account with this email already exists." followed by an inline link "Log in instead" (carries `next`). Focus moves to Email. |
| 400 `VALIDATION_FAILED` | Map `details[].path[0]` to the matching field, with the client copy below. Unknown paths go to the Alert. |
| 429 / network | Alert above the button, section 0 copy. |
| Field errors (client) | "Enter your name." / "Name can be up to 100 characters." / "Enter a valid email address." / "Use at least 8 characters." / "Use at most 200 characters." |
| Loading (invite preview) | As login. |
| Empty | n/a |

### Content

| Item | Copy |
|---|---|
| Title | Create your account |
| Description | You'll get your own workspace, which you can rename later. |
| Title (invite) | Create an account to join {orgName} |
| Description (invite) | You'll also get your own workspace. Use the invited email to accept. |
| Button | Create account |
| Footer | Already have an account? Log in |
| `<title>` | Create account - DataBridge |

### Accessibility

As login. Password help text is linked with `aria-describedby`, so it's read before typing, not only after an error.

---

## 4. `/invite/[token]`

**Goal:** show what the invitation is and let the right person accept it deliberately. **Primary action:** "Accept invitation" (matching state); in the other states, the single way forward.

### Layout per breakpoint

Same public column as the auth pages: product mark, then `Card w-full max-w-sm`. Content swaps per state inside the same card. No shell.

| Width | Change |
|---|---|
| 390 | Card full width. Buttons full width, stacked with the primary first. All states fit above the fold. |
| 768, 1440 | Same column. Buttons stay full width and stacked (a narrow card reads better that way). |

### Data flow

Fetch both in parallel on load:
- `["invite", token]` = `GET /api/invitations/:token`, `retry: false` on 404.
- `["me"]` with the 401 redirect turned off (section 0).

Pick the state:

| Preview | Me | State |
|---|---|---|
| 404 | any | **Invalid link** |
| `EXPIRED` / `REVOKED` / `ACCEPTED` | any | **Unavailable** (copy per status; action depends on login) |
| PENDING | 401 | **Logged out** |
| PENDING | ok, `me.user.email === preview.email` | **Ready to accept** |
| PENDING | ok, emails differ | **Email mismatch** |

Both emails are already lowercase (the API stores and returns lowercase), so compare them exactly.

### Wireframes

```
Ready to accept (1440, 390 same column)
   +--------------------------------+
   | Join Acme Corp                 |
   | You've been invited to join    |
   | Acme Corp as an Admin.         |
   |                                |
   | Invited email                  |
   | jane@example.com               |
   | Role                           |
   | Admin                          |
   | Can also manage datasets,      |
   | members and invitations.       |
   |                                |
   | You're logged in as            |
   | jane@example.com.              |
   | [      Accept invitation     ] |
   | [           Not now          ] |   ghost
   +--------------------------------+

Logged out
   +--------------------------------+
   | Join Acme Corp                 |
   | You've been invited to join    |
   | Acme Corp as an Admin.         |
   | Invited email / Role (as above)|
   |                                |
   | Log in or create an account    |
   | with jane@example.com to       |
   | accept.                        |
   | [       Create account       ] |
   | [           Log in           ] |   outline
   +--------------------------------+

Email mismatch
   +--------------------------------+
   | This invitation is for a       |
   | different email                |
   | The invitation to join Acme    |
   | Corp was sent to               |
   | jane@example.com. You're       |
   | logged in as bob@example.com.  |
   |                                |
   | Log out, then log in or create |
   | an account with                |
   | jane@example.com.              |
   | [    Log out and continue    ] |
   | [     Go to my dashboard     ] |   outline
   +--------------------------------+

Unavailable (expired shown)
   +--------------------------------+
   | (o) This invitation has expired|   CalendarX icon, muted
   | Ask the person who invited you |
   | for a new link.                |
   | [     Go to my dashboard     ] |   or "Log in" when logged out
   +--------------------------------+
```

### Hierarchy

1. `h1` (state title, `text-2xl font-semibold tracking-tight`).
2. One-sentence description (`text-sm text-muted-foreground`).
3. Invitation details as a `<dl>`: labels `text-sm text-muted-foreground`, values `text-sm font-medium`, role description under the role in `text-sm text-muted-foreground`.
4. Full-width primary button, then one secondary.

### Behaviour per state

- **Ready to accept:** "Accept invitation" (`default`) is the only thing that calls `POST /api/invitations/:token/accept`. While it runs: spinner + "Joining...", disabled, "Not now" disabled. On success: invalidate `["me"]`, `toast.success("You joined {orgName}")`, `router.replace("/orgs/{orgId}/dashboard")`. "Not now" (`ghost`) links to `/`.
- **Logged out:** "Create account" (`default`) goes to `/register?next=/invite/{token}`. "Log in" (`outline`) goes to `/login?next=/invite/{token}`. Those pages lock the email (sections 2, 3). Coming back renders the Ready state. Nothing auto-accepts.
- **Email mismatch:** we name the invited email because the PENDING preview returns it. "Log out and continue" (`default`) runs `POST /api/auth/logout` (spinner + "Logging out...", both buttons disabled), clears the query cache, then re-renders this page in the Logged out state. No navigation, the token stays in the URL. If the logout request fails, stay in Email mismatch, show `Alert variant="destructive"` in the card above the buttons with the section 0 network copy, and re-enable both buttons. No toast. "Go to my dashboard" (`outline`) links to `/`.
- **Unavailable:** one button. Logged in: "Go to my dashboard" (links to `/`). Logged out: "Log in" (links to `/login`, no `next`).
- **Accept errors** (Ready state; the POST uses `redirectOn401: false` so a 401 lands here instead of redirecting):

| Response | Result |
|---|---|
| 410 `INVITE_UNAVAILABLE` | Switch to Unavailable with the generic copy (the status is unknown here; it may be the inviter's role that changed). |
| 403 `EMAIL_MISMATCH` | Refetch `["me"]`, then render Email mismatch. |
| 409 `ALREADY_MEMBER` | Switch to the Already a member state. |
| 404 | Switch to Invalid link. |
| 401 | Session expired: render Logged out. |
| 429, network, 5xx | Stay in Ready. `Alert variant="destructive"` above the button with section 0 copy. The button re-enables. |

### States

| State | Treatment |
|---|---|
| Loading | Card with `Skeleton` bars: title `h-8 w-3/4`, two description lines `h-4`, `dl` two pairs `h-4 w-1/2`, button `w-full` at button control height (`h-11` below `md`). `aria-busy="true"` on the card. |
| Preview error (network, 5xx) | `Alert variant="destructive"` in the card: "Couldn't load this invitation" / "Check your connection and try again." / `outline` "Try again". |
| `["me"]` error (non-401) | Treat as Logged out but add, under the buttons, `text-sm text-muted-foreground`: "Already logged in? Reload the page." |
| Log out and continue fails | Alert in the card, buttons re-enabled (see behaviour). |
| Empty | n/a |

### Content

| State | Title | Description / body | Buttons |
|---|---|---|---|
| Ready to accept | Join {orgName} | You've been invited to join {orgName} as an {Role}. / You're logged in as {email}. | Accept invitation; Not now |
| Logged out | Join {orgName} | You've been invited to join {orgName} as an {Role}. / Log in or create an account with {email} to accept. | Create account; Log in |
| Email mismatch | This invitation is for a different email | The invitation to join {orgName} was sent to {inviteEmail}. You're logged in as {meEmail}. / Log out, then log in or create an account with {inviteEmail}. | Log out and continue; Go to my dashboard |
| Expired | This invitation has expired | Ask the person who invited you for a new link. | Go to my dashboard / Log in |
| Revoked | This invitation was revoked | Ask the person who invited you for a new link if you still need access. | Go to my dashboard / Log in |
| Used (`ACCEPTED`) | This invitation has already been used | Each link works once. If you accepted it, the organization is in your organization menu. | Go to my dashboard / Log in |
| Unavailable (410 at accept) | This invitation can no longer be used | It may have expired, been revoked or been used. Ask the person who invited you for a new link. | Go to my dashboard |
| Already a member | You're already a member of {orgName} | Open it from the organization menu at the top of the page. | Go to my dashboard |
| Invalid link (404) | This invitation link isn't valid | Check that you copied the whole link, or ask for a new one. | Go to my dashboard / Log in |
| Toast on success | You joined {orgName} | | |

"an {Role}" is `{article} {label}` from the role map: "an Admin", "an Owner", "a Member".

Dl labels: "Invited email", "Role". Unavailable icons (`size-6 text-muted-foreground`, `aria-hidden`): Expired `CalendarX`, Revoked `Ban`, Used `CircleCheck`, Unavailable and Invalid `Link2Off`, Already a member `Users`.

`<title>`: "Invitation - DataBridge" for every state. Never put the org name or email in the title: titles leak into history and tab sync.

### Accessibility

- Focus order: product mark, then the card's primary button, then the secondary button.
- When the state changes without navigation (logout to Logged out, accept error to another state), move focus to the new `h1` (`tabIndex={-1}`) so screen readers hear the new state.
- The accept error Alert uses `role="alert"` (stock).
- Spinner during accept: the label change to "Joining..." carries the state; the icon is `aria-hidden`.
- No color-only meaning: unavailable states use text titles, and the icons are decorative.

---

## 5. `/profile`

**Goal:** change your display name and password. **Primary action:** one per form: "Save name" and "Change password" (see hierarchy).

### Layout per breakpoint

In the shell (section 1). Content `max-w-2xl`. Page header: `h1` "Profile" plus description. Two stacked `Card`s with `gap-6`.

| Width | Change |
|---|---|
| 390 | Cards full width, `p-4` page padding. Card footer buttons full width. |
| 768, 1440 | `max-w-2xl`, left aligned in the content area (same as settings). Card footer buttons right aligned, auto width. |

### Wireframe (1440; 390 stacks the same, buttons full width)

```
+----------------+---------------------------------------------------------+
| (sidebar)      | [=] | [#] Acme Corp v                             (JD)  |
|                +---------------------------------------------------------+
|                |  Profile                                                |
|                |  Your name and password.                                |
|                |                                                         |
|                |  +---------------------------------------------+        |
|                |  | Name                                        |        |
|                |  | Shown to other members of your orgs.        |        |
|                |  | Name                                        |        |
|                |  | [Jane Doe                                 ] |        |
|                |  | Email                                       |        |
|                |  | jane@example.com                            |        |
|                |  |                               [Save name]   |        |
|                |  +---------------------------------------------+        |
|                |  +---------------------------------------------+        |
|                |  | Password                                    |        |
|                |  | Changing it logs you out everywhere else.   |        |
|                |  | Current password  [                       ] |        |
|                |  | New password      [                       ] |        |
|                |  | At least 8 characters.                      |        |
|                |  | Confirm new password [                    ] |        |
|                |  |                         [Change password]   |        |
|                |  +---------------------------------------------+        |
+----------------+---------------------------------------------------------+
```

### Hierarchy

1. `h1` "Profile".
2. `CardTitle` per card.
3. Each card's submit. Both are `default`, a recorded exception to "one primary per view" (`design-system.md` section 15): the cards are independent forms that save separately, and making one of them `outline` would suggest it's optional or secondary when it isn't. Each button sits in its own card footer, so the card boundary tells the user which form it commits. "Save name" is disabled until the name changes, which only avoids an empty save.

### Behaviour

- **Name card:** Name input (`autocomplete="name"`, 1 to 100 chars). Email is shown as plain text (`text-sm`), not an input, because there's no endpoint to change it. `PATCH /api/auth/me`. Success: write the returned user into `["me"]` (the user menu updates) and `toast.success("Name saved")`.
- **Password card:** Current password (`current-password`), New password (`new-password`, 8 to 200, help always visible), Confirm new password (client-only, must equal New). `POST /api/auth/me/password`. Success: reset the form and `toast.success("Password changed", { description: "You've been logged out on other devices." })`.

### States

| State | Treatment |
|---|---|
| Loading `["me"]` | Name card: `Skeleton w-full` at input control height for the input and `h-4 w-48` for the email. Password card renders normally. |
| Error `["me"]` (non-401) | The shell shows its Alert (section 1). The Name card replaces its fields and button with `Alert variant="destructive"`: "Couldn't load your name" / "Check your connection and try again." / `outline` "Try again" (refetches `["me"]`). The Password card still works, since it doesn't need `["me"]`. |
| Save name submitting | "Saving...", disabled. |
| Change password submitting | "Changing password...", disabled. |
| 400 `INVALID_CREDENTIALS` (password) | Field error on Current password: "Current password is incorrect." Focus it and clear it. |
| 400 `VALIDATION_FAILED` | Map to fields as in register. |
| 429 / network | `Alert variant="destructive"` inside the card, above its button. |
| Field errors (client) | "Enter your name." / "Enter your current password." / "Use at least 8 characters." / "Passwords don't match." |
| Disabled "Save name" | No help text needed (unchanged form). |
| Empty | n/a |

### Content

Title "Profile". Description "Your name and password." Name card: title "Name", description "Shown to other members of your organizations." Password card: title "Password", description "Changing it logs you out everywhere else." Buttons "Save name", "Change password". `<title>` "Profile - DataBridge".

### Accessibility

Focus order: shell, then Name, Save name, Current password, New password, Confirm, Change password. Each card is a `<form>` with `aria-labelledby` set to its title. Toasts confirm success, and sonner's polite live region announces them (there is no modal here, so it is reachable).

---

## 6. `/` with no organization (edge state)

**Goal:** explain why there's nothing to open. **Primary action:** "Log out".

Reached when a logged-in user has no memberships (they left or were removed from every org). Public column layout like `/login`, no shell.

```
            <> DataBridge
   +--------------------------------+
   | You're not in any organization |
   | Ask an owner or admin for an   |
   | invitation link, then open it  |
   | while logged in as             |
   | jane@example.com.              |
   | [           Log out          ] |
   +--------------------------------+
```

Content: title "You're not in any organization", body as above, button "Log out" (`default`, full width). Same at every width. Focus lands on nothing special; the `h1` is first in reading order.

`/` calls `["me"]` with `redirectOn401: false` (a 401 goes to `/login`).

| State | Treatment |
|---|---|
| Loading | Blank `main` with `aria-busy="true"` (no skeleton; it resolves or redirects immediately). |
| `["me"]` error (non-401) | The same card with title "Couldn't load your account", body `Alert variant="destructive"`: "Check your connection and try again.", and `default` "Try again" (refetches `["me"]`; spinner + "Trying again..." in flight). |
| Log out in flight | Spinner + "Logging out...", disabled. Success: clear the query cache, `router.replace("/login")`. |
| Log out fails | `Alert variant="destructive"` in the card above the button with the section 0 network copy; the button re-enables. No toast. |
| Empty | This page is itself the empty state for "no memberships". |

---

## 7. `/orgs/[orgId]/settings`

**Goal:** see and change this organization's details, and leave it. **Primary action:** "Save name" (Owner only). For other roles the page has no primary.

### Layout per breakpoint

In the shell. Content `max-w-2xl`. Page header: `h1` "Settings" plus description. Two `Card`s stacked with `gap-6`: "Organization" and "Leave organization".

| Width | Change |
|---|---|
| 390 | Cards full width. Buttons full width. |
| 768, 1440 | `max-w-2xl`. Buttons right aligned in `CardFooter`. |

### Wireframe (1440, Owner; 390 stacks the same)

```
|  Settings                                                    |
|  Organization details and membership.                        |
|                                                              |
|  +------------------------------------------------+          |
|  | Organization                                   |          |
|  | Name                                           |          |
|  | [Acme Corp                                   ] |          |
|  | Your role                                      |          |
|  | Owner                                          |          |
|  |                                  [Save name]   |          |
|  +------------------------------------------------+          |
|  +------------------------------------------------+          |
|  | Leave organization                             |          |
|  | You'll lose access to Acme Corp's datasets and |          |
|  | imports. To come back you need a new invite.   |          |
|  |                         [Leave organization]   |          |   outline
|  +------------------------------------------------+          |

Admin or Member: the Organization card shows
|  | Name                                           |
|  | Acme Corp                                      |   plain text
|  | Only owners can rename the organization.       |   muted reason
|  | Your role                                      |
|  | Admin                                          |
   and no Save name button.

Last owner: the Leave card shows
|  | You're the only owner. Make someone else an    |
|  | owner on the Members page before you leave.    |   muted, linked
|  |                         [Leave organization]   |   disabled
```

### Hierarchy

1. `h1`.
2. Organization card (name field or value, then role).
3. "Save name" `default`.
4. Leave card, with its button `outline` (`destructive` appears only inside the confirm dialog).

### Behaviour

- Data: `["org", orgId]` for name and role. The Leave card also reads `["members", orgId]` to compute `isLastOwner`, but only when the role is OWNER.
- **Rename (Owner):** Name input, 1 to 100 chars, `autocomplete="organization"`. "Save name" is disabled until the value changes. `PATCH /api/orgs/:orgId`. Success: update `["org", orgId]`, invalidate `["me"]`, `toast.success("Organization renamed")`.
- **Leave:** an `AlertDialog` confirm, then `DELETE /api/orgs/:orgId/members/{me.user.id}`. Success: `toast.success("You left {orgName}")`, invalidate `["me"]`, then `router.replace("/")`. The post-login target picks the next org or shows the no-organization state.
- **Last owner:** the button uses Base UI `disabled` plus `focusableWhenDisabled` (it stays in the tab order, gets `aria-disabled="true"` and `data-disabled`, and ignores clicks). Add `data-disabled:opacity-50` so it also looks disabled: the installed `disabled:opacity-50` only matches the native attribute, which `focusableWhenDisabled` doesn't set. Reason text above it (the words "Members page" link to `/orgs/{orgId}/members`), button `aria-describedby` pointing at the reason. This is recorded as an exception in `design-system.md` section 15.
- **Owner, members list failed:** `isLastOwner` can't be computed. The Leave button stays enabled and the API's 409 `LAST_OWNER` (handled in the dialog) is the backstop. No extra message on the card.

### States

| State | Treatment |
|---|---|
| Loading | Organization card: `Skeleton w-full` at input control height (name) and `h-4 w-24` (role). Leave card: `Skeleton h-4 w-full` x2 and `w-40` at button control height. `aria-busy` on each card. |
| Error loading | `Alert variant="destructive"` in place of the cards: "Couldn't load settings" / "Check your connection and try again." / "Try again". |
| Rename submitting | "Saving...", disabled. |
| Rename 403 | Alert above the button with the section 0 403 copy. Then refetch `["org", orgId]`, which hides the form if the role really changed. |
| Rename field errors | "Enter a name." / "Name can be up to 100 characters." |
| Leave in flight | Dialog's destructive button: spinner + "Leaving...", both dialog buttons disabled. |
| Leave 409 `LAST_OWNER` | Dialog stays open with `Alert variant="destructive"` in the dialog body: "You're the only owner. Make someone else an owner before you leave." The confirm button is disabled; "Cancel" stays enabled. Refetch `["members", orgId]` so the card shows the last-owner reason after the dialog closes. |
| Owner, `["members", orgId]` fails | Leave stays enabled (see behaviour). The rest of the page is unaffected. |
| Leave other errors | Same slot, section 0 copy. |
| Empty | n/a |

### Content

| Item | Copy |
|---|---|
| Title / description | Settings / Organization details and membership. |
| Card 1 | Organization |
| Labels | Name; Your role |
| Non-owner reason | Only owners can rename the organization. |
| Button | Save name |
| Card 2 title / body | Leave organization / You'll lose access to {orgName}'s datasets and imports. To come back you need a new invitation. |
| Last owner reason | You're the only owner. Make someone else an owner on the Members page before you leave. |
| Confirm dialog | Title "Leave {orgName}?" Body "You'll lose access right away. Imports you started stay in the organization." Buttons "Cancel", "Leave organization" (`destructive`). |
| Toasts | Organization renamed; You left {orgName} |
| `<title>` | Settings - {orgName} - DataBridge |

### Accessibility

Focus order: shell, Name, Save name, Leave organization. AlertDialog focuses "Cancel" first (the safe action), traps focus, and returns focus to the trigger on close. After leaving, focus resets with the navigation. The disabled Leave button (`disabled` + `focusableWhenDisabled`) stays focusable, is announced as dimmed or unavailable, and reads its reason via `aria-describedby`. Clicking or pressing Enter does nothing.

---

## 8. `/orgs/[orgId]/members`

**Goal:** see who's in the organization and, for owners and admins, manage roles, removals and invitations. **Primary action:** "Invite member" (Owner, Admin). Members have no primary action here.

### Layout per breakpoint

In the shell. Content `mx-auto w-full max-w-7xl`. Page header per design system: `h1` "Members", description, "Invite member" on the right. Then two sections, each an `h2` with optional muted line and a table:
1. "Current members" (all roles).
2. "Pending invitations" (Owner, Admin only; for Members the whole section is absent and the API isn't called).

| Width | Change |
|---|---|
| 390 | "Invite member" wraps under the description, full width, `h-11`. Tables scroll horizontally inside their `rounded-lg border` container. No columns hidden. Rows `py-3`, selects `h-11`, row action buttons `size-11`. |
| 768 | Same as 1440 but tables still scroll if the widest content needs it. |
| 1440 | Header on one line, button right. Tables fit. |

### Wireframes

```
1440 px, Owner
|  Members                                              [Invite member]   |
|  People in Acme Corp and the invitations waiting to be accepted.        |
|                                                                         |
|  Current members                                                        |
|  +-------------------------------------------------------------------+  |
|  | Name              Email               Role         Joined      |  |
|  | Jane Doe  [You]   jane@example.com    Owner        8 Dec 2026  |  |
|  | Sam Lee           sam@example.com     [Admin  v]   9 Dec 2026 ...|  |
|  | Ana Ruiz          ana@example.com     [Member v]   9 Dec 2026 ...|  |
|  +-------------------------------------------------------------------+  |
|                                                                         |
|  Pending invitations                                                    |
|  Links are shown once. If someone lost theirs, revoke it and create a   |
|  new one.                                                               |
|  +-------------------------------------------------------------------+  |
|  | Email           Role    Status       Invited by  Created  Expires  |  |
|  | kim@ex.com      Admin   (o) Pending  Jane Doe    9 Dec    16 Dec ...| |
|  | lou@ex.com      Member  (x) Expired  Sam Lee     1 Dec    8 Dec  ...| |
|  +-------------------------------------------------------------------+  |

1440 px, Admin: same, plus a muted reason under "Current members":
|  Only owners can change or remove an owner.                             |
   Owner rows show the role as a badge, no select and no "..." menu.
   Under "Pending invitations", when an owner invitation is listed:
|  Only owners can revoke an owner invitation.                            |

1440 px, Member: no button, no selects, no actions column,
   no "Pending invitations" section.

390 px, Owner
+------------------------------------+
| [=] | [#] Acme Corp v        (JD)  |
+------------------------------------+
| Members                            |
| People in Acme Corp and the        |
| invitations waiting to be accepted.|
| [         Invite member          ] |
|                                    |
| Current members                    |
| +--------------------------------> |  scrolls horizontally
| | Name            Email        ... |
| | Jane Doe [You]  jane@exam... ... |
| +--------------------------------> |
|                                    |
| Pending invitations                |
| Links are shown once. ...          |
| +--------------------------------> |
| | Email        Role   Status   ... |
| +--------------------------------> |
+------------------------------------+
```

### Hierarchy

1. `h1` and the "Invite member" `default` button.
2. Section `h2`s (`text-lg font-semibold`).
3. Table content: name `font-medium`; role select or badge; status badge.
4. Muted reason lines and dates.

### Members table

`<caption class="sr-only">Members of {orgName}</caption>`. Order: API order (oldest member first).

| Column | Content | Width / alignment |
|---|---|---|
| Name | `font-medium`, `truncate` + `title`. For your own row, a `Badge variant="secondary"` "You" after the name. | `min-w-48` |
| Email | `text-muted-foreground`, truncate + `title` | `min-w-56` |
| Role | Manageable row: `Select` (`w-32`; `h-11` below `md`, installed trigger height at `md`+) with options from `grantableRoles(viewer)`. Otherwise a `RoleBadge`. | `whitespace-nowrap` |
| Joined | `joinedAt`, `dateStyle: "medium"` only, `tabular-nums` | `whitespace-nowrap` |
| (actions) | Only when the viewer can manage at least one row (Owner, Admin). Manageable rows: `ghost` `MoreHorizontal` button, `aria-label="Actions for {name}"`, menu with one item "Remove member" (`DropdownMenuItem variant="destructive"`, `UserMinus` icon). Other rows: empty cell. | `w-12` |

Rules:
- **Your own row:** never a select or a remove item. Role is a badge. Leaving is in Settings, which prevents an accidental self-demotion from the table.
- **Admin viewer:** Owner rows show a badge and no actions. The reason line "Only owners can change or remove an owner." sits under the `h2`, and only for Admins.
- **Member viewer:** no selects, no actions column at all.

**Role change:**
- Admin and Member changes apply on selection: optimistic value, select disabled while `PATCH` runs, then `toast.success("{name} is now an {Role}")` (article from the role map, as on the invite page).
- Choosing **Owner** is not optimistic: the select keeps showing the previous value while an `AlertDialog` asks "Make {name} an owner?" / "Owners can rename the organization, manage every member and invite other owners." / "Cancel" and `default` "Make owner" ("Making owner..." in flight). "Cancel", Esc and the close button all leave the previous value in place. Only "Make owner" sends the `PATCH`; on success the select shows Owner and the toast fires.
- Errors revert the select to the previous value and show an `Alert variant="destructive"` above the members table (`role="alert"`), dismissed on the next successful action:

| Response | Copy |
|---|---|
| 409 `LAST_OWNER` | An organization must keep at least one owner. Make someone else an owner first. (Then refetch members: another owner's role changed meanwhile.) |
| 403 `FORBIDDEN` | Section 0 403 copy. Then refetch members and `["org", orgId]`. |
| 404 `NOT_FOUND` | {name} is no longer a member. (Then refetch.) |
| 429 / network | Section 0 copy. |

**Remove:** menu item opens an `AlertDialog`: "Remove {name}?" / "They'll lose access to {orgName} right away. Imports they started stay in the organization." / "Cancel" and `destructive` "Remove member" (spinner + "Removing..." in flight). Success: close, refetch members, `toast.success("{name} removed")`. Errors show inside the dialog body as `Alert variant="destructive"` with the same mapping (and the same refetches) as role change; the confirm button disables after a 409 or 403.

### Invitations table

Fetched only when `canInvite`. `<caption class="sr-only">Pending invitations for {orgName}</caption>`. Order: API order (oldest first).

| Column | Content | Width / alignment |
|---|---|---|
| Email | `font-medium`, truncate + `title` | `min-w-56` |
| Role | `RoleBadge` | `whitespace-nowrap` |
| Status | Invitation status tone map (section 0): **Pending** = info tone, `Hourglass` icon; **Expired** = neutral tone, `CalendarX` icon. `Badge variant="outline"`, icon `size-3.5`, `gap-1`, always with the text label. | `whitespace-nowrap` |
| Invited by | `invitedBy.name`, truncate | `min-w-40` |
| Created | `createdAt`, medium date + short time, `tabular-nums` | `whitespace-nowrap` |
| Expires | `expiresAt`, same format; `text-muted-foreground` when Expired | `whitespace-nowrap` |
| (actions) | `canRevoke(viewer, invite)` rows: `ghost` `MoreHorizontal`, `aria-label="Actions for invitation to {email}"`, one item "Revoke invitation" (`DropdownMenuItem variant="destructive"`, `Ban` icon). Other rows: empty cell. | `w-12` |

Section description (always, under the `h2`): "Links are shown once. If someone lost theirs, revoke it and create a new one." Admin plus any Owner invitation present adds a second muted line: "Only owners can revoke an owner invitation."

**Revoke:** `AlertDialog`: "Revoke the invitation for {email}?" / "The link stops working right away. You can create a new invitation later." / "Cancel" and `destructive` "Revoke invitation" ("Revoking..." in flight). Success: refetch invitations, `toast.success("Invitation revoked")`. 404: "This invitation was already used or revoked." in the dialog, then refetch invitations and members (it may have been accepted). 403: section 0 copy.

### Create invitation dialog

Opened by "Invite member" (header) or the empty-state action. Stock `Dialog`, `sm:max-w-md`. Two steps in the same dialog: **form**, then **link**.

```
Form step
+--------------------------------------------+
| Invite member                          [x] |
| Create a link to share with the person     |
| you're inviting. No email is sent.         |
|                                            |
| Email                                      |
| [kim@example.com                         ] |
| Role                                       |
| [Member                               v ]  |
| Can view everything and run imports.       |
|                                            |
|                   [Cancel] [Create link]   |
+--------------------------------------------+

Link step
+--------------------------------------------+
| Invitation link created                [x] |
| Share it with kim@example.com. It works    |
| once and expires on 17 Dec 2026, 14:05.    |
|                                            |
| (!) Copy the link now. For security it     |
|     won't be shown again.                  |
|                                            |
| Invitation link                            |
| [https://app.example.com/invite/Xy3...   ] |   readOnly, font-mono
| [Copy link]                                |   outline, Copy icon
| (v) Invitation link copied                |   role=status, empty until copy
|                                            |
|                                    [Done]  |
+--------------------------------------------+

390 px: dialog is full width minus p-4. In the link step the input
and Copy link stack, both full width. Footer buttons full width,
primary first.
```

Form step:
- Email: `type="email"`, `autocomplete="off"`, autofocus, max 254.
- Role: `Select` with options `grantableRoles(viewer)`, default Member. The help line under it shows the selected role's description from the role map, linked by `aria-describedby`.
- Footer: `outline` "Cancel", `default` "Create link" ("Creating link..." in flight).
- Errors:

| Response | Where | Copy |
|---|---|---|
| 409 `ALREADY_MEMBER` | Email field | {email} is already a member. |
| 409 `INVITE_EXISTS` | Email field | There's already a pending invitation for this email. Revoke it first to create a new link. |
| 400 `VALIDATION_FAILED` | Email field | Enter a valid email address. |
| 403 `FORBIDDEN` | Alert above footer | Your role doesn't allow inviting an {Role}. Reload the page to see what you can do. |
| 404 `NOT_FOUND` (you were removed from the org meanwhile) | Alert above footer | You're no longer a member of {orgName}. Then invalidate `["me"]`; the "Create link" button disables and the Alert carries a link "Go to my dashboard" (to `/`). |
| 429 / network | Alert above footer | Section 0 copy. |

Link step:
- Shown once with `window.location.origin + url`. The URL lives only in component state, never in the query cache, the URL bar or storage, and it's dropped when the dialog closes.
- Warning: stock `Alert` (default variant) with `TriangleAlert`, text "Copy the link now. For security it won't be shown again."
- Link field: `Input readOnly`, `font-mono text-sm`, visible label "Invitation link". Focusing it selects all.
- **Status element:** when the link step renders, mount an empty `<p role="status">` under the copy button. It must exist, empty, before the first copy: screen readers only announce changes to a live region that's already in the DOM. Its text is set only by copy attempts.
- "Copy link" (`outline`, `Copy` icon) runs `navigator.clipboard.writeText`. On success:
  - The button switches to `Check` + "Copied" for 2 s, then back.
  - The status element gets `CircleCheck` in `text-success` (`aria-hidden`) + "Invitation link copied" in `text-sm text-muted-foreground`.
  - `toast.success("Invitation link copied")`. Same words as the status line (design-system section 13 example).
- **Repeat copy:** clear the status text, then set it again on the next tick (for example `setStatus("")`, then `setTimeout(() => setStatus(text), 100)`). Setting identical text is not a change, so it wouldn't be re-announced.
- On clipboard failure (permission or insecure context): select the input's text and set the status element (same clear-then-set rule) to "Couldn't copy automatically. The link is selected; press Ctrl+C or Cmd+C to copy it." No toast on failure.
- Footer: `default` "Done" closes the dialog.
- Outside-press dismissal is off in this step: set `disablePointerDismissal` on `Dialog.Root` (Base UI) while the link step is showing, so a stray click can't lose the link. Esc, the close button and "Done" still close. Closing refetches invitations so the new row appears. A lost link is recoverable (revoke and create again), so there's no extra "are you sure" step.
- On close (either step), focus returns to the header "Invite member" button, also when the dialog was opened from the empty state, because the empty state disappears once the new row exists. Use the Base UI dialog's final-focus option pointing at that button's ref.

### States

| State | Treatment |
|---|---|
| Loading members | Table header plus 5 rows of `Skeleton h-4` bars per column, `aria-busy="true"` on the table region. |
| Loading invitations | Same with 3 rows. |
| Refetch | Keep data, `opacity-60`, `aria-busy`. |
| Error members | `Alert variant="destructive"` in place of the table: "Couldn't load members" / "Check your connection and try again." / `outline` "Try again". |
| Error invitations | Same: "Couldn't load invitations". A 403 here (role changed meanwhile) hides the section and refetches `["org", orgId]`. |
| Empty members | n/a (you are always a member). |
| Empty invitations | Stock `Empty` from the design-system table: title "No pending invitations", description "Invite people by creating a link and sharing it with them.", action "Invite member" as `outline`, so the header button stays the single primary. |
| Role select in flight | Select disabled, cell `aria-busy`. |
| Dialog actions in flight | As listed per dialog. |

### Content (summary)

| Item | Copy |
|---|---|
| Title / description | Members / People in {orgName} and the invitations waiting to be accepted. |
| Description (Member viewer) | People in {orgName}. |
| Header button | Invite member |
| Section titles | Current members; Pending invitations |
| Column headers | Name, Email, Role, Joined; Email, Role, Status, Invited by, Created, Expires |
| Self marker | You |
| Status labels | Pending; Expired |
| Toasts | {name} is now an {Role}; {name} removed; Invitation revoked; Invitation link copied |
| Copy status line | Invitation link copied / Couldn't copy automatically. The link is selected; press Ctrl+C or Cmd+C to copy it. |
| `<title>` | Members - {orgName} - DataBridge |

### Accessibility

- **Focus order:** shell, then Invite member, members table controls row by row (role select, actions), then invitations table actions.
- Role selects carry `aria-label="Role for {name}"`. Action buttons carry the labels above.
- Both tables contain focusable controls for managers. For Members (no controls), give the scroll wrapper `tabIndex={0}` and `aria-label="Members table"` so keyboard users can scroll it at 390.
- Dialogs and AlertDialogs trap focus and return it to their trigger (the create dialog always returns to the header "Invite member", see above). AlertDialogs focus "Cancel" first. When the trigger row is gone after Remove or Revoke, return focus to the section `h2` (`tabIndex={-1}`).
- **Create dialog, link step:** when the step switches, move focus to "Copy link". That button has `aria-describedby` pointing at the warning Alert, so a screen reader reads "Copy link, button, Copy the link now. For security it won't be shown again."
- **Copied announcement:** the dialog is modal (`aria-modal`), and some screen readers ignore live regions outside it, including sonner's toaster. The authoritative announcement is the `role="status"` element inside the dialog: mounted empty with the link step, filled on copy, cleared and refilled on each repeat copy so every copy is announced. Its text and the toast's are both "Invitation link copied", so a reader that hears both hears the same message twice rather than two different ones. The toast is for sighted users and stays after the dialog closes. Don't rely on the button's "Copied" label change for announcement.
- The status badge never relies on color: icon plus "Pending" or "Expired". Role is always text.
- Touch: below `md`, the role select is `h-11` and action buttons are `size-11`; rows are `py-3`.
- Reduced motion: only stock dialog and menu transitions, and the global rule turns them off.

---

## 9. Accessibility, cross-screen checks

- **Contrast:** only pairs from `design-system.md` section 2. Pending badge: `info` on `info/10`, 5.25:1. Expired badge: neutral (`muted-foreground` on `muted`), 5.05:1. Copied check icon: `success` against `popover`/`background`, 5.66:1 or better (3:1 needed for UI). Locked email: `foreground` on `muted`. Muted reason text: `muted-foreground` on `background` or `card`, 5.28:1 or better. Never `opacity-50` on text that has to be read: disabled buttons are fine (the reason sits next to them at full contrast), locked inputs use `readOnly`.
- **Focus visible:** stock ring with the darker `--ring` (3.41:1) everywhere; nothing removes outlines.
- **Labels:** every input has a visible label. Icon-only controls: sidebar trigger ("Toggle Sidebar"), user menu ("Account menu"), row actions ("Actions for {name}", "Actions for invitation to {email}"), and dialog close (stock sr-only "Close").
- **Touch targets:** 44 px below `md` for top bar controls, row selects, row actions and auth buttons (`h-11`).
- **Motion:** none beyond stock transitions and spinners; `prefers-reduced-motion` is handled globally.
- **One `h1` per page;** landmarks per design system (`header`, `nav`, `main#content`). Auth and invite pages use `main` around the column.

## 10. Checks

| Check | Result |
|---|---|
| Every token is in `design-system.md` or listed as new | Pass (no new tokens; new patterns added to design-system section 6) |
| Every interactive element has hover, focus-visible, disabled and loading | Pass (section 0 table, plus per-screen in-flight states) |
| Every data view has empty, loading and error | Pass: shell (`me`), `/` (`me`), invite preview, profile (Name card), settings (org and members), members, invitations. Members can't be empty (noted). |
| Every logout button has an error state | Pass: shell menu (toast, recorded exception), invite mismatch and `/` (inline Alert). |
| 390 px has no horizontal page scroll; the primary action is visible without scrolling | Pass: auth and invite are a single 358 px column with the primary above y 520. Members: "Invite member" sits under the header. Tables scroll inside their own container only. |
| No em dashes in brief or copy | Pass |

## 11. Open questions (API gaps accepted for the MVP)

The main session accepted all of these for the MVP. The UI works around each one as described; none needs a new endpoint now.

| Gap | UI behaviour now | Would need |
|---|---|---|
| No create-organization endpoint | A user with no memberships sees the `/` no-organization state (section 6). The org selector has no "Create organization" item. | `POST /api/orgs` |
| The invite preview has no `orgId` | After 409 `ALREADY_MEMBER` on accept, "Go to my dashboard" goes to `/` (last org), not the invited org. Membership can't be detected before Accept (org names aren't unique). | `orgId` in the PENDING preview payload |
| 410 `INVITE_UNAVAILABLE` gives no reason | One generic "This invitation can no longer be used" state. | A reason field (expired, revoked, used, inviter lost rights) |
| Members can't see invitations (`GET` invitations is OWNER, ADMIN) | The "Pending invitations" section is absent for Members and the call isn't made. | Nothing, unless Members should see pending invites |
| No email change endpoint | `/profile` shows the email as plain text. | `PATCH /api/auth/me` accepting `email`, with verification |
| `GET /api/orgs/:orgId` writes `lastOrgId` | The org layout calls it once per mount; nothing else calls it, so prefetching or polling doesn't move the user's last org. | A separate write, if a read-only org GET is ever needed |
| Owners and Admins can't step down from the members table | Your own row has no role select or remove; you can still leave from Settings. An owner who wants to become an admin asks another owner. | Nothing from the API (it allows self role change); a UI decision to revisit if asked |

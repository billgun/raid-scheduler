# Raider Role and Member Removal Implementation Plan (Phase 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static can require a Discord role to join, and a leader can remove a member, so being in the server is no longer enough to become a static member.

**Architecture:** One nullable column `groups.raider_role_id` (migration `0002`). `/setup` gains an optional role; `/register` checks the caller's role list from the interaction (authoritative, like `/announce`). A new leader-only `/remove` deletes another member. No API routes change.

**Tech Stack:** Cloudflare Worker, D1, Hono, vitest with pool-workers (existing).

**Spec:** `docs/specs/2026-12-09-multi-static-design.md` (Phase 1).

## Global Constraints

- Leader check for `/remove` uses the interaction's own role list (`ctx.roles.includes(group.leaderRoleId)`), as `/announce` does.
- All command replies are ephemeral (existing `reply`).
- Without a raider role set, anyone can `/register`. No users exist yet, so nothing is kept for compatibility beyond this default.
- The role gate applies to every `/register`, including a member re-running it for a new key. It never removes existing members; a leader uses `/remove`.
- Migration `0002` must be applied to the remote database **before** deploying, and slash commands must be re-registered after deploying (`npm run register`, which needs `.dev.vars` and is an outward action: ask Billy first).

## Review Focus

1. A member who lacks the raider role gets no key and no member row (nothing written).
2. Re-running `/setup` without `raider_role` must not silently remove the gate; only the explicit `any_member` choice does.
3. `/remove` by a non-leader, of an unregistered user, of oneself, or in a server that isn't set up changes nothing.
4. `/remove` only touches the caller's own group; the same user in another server stays registered.
5. A removed member's availability is deleted and their old key stops working (401).

---

### Task 1: Raider role gate

**Files:**
- Create: `worker/migrations/0002_raider_role.sql`
- Modify: `worker/src/db/groups.ts`, `worker/src/discord/interactions.ts`, `worker/src/discord/commands.ts`
- Test: `worker/test/interactions-setup-register.test.ts` (add cases)

**Interfaces:**
- Migration: `ALTER TABLE groups ADD COLUMN raider_role_id TEXT;` (nullable, no default).
- `Group` gains `raiderRoleId: string | null`.
- `upsertGroup(db, guildId, channelId, leaderRoleId, raider?: { roleId: string | null } )`: when `raider` is omitted the stored value is unchanged; when given, it is set (null clears).
- `/setup` options added: `raider_role` (type 8 ROLE, optional) and `any_member` (the existing on/off-style STRING with the single choice `on`, optional; "Let anyone in the server register, removing the raider role"). Giving both is refused with a message and writes nothing.
- `/setup` reply mentions the raider role when set, or says anyone can register when not.
- `/register` when `group.raiderRoleId` is set and `!ctx.roles.includes(raiderRoleId)`: reply "You need the <@&role> role to join this static." (no key, no member row, existing key untouched).

- [ ] **Step 1: Write failing tests** (in `interactions-setup-register.test.ts`, using `slash`, `post`, `MANAGE_GUILD`):
  - setup with `raider_role` stores it; `getGroupByGuild(...).raiderRoleId === "rr1"`.
  - setup without it leaves a previously set role in place (set, then re-run without it: still `rr1`).
  - setup with `any_member: "on"` clears it (`null`); setup with both options refuses and leaves the stored value as it was.
  - register without the role: reply contains `<@&rr1>`, `getMember` is null, and no key is in the reply.
  - register with the role (`roles: ["rr1"]`) works; re-register without the role after having joined is refused and the old key still authenticates (`getMemberByKeyHash` still finds the member).
  - register in a group with no raider role works for a caller with no roles (unchanged behaviour).
- [ ] **Step 2: Run** `npx vitest run` in `worker/`. Expected: new tests FAIL (migration/type/behaviour missing).
- [ ] **Step 3: Implement** the migration, `Group.raiderRoleId` and its row mapping, the `upsertGroup` parameter, the `/setup` and `/register` handler changes and the two new `/setup` option definitions. Tests pick up the migration automatically (`readD1Migrations`).
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc`. Expected: all pass, no type errors.
- [ ] **Step 5: Commit** `feat(worker): optional raider role required to register`.

### Task 2: Leader `/remove`

**Files:**
- Modify: `worker/src/discord/interactions.ts`, `worker/src/discord/commands.ts`
- Test: `worker/test/interactions-remove.test.ts` (new); extend `api-me.test.ts` only if needed for the 401 check.

**Interfaces:**
- Command `remove`: option `member` (type 6 USER, required; arrives as the user id string).
- Handler order of refusals: group not set up → "This server isn't set up yet..."; caller lacks the leader role → "Only leaders can remove members."; target is the caller → "To leave, run /unregister."; target not a member → "That person isn't registered."; otherwise `deleteMember(db, group.id, targetId)` and reply "Removed <@id>. Their availability is deleted."

- [ ] **Step 1: Write failing tests** (`interactions-remove.test.ts`, using `registerKey`, `slash`, `signedInteraction`, `fakeDiscord`): a leader (`roles: ["leaderRole"]`) removes a member, who then has no member row, no availability rows and a 401 with their old key on `GET /api/me`; a non-leader is refused and the member remains; removing yourself is refused; removing an unregistered user is refused; removing in a not-set-up server is refused; the same user registered in another server is untouched.
- [ ] **Step 2: Run** `npx vitest run`. Expected: new tests FAIL ("Unknown command").
- [ ] **Step 3: Implement** the `remove` handler and its `COMMANDS` entry.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc`. Expected: all pass.
- [ ] **Step 5: Update docs and commit.** `worker/README.md`: describe `raider_role`, `any_member` and `/remove`, and add "apply migration `0002` before deploying, then re-run `npm run register`" to the deploy notes. Commit `feat(worker): leaders can remove members`.

### Task 3: Release (needs Billy's go-ahead for each outward step)

- [ ] `npx wrangler d1 migrations apply raid-scheduler --remote` (migrations `0002` and `0003`; note the raids row count before and after, since `0003` rebuilds that table). Then verify with the CLI that the column exists, without printing secrets.
- [ ] `npm run deploy` in `worker/`.
- [ ] `npm run register` to publish the changed `/setup` and the new `/remove` to Discord.
- [ ] Billy checks in Discord: `/setup` shows the new options; `/register` is refused without the role once one is set; `/remove` works for a leader and is refused for others.

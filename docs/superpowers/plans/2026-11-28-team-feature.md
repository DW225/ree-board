# Team Feature Implementation Plan

> **For agentic workers:** The user selected the hybrid workflow below. The coordinator uses the review and reporting practices from superpowers:subagent-driven-development. Implementation workers use superpowers:executing-plans for their assigned tasks. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add teams with shared board access, registered-account invite links, member management, and safe team deletion or conversion of its boards to personal boards.

**Architecture:** Extend the existing Drizzle tables and server actions. Calculate board permissions from direct and team membership without copying inherited memberships. Reuse the existing auth, board UI, signals, and board realtime channels.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Supabase Auth, Drizzle with Turso SQLite, Ably, Preact Signals, existing Radix/Shadcn UI, Jest, and Playwright.

**Spec:** [Team feature design](../specs/2026-11-27-team-feature-design.md), approved for planning on 2026-11-28. The engineering recommendations in that document are the defaults for this plan.

## Selected execution method

Use a hybrid workflow, selected by the user on 2026-11-28 to keep code implementation detail out of the main conversation.

- The main chat owns architecture decisions, task order, handoffs, progress, and final acceptance. It does not implement routine code changes.
- Delegate implementation to workers with separate contexts. Give each worker its task brief, required specification sections, relevant interfaces, and global constraints. Do not copy the full conversation into worker prompts.
- Keep related implementation context within four phases: Tasks 1 to 3 for storage and access; Tasks 4 to 6 for team operations, boards, and invitations; Tasks 7 to 8 for screens and deletion; Task 9 for integration verification. Reuse a phase's worker for its next task and fixes, while keeping each task's checks and review gate.
- Run one implementation worker at a time in the feature worktree. Reviewers can work in parallel when their scopes are independent. Workers are not alone in the codebase and must preserve edits made by others.
- After each task, a separate reviewer checks specification compliance and code quality. Use the required database, security, and accessibility expertise for the relevant changes. The coordinator assigns reviewers; implementation workers do not create additional agents.
- Keep full implementation reports, test output, and review diffs in the plan's progress workspace. Workers return at most ten lines: status, task IDs, commit IDs, tests and results, interface changes, and blockers. The main chat reads detailed evidence only when it must resolve an issue.
- Keep one progress ledger with completed task IDs, commits, review results, and decisions. Resume from that ledger after a context reset. Keep the final whole-branch review from Task 9.

This changes how the work is assigned. It does not remove any implementation task, test, or required review.

## Global Constraints

- Scan each workspace file with `sonar analyze secrets <path>` before reading it. Stop on a secret finding.
- Use a feature branch named `feat/team-feature` in an isolated worktree at execution time. Preserve the current design document and unrelated user changes.
- Check the baseline before implementation. The current environment reported missing Xcode command-line tools for Git and system Python; do not assume those tools work or change machine settings without authorization.
- Keep the existing dependencies. Use `interface` for object shapes, `import type` for type imports, and no `any`.
- Use indexed entity ID types, such as `User["id"]`, `Member["id"]`, and `Board["id"]`, in new or changed feature contracts. Keep raw boundary inputs untyped until validation and preserve existing variable casing.
- Team roles are `owner` and `member`. Team links grant Member only. Registered accounts are required for team operations.
- Use `actionWithAuth` or `rbacWithAuth` for mutations. Validate untrusted input with Zod. Recheck mutable permissions and invariants inside write transactions.
- Private boards use direct access. Team boards require a valid team ID. Keep independent direct grants when inherited access ends.
- Team names are trimmed and limited to 1 to 100 characters. Duplicate names are allowed. Use Nano IDs for identity.
- Team links use the existing expiry values: `0`, `1`, `24`, `168`, and `720` hours. Keep `0` as Never. Store only token hashes; return the full link only on creation.
- Retain `board:{boardId}` channels, subscribe-only client capabilities, and the current `60_000` ms token lifetime. Keep payload validation and the 30-second stale-message filter.
- Do not add team email delivery, a team realtime channel, a ban list, another auth system, or a general permission framework.
- Never use production services for tests. Do not apply a production migration or rewrite migration `0009`.
- Each functional task ends with its focused tests, `pnpm lint`, `npx tsc --noEmit`, and the full Jest suite when shared logic, security, auth, database, or realtime behavior changes. Commit only the task's verified files with a Conventional Commit message.

## Review Focus

1. A direct Guest grant plus Team Member access must produce Member access for a registered user; an anonymous account must remain read-only. Test in Task 2.
2. Leaving a team must remove inherited permissions without removing separate direct grants or showing a duplicate person. Test in Tasks 2 and 3.
3. A link revoked while the user completes sign-in must fail at Join team; an existing Owner must not be demoted by a repeated join. Test in Task 6.
4. Two concurrent owner departures, or account deletion by the last owner, must not leave an existing team without an owner. Test in Task 4.
5. A changed board set or a database failure during team deletion must not cause partial deletion, partial conversion, or deletion of an unconfirmed board. Test in Task 8.

## Execution order and test setup

Run Tasks 1 to 9 in order on one feature branch. These tasks share permission and roster contracts; do not deploy intermediate commits. Task boundaries are review boundaries, not separate product releases.

Use [createTestDatabase](../../../tests/helpers/database.ts) and the real Drizzle schema for new database integration tests. Mock authentication and external services only. Use separate temporary databases, foreign keys enabled, and production entry points. Do not reproduce the implementation in a fake query layer.

Use explicit fixture identities in access tests: `team-owner`, `team-member`, `direct-owner`, `outsider`, and `anonymous-user`; teams `team-a` and `team-b`; boards `team-board` and `private-board`. Give `anonymous-user` both anonymous auth status and an internal guest flag. Build additional arrangements in the test that needs them. Keep fixture factories local unless multiple suites need the same setup.

Before execution, run `pnpm lint`, `npx tsc --noEmit`, and `pnpm test --runInBand`. Record baseline failures rather than changing unrelated code to hide them.

### Task 1: Prepare team link storage and shared contracts

**Files:** Modify [schema.ts](../../../db/schema.ts), [schema.test.ts](../../../db/schema.test.ts), [team constants](../../../lib/constants/team.ts), and [member types](../../../lib/types/member.ts). Create `lib/types/team.ts`, `lib/utils/validation/team.ts`, and `db/team-migration.test.ts`. Generate the next forward migration and its metadata under [drizzle](../../../drizzle).

**Interfaces:** Export `TeamRole = (typeof TEAM_ROLES)[number]`, `Team` from the table select type, and `TeamWithRole = Team & { role: TeamRole }`. Define these object interfaces in the team types module:

```ts
interface TeamMemberView {
  id: string;
  userId: string;
  username: string;
  role: TeamRole;
}
interface TeamLinkView {
  id: string;
  teamId: string;
  createdAt: Date;
  expiresAt: Date | null;
  creatorName: string | null;
}
interface CreatedTeamLink {
  link: TeamLinkView;
  url: string;
}
interface TeamDeletionPreview {
  teamId: string;
  teamName: string;
  boards: Pick<Board, "id" | "title" | "state">[];
}
interface TeamDeletionInput {
  teamId: string;
  mode: "personal" | "delete";
  expectedBoardIds: string[];
  confirmationName?: string;
}
interface TeamDeletionResult {
  mode: "personal" | "delete";
  boardCount: number;
}
```

Add a separate `BoardMemberView` interface in the member types module: `userId`, `username`, and `email` are strings; `role` is the effective `Role`; `id: string | null` is the direct membership ID; `directRole: Role | null`, `teamRole: TeamRole | null`, `teamId: string | null`, and `teamName: string | null` describe the grants. A missing direct row has a null ID, not a synthetic database ID. Leave `MemberSignal` and its consumers unchanged until Task 3 so this storage commit remains compatible.

- [x] Add schema and migration cases for email-free reusable links, nullable expiry, unique token hashes, team indexes, and existing foreign-key actions. Assert that new links have no email requirement and duplicate hashes fail with a uniqueness error.
- [x] Run `pnpm test --runInBand --runTestsByPath db/schema.test.ts db/team-migration.test.ts`; confirm failure because the current invitation schema requires email.
- [x] Adapt `teamInvitationTable`: remove email and its constraints, add a team-ID index, retain token hash and creator behavior, and allow null expiry. Add the shared types and Zod schemas for names, roles, expiry, IDs, and deletion mode. Validation must reject client-supplied Owner roles on link joins.
- [x] Generate a forward migration with `pnpm generate`. Review the generated SQL. Expire any old recipient-specific invitations during conversion so their tokens cannot become general shared links. Replay the journal on a temporary database through `0009`, seed legacy rows, apply the new migration, and verify retained board and member data. Do not read or modify the live database to perform this test.
- [x] Defer the visibility/team-ID database check to Task 5, where all board writers become compatible. Do not normalize labels in a way the old forms can immediately undo.
- [x] Run the focused tests and required checks. Commit as `feat: prepare reusable team invite storage`.

### Task 2: Calculate effective board access

**Files:** Modify [member queries](../../../lib/db/member.ts), [board queries](../../../lib/db/board.ts), [user queries](../../../lib/db/user.ts), [auth wrappers](../../../lib/actions/actionWithAuth.ts), [session verification](../../../lib/dal.ts), [authenticated user lookup](../../../lib/auth/getAuthenticatedUser.ts), [schema tests](../../../db/schema.test.ts), [member tests](../../../lib/db/member.test.ts), [profile route tests](../../../app/api/user/[id]/route.test.ts), and SQL fixtures in [role integration tests](../../../lib/actions/member/roles.integration.test.ts) and [board action tests](../../../lib/actions/board/action.test.ts). Create `lib/db/board-access.test.ts`.

**Interfaces:** Preserve `checkMemberRole(userId, boardId): Promise<Role | null>` and add an optional `trx?: Transaction` for transaction checks. Preserve `fetchBoards(userId): Promise<BoardWithRole[]>` and the owner-list function. Add `fetchEffectiveBoardMembers(boardId: string, trx?: Transaction): Promise<BoardMemberView[]>`. Keep `fetchMembersByBoardID` as a direct-membership query for import and direct grant editing.

- [x] Add the access matrix through the production queries. Seed one direct Guest who is also a Team Member, one inherited Owner without a direct row, one direct-only outside member, a Private board, an unrelated team, and an anonymous account. Core assertions include:

```ts
expect(await checkMemberRole("team-member", "team-board")).toBe(Role.member);
expect(await checkMemberRole("team-owner", "team-board")).toBe(Role.owner);
expect(await checkMemberRole("team-member", "private-board")).toBeNull();
expect(await checkMemberRole("anonymous-user", "team-board")).toBe(Role.guest);
```

The anonymous fixture needs a direct board grant; an anonymous account with only a corrupt team row receives no access. Assert one list and roster entry per board or user and no inserted direct membership rows. After deleting a team membership, assert null access for an inherited-only user and unchanged access for a direct member.

- [x] Run `pnpm test --runInBand --runTestsByPath lib/db/board-access.test.ts lib/db/member.test.ts db/schema.test.ts`; confirm the inherited cases fail against direct-only queries.
- [x] Implement the strongest valid grant rule in the existing query layer, using prepared queries where repeated. Team grants apply only to Team boards and registered users. Treat either Supabase anonymous status or the internal guest flag as guest status; an existing direct grant for such an account cannot grant write access. Do not invent a new permission registry.
- [x] Update board and owner lists, effective roster projection, and minimal profile visibility. Team membership permits the profile data needed by the team UI; unrelated user data stays protected. Keep email fields used by avatar generation server-side. Replace the old schema test that deliberately asserted team membership grants no board access with the approved contract, retaining the Private-board denial case.
- [x] Update minimal SQL fixtures that exercise the changed queries to include the current user, board, and team schema. Prefer the existing real-schema setup over extending copied table definitions. Preserve their original assertions so this query change passes the current suite before the UI is changed.
- [x] Run the focused tests and required checks. Commit as `feat: resolve direct and inherited board access`.

### Task 3: Apply effective access to board screens and realtime

**Files:** Modify [BoardContentWrapper](../../../components/board/BoardContentWrapper.tsx), [PostProvider](../../../components/board/PostProvider.tsx), [PostChannelComponent](../../../components/board/PostChannelComponent.tsx), [LocalPostChannel](../../../components/board/LocalPostChannel.tsx), [MemberList](../../../components/board/MemberList.tsx), [member management](../../../components/board/MemberManageModalComponent.tsx), [member import](../../../components/board/ImportMembersComponent.tsx), [task assignment dialog](../../../components/board/Post/AssignTaskDialog.tsx), [member types](../../../lib/types/member.ts), [member signals](../../../lib/signal/memberSignals.ts), [member actions](../../../lib/actions/member/action.ts), [task actions](../../../lib/actions/task/action.ts), [Ably token route](../../../app/api/ably/token/route.ts), [local realtime route](../../../app/api/e2e/realtime/[boardId]/route.ts), and their existing tests. Create `components/board/useBoardAccess.ts` and `components/board/useBoardAccess.test.tsx`.

**Interfaces:** Add `getBoardAccessAction(rawBoardId: unknown): Promise<{ role: Role; members: BoardMemberView[] } | null>` to the existing member actions; null means authenticated but no board access. Use `actionWithAuth`, Zod, and Task 2 queries. Add `useBoardAccess(boardId: string, initialRole: Role): { role: Role; refresh: () => Promise<void> }` for access and roster refresh. Mount it once in `PostProvider`; extend `BoardInitialData` with `role: Role` and `members: BoardMemberView[]`. Switch roster consumers from `MemberSignal` to `BoardMemberView` in this task and remove the old type only after all callers and fixtures are updated.

- [x] Add tests proving that an inherited Owner without a direct row can manage direct grants and board invite links, but cannot turn inherited members into direct members by importing them. Extend [role integration tests](../../../lib/actions/member/roles.integration.test.ts), using the real-schema fixtures updated in Task 2.
- [x] Add component and transport tests for a deduplicated roster, keys based on user ID, inherited access labels, blocked lowering of inherited permissions, and access removal without clearing an unrelated draft on a normal refresh. Assert that a failed network refresh does not masquerade as permission denial.
- [x] Run the changed member action, role integration, member signal, MemberList, PostProvider, LocalPostChannel, and Ably token tests with `pnpm test --runInBand --runTestsByPath` and their listed paths. Confirm the new cases fail before wiring the queries.
- [x] Check access before fetching protected board data. Feed the effective roster to the existing provider and task picker. Recheck effective Owner access inside direct-role and import transactions; retain a direct owner on Private boards, and allow inherited team owners to satisfy ownership on Team boards. Keep imports limited to explicitly selected direct rows.
- [x] After direct-member mutations, refresh the authoritative roster instead of removing a whole effective row by its direct membership ID. Update nullable-ID consumers and fixtures, giving direct-only fixtures their original direct role and null team fields. A role change triggers a server route refresh for the server-rendered controls. Validate task assignees against effective board access; do not allow an unrelated user ID to enter a task through a client payload. Existing assignments to people who later lose access remain historical data until changed.
- [x] Generate Ably capabilities from the same authorized board set; retain subscribe-only capabilities and `ttl: 60_000`. Use the effective check at each local stream connection too. Refresh access on browser focus and every 60 seconds while the board is open, and on transport reconnect. Coalesce overlapping refreshes. On confirmed denial, clear board state and leave the board; on a role change, refresh controls and roster. Reauthorize Ably after access refresh so newly granted boards are available; do not add a team channel.
- [x] Run focused tests and required checks. Commit as `feat: apply team access across board sessions`.

### Task 4: Add team creation and member management

**Files:** Create `lib/db/team.ts`, `lib/actions/team/action.ts`, and `lib/actions/team/action.test.ts`. Modify [user deletion](../../../lib/db/user.ts) and add `lib/db/user.test.ts` if no suitable test exists.

**Interfaces:** Database reads: `fetchTeams(userId: string): Promise<TeamWithRole[]>`, `getTeamRole(userId: string, teamId: string, trx?: Transaction): Promise<TeamRole | null>`, and `fetchTeamMembers(teamId: string): Promise<TeamMemberView[]>`. Actions use `raw: unknown`, parse their listed fields, and return the following:

- `createTeamAction({ name }): Promise<{ id: string }>`.
- `renameTeamAction({ teamId, name }): Promise<void>`.
- `findTeamUserAction({ teamId, email }): Promise<{ id: string; name: string } | null>`.
- `addTeamMemberAction({ teamId, userId }): Promise<void>`; always add Member.
- `updateTeamMemberRoleAction({ teamId, userId, role }): Promise<void>`.
- `removeTeamMemberAction({ teamId, userId }): Promise<void>`.
- `leaveTeamAction({ teamId }): Promise<void>`.

Keep database writes in `lib/db/team.ts`, pass the authenticated actor ID from the action, and recheck role, account state, and owner invariants inside each transaction. Expected rejections use clear errors caught by the UI; do not return partial success.

- [x] Add action integration cases for create-with-owner, normalized names, exact registered-account lookup, duplicate add, cross-team ID substitution, and guest denial. Assert actual stored roles and unchanged rows on rejection.
- [x] Add concurrent last-owner cases for leave, removal, demotion, and local user deletion. Use the transaction-interleaving pattern in the existing role integration tests. After two simultaneous owner departures, assert exactly one Owner remains. Reject a demoted actor whose outer auth check completed before the write.
- [x] Run `pnpm test --runInBand --runTestsByPath lib/actions/team/action.test.ts lib/db/user.test.ts`; verify the new operations are absent or fail before implementation.
- [x] Implement team operations with existing auth wrappers and Task 1 validation. A link or direct add never grants Owner. Do not send mail. Member removal deletes only the team grant. Local account deletion must reject deletion of a sole team owner before cascading membership deletion.
- [x] Run focused tests and required checks. Commit as `feat: manage teams and team membership`.

### Task 5: Create and move boards with explicit team ownership

**Files:** Modify [schema](../../../db/schema.ts), [board queries](../../../lib/db/board.ts), [board actions](../../../lib/actions/board/action.ts), [board validation](../../../lib/utils/validation.ts), [CreateBoardModal](../../../components/home/CreateBoardModal.tsx), [EditBoardDialog](../../../components/home/EditBoardDialog.tsx), [board action tests](../../../lib/actions/board/action.test.ts), and affected board fixtures. Add a forward visibility constraint migration and extend `db/team-migration.test.ts`.

**Interfaces:** Keep `createBoardAction(board, membersEmails)` compatible, extending validated board input with `teamId: string | null`. Extend `updateBoardAction(boardId, details)` to accept team ID and visibility together. Database `createBoard` and `updateBoard` receive the same validated values and authenticated actor as today.

- [x] Add cases for Team without a team ID, Private with a team ID, a destination team owned by another user, Team board creation without a direct creator row, and a move to Private that preserves existing direct grants and grants the actor direct Owner access. Assert creator metadata, contents, URLs, and archived state stay unchanged during moves.
- [x] Run `pnpm test --runInBand --runTestsByPath lib/actions/board/action.test.ts db/team-migration.test.ts`; confirm current actions ignore or reject the new team assignment behavior.
- [x] Apply create and move rules in transactions. The global form defaults to Private; a team context preselects Team. Team creation and destination selection require Team Owner. A move requires effective source ownership and destination ownership. Changing ordinary details must not silently move a board or change access.
- [x] Add the team selector using existing form components, loading/error states, and an access-change explanation. Empty eligible-team lists offer team creation without discarding board input. Preserve unrelated form behavior, including the current description-entry scope.
- [x] Generate and review the consistency migration after writers accept the new contract. Normalize Team-without-team-ID rows to Private without changing direct access; add the check for `(private AND team_id IS NULL) OR (team AND team_id IS NOT NULL)`. Add a preflight check for other inconsistent rows and resolve them before migration, rather than assigning a guessed team. Replay all migrations with legacy fixtures and foreign keys enabled.
- [x] Run focused tests and required checks. Commit as `feat: assign and move boards between teams and personal access`.

### Task 6: Join teams through registered-account invite links

**Files:** Create `lib/db/teamLink.ts`, `lib/actions/team/link.ts`, `lib/actions/team/link.test.ts`, `app/team/invite/[token]/page.tsx`, `components/team/JoinTeamForm.tsx`, and its test. Modify [auth form](../../../components/landing/auth/useAuthForm.ts), [AuthCard](../../../components/landing/AuthCard.tsx), [auth callback](../../../app/api/auth/callback/route.ts), [guest upgrade dialog](../../../components/guest/UpgradeAccountDialog.tsx), and their tests. Inspect [auth confirmation](../../../app/api/auth/confirm/route.ts) to preserve its recovery contract.

**Interfaces:** Each mutation validates `raw: unknown` and uses `actionWithAuth` plus registered-account checks. `createTeamLinkAction({ teamId, expirationHours }): Promise<CreatedTeamLink>`; `listTeamLinksAction({ teamId }): Promise<TeamLinkView[]>`; `revokeTeamLinkAction({ teamId, linkId }): Promise<void>`; `joinTeamAction({ token }): Promise<{ teamId: string; alreadyMember: boolean }>`. A server-only `getTeamInvitePreview(token: string): Promise<{ teamId: string; teamName: string } | null>` reveals no roster, board data, or token hash.

- [x] Add real database cases for repeated joins, an Owner opening a link, expiry exactly at the current instant, null expiry, token reuse by different accounts, token hash lookup, wrong-team revoke, deleted teams, guest sessions, and revoked-during-login links. Assert no member row is written by preview and no role is changed by an existing member's join.
- [x] Add auth return-path tests: password, OTP, signup with immediate session, signup requiring confirmation, and guest upgrade return to `/team/invite/<token>`. An external or malformed destination falls back to `/board`. Recovery continues to reach reset-password. No team membership is created until Join team is submitted.
- [x] Run `pnpm test --runInBand --runTestsByPath lib/actions/team/link.test.ts components/team/JoinTeamForm.test.tsx components/landing/AuthCard.test.tsx app/api/auth/callback/route.test.ts`; verify failure for missing link actions and the current hardcoded `/board` destination.
- [x] Generate a 24-character Nano ID token using the installed dependency, hash it with Node's SHA-256, and store only the hash. Enforce the exact supported expiry choices. Return the raw URL only from creation. Owner list responses never include raw tokens or hashes. Do not log invite URLs or tokens.
- [x] Recheck link validity and insert membership in one transaction. Keep the team/user unique constraint, handle a repeated join idempotently, and coordinate revoke/delete writes through the same database transaction guarantees. Keep the existing board invite endpoint and its guest flow unchanged.
- [x] Carry a validated local `next` path through all auth stages, including signup email callback options. Reuse the existing safe redirect utility and registration flow. The Join form handles signed-out, temporary guest, invalid/expired, ready, pending, failure, and already-member states; successful join opens `/team/<teamId>`.
- [x] Run focused tests and required checks. Commit as `feat: join teams with authenticated invite links`.

### Task 7: Add team screens and invite management

**Files:** Create `app/team/layout.tsx`, `app/team/page.tsx`, `app/team/loading.tsx`, `app/team/error.tsx`, `app/team/[teamId]/page.tsx`, `app/team/[teamId]/loading.tsx`, and client components `components/team/CreateTeamDialog.tsx`, `TeamMembers.tsx`, `TeamSettings.tsx`, and `TeamInviteLinks.tsx`. Modify [NavBar](../../../components/common/NavBar.tsx), [BoardList](../../../components/home/BoardList.tsx), [HomeProvider](../../../components/home/HomeProvider.tsx), and their tests. Update [design.pen](../../design.pen) through the Pen tools only.

**Interfaces:** The team page uses `fetchTeams`, `fetchTeamMembers`, and the authorized board list. Team client components receive `team: TeamWithRole`; members receive `initialMembers: TeamMemberView[]`. Give `BoardList` optional `teamId?: string` and `canCreate?: boolean` props while retaining existing dashboard defaults. Provide only the selected team's authorized board rows to its `HomeProvider`.

- [x] Before UI code, load the accessibility-lead, relevant Next.js/state/UI skills, and the existing design context. Add desktop and narrow-screen team mockups to the existing workspace design: team list, Boards, Members, invite link management, invitation acceptance, and deletion choices. Reuse current components and colors; do not modify the open canvas in another worktree.
- [x] Add focused UI tests for empty teams, member versus owner controls, one direct-plus-inherited person, source labels, last-owner errors, long names, repeated submission, failed save without lost input, and keyboard focus. Test switching between two teams and the dashboard without retained boards from the previous page.
- [x] Run the new `components/team/*.test.tsx` cases plus `components/common/NavBar.test.tsx` and `components/home/HomeProvider.test.tsx`; confirm the missing flows fail.
- [x] Implement Teams navigation on desktop and mobile. Team detail uses Boards, Members, and Settings views. Gate server data by membership; hiding a control is not authorization. Existing-user add uses exact email lookup and sends no invitation email. All mutations show pending, error, and success states and refresh current server data.
- [x] Invite management uses the existing expiry labels and dialog controls. Show a copy action for the newly created URL, with an explanation that it is available only now. After reload, list link metadata and revoke actions. A member-removal confirmation explains retained direct access and the possibility of rejoining with a valid link.
- [x] Update board provider initialization for navigation and server refresh without leaking the previous team's list. Keep post drafts and unrelated UI state outside roster refresh. Task 8 adds the Delete team entry and its dialog together; do not import an unimplemented dialog in this task.
- [x] Run focused tests and required checks. Commit as `feat: add team management screens`.

### Task 8: Delete a team or preserve its boards as personal boards

**Files:** Create `lib/db/teamDeletion.ts`, `lib/actions/team/delete.ts`, `lib/actions/team/delete.test.ts`, `components/team/DeleteTeamDialog.tsx`, and its test. Wire it into `components/team/TeamSettings.tsx` from Task 7.

**Interfaces:** `previewTeamDeletionAction(raw: unknown): Promise<TeamDeletionPreview>` takes `{ teamId }`. `deleteTeamAction(raw: unknown): Promise<TeamDeletionResult>` validates `TeamDeletionInput`. The DB function is `deleteTeam(input: TeamDeletionInput, actorId: string): Promise<TeamDeletionResult>`. It rechecks the actor and all affected rows in one write transaction. The dialog receives `teamId: string` and calls preview when opened.

- [x] Seed active and archived Team boards, another team's board, a Private board, posts, votes, tasks, direct members, board links, and team links. For `mode: 'personal'`, assert all affected boards remain with Private visibility and null team ID, the acting owner has direct Owner access to every board, existing direct grants and content remain, and team rows disappear.
- [x] For `mode: 'delete'`, assert affected boards and dependent content disappear, unrelated boards remain byte-for-byte unchanged, and team membership and invite rows disappear. Assert rejection for a wrong confirmation name, unsupported mode, duplicate or substituted board IDs, a revoked owner, and an anonymous account.
- [x] Add a transaction failure after a board update/delete using the existing database test pattern; assert complete rollback of boards, owner grants, links, and team. Change the board set between preview and submit, including a same-count replacement; assert rejection with a fresh-preview message. Test an empty team and deletion by its sole owner.
- [x] Run `pnpm test --runInBand --runTestsByPath lib/actions/team/delete.test.ts components/team/DeleteTeamDialog.test.tsx`; confirm new operations are not implemented.
- [x] Implement explicit transactional branches. Personal mode upserts the actor's Owner grant without lowering other owners, clears team association, preserves creator metadata and board invite links, then deletes the team. Delete mode explicitly deletes attached boards before the team; rely on the existing dependent-data cascades. Keep the board-to-team restriction.
- [x] The dialog requires a board-handling choice when boards exist and never defaults to permanent board deletion. Show active/archived counts, account receiving ownership, retained direct sharing, and inherited access loss. Permanent deletion requires the team name and **Delete team and boards**. Empty teams use one simple confirmation. Disable repeats, keep the dialog on failure, and route to `/board` after personal conversion or `/team` after deletion.
- [x] Run focused tests and required checks. Commit as `feat: delete teams or preserve their boards`.

### Task 9: Verify the whole feature and prepare release handoff

**Files:** Create `tests/e2e/local/team.spec.ts`; extend [dedicated Ably tests](../../../tests/e2e/ably/transport.spec.ts) for inherited access. Update [local E2E instructions](../../../tests/e2e/README.md) with actual evidence and the approved spec with the final implemented details. Change [local Playwright config](../../../playwright.local.config.ts) only if needed to include the new suite.

- [x] Add local journeys for signup-to-invite return, registered join, temporary guest rejection/upgrade, owner/member boundaries, direct access surviving team removal, inherited access disappearing, both deletion choices, and the unchanged board invite flow. Use two browser contexts, unique accounts, active and archived boards, and SQL assertions through the existing isolated fixtures.
- [x] Run focused Jest cases, then `pnpm lint`, `npx tsc --noEmit`, and `pnpm test --runInBand`. Expected: exit code 0, no type/lint errors, and all affected behavior tests passing. Do not invent pass counts in advance.
- [x] Run `pnpm test:e2e:local --slot 0` in a clean isolated worktree, with Node 24+, pnpm 11.25.0, Docker 29+, and no Next `.env` files. Expected: the existing and new local journeys pass after replaying all migrations. Inspect desktop and narrow-screen UI, keyboard operation, error states, and screenshots in one bounded pass; correct defects and verify the corrections.
- [x] Assess dedicated Ably execution. An approved dedicated key was unavailable, so the service test was not run and is not a pass. Run `pnpm test:e2e:ably --slot 2` with an approved key before release. A local relay pass is not proof of real Ably behavior; CAPTCHA checks remain separate.
- [x] Get the repository's security and database reviewers to inspect the final branch, focusing on query coverage, guest restrictions, token handling, concurrent owner changes, migration SQL, and complete rollback. Address material findings and rerun only checks justified by changes.
- [x] Record checks and remaining environment limits, inspect the final diff, and prepare the release handoff. Do not merge, deploy, or apply production migrations from this plan. Before release, use the project's normal migration process and verify the actual migration history and inconsistent-data preflight.

Task 9 is complete. The final scoped reviews approved the fixes for all three Important findings. The [local E2E instructions](../../../tests/e2e/README.md) and [team specification](../specs/2026-11-27-team-feature-design.md) record the checks, provenance, and remaining release limits.

## Plan review

- The tasks cover every screen, access path, invitation stage, member change, board move, deletion branch, and acceptance check in the approved specification.
- Direct storage and effective roster interfaces are separate. No task depends on inherited users having direct membership IDs.
- The five Review Focus cases are assigned to executable tests above.
- Visual mockups are part of Task 7; no new visual direction is required.
- This plan tracks execution; the linked verification documents record the results and limits.

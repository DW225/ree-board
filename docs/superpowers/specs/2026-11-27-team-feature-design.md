# Team feature design

## Implemented transport and verification details — 2026-11-28

Authentication runs outside expected-error conversion in the new team CRUD/link actions, so authentication redirects propagate. Authenticated operations return typed success/data or safe expected-error codes. Database guards still throw inside their transaction; actions convert errors only after rejection. Clients show static messages for expected failures and generic messages for unknown failures. Deletion retains its separate typed result contract. This does not change unrelated board actions or create a general permission framework.

Confirmation mail uses the app-supplied callback URL after Supabase validates it against its redirect allow list. Sign-up always supplies `/api/auth/callback?next=<encoded safe path>` on the current app origin; the template appends the trusted `token_hash` and `type`. This supports approved local and preview origins that differ from the Site URL. When Supabase falls back to the Site URL, the template uses its callback with the default board destination. Existing `return_to` links remain accepted only on the callback's own origin and canonical path, with exactly one safe `next` and no other parameters, credentials or fragment. Duplicate auth/return fields, mixed code/hash credentials and conflicting outer `next` are rejected before any Auth call. Completing authentication does not join a team. Hosted deployment origins must be in the Supabase redirect allow list; this change does not add origins or modify hosted settings.

The complete isolated local production run at `189bab7` passed 12 cases after the final board creation and move fixes. The two confirmed route destinations share a local mount-only H1 handoff for BODY/disconnected focus, preserve connected focus and Team refresh behavior, and add no global navigation listener. Local implementation and final scoped reviews are complete. Evidence, service boundaries and release prerequisites are in the [local E2E instructions](../../../tests/e2e/README.md). Verify hosted confirmation-template/redirect parity before release; hosted configuration was not inspected or changed. Dedicated real Ably execution, remote Turso behavior, minimum browser versions and real assistive-technology speech are not established by the local result. The production migration remains outstanding.

Teams let a registered group share retrospective boards without adding each person to every board. The feature extends the current Next.js, Supabase, Drizzle, Ably, and Preact Signals architecture.

The user approved this specification for implementation planning on 2026-11-28. The product rules below are confirmed, including ownership after moving boards to personal. Engineering defaults are listed separately. This specification defines behavior and implementation scope; it does not authorize a production migration.

## Confirmed decisions

- Use team invite links. Do not send team invitation emails or build a pending email invitation list.
- A person must create an account or sign in before joining. A temporary guest account cannot join a team.
- Team members can post and vote on all boards assigned to their team. Existing rules for editing posts and board state still apply.
- Team owners can manage those Team boards.
- Private boards keep their separate access rules.
- Removing a person from a team removes inherited access and keeps their separate direct board grants.
- When deleting a team, an owner chooses to delete its boards with it or move those boards to personal boards.
- When boards move to personal during team deletion, the owner performing the deletion becomes a direct owner of every moved board. Existing direct owners and members remain.

## Approaches

Email invitations would require email delivery, recipient matching, and pending invitation management. The user chose shared links, which fit the existing board invitation workflow.

For board access, copying team members into every board would create two membership records that must stay synchronized. The proposed implementation calculates access from current team membership and direct board membership. This avoids copying inherited access into board records. This is an engineering recommendation, subject to design approval.

Use the existing app and design components. Do not introduce another auth system, permission framework, mail service, or realtime service.

## Team roles and actions

Keep the existing `owner` and `member` team roles. Any registered user can create a team and becomes its first owner. Creation must save the team and owner membership in one transaction.

| Action                                             | Team owner                         | Team member                            |
| -------------------------------------------------- | ---------------------------------- | -------------------------------------- |
| View the team, its members, and its Team boards    | Yes                                | Yes                                    |
| Post and vote on Team boards                       | Yes                                | Yes                                    |
| Manage Team boards and their direct access         | Yes                                | Only with a separate board owner grant |
| Create a Team board or move a board into this team | Yes                                | No                                     |
| Rename the team                                    | Yes                                | No                                     |
| Add existing users and manage invite links         | Yes                                | No                                     |
| Remove members or change team roles                | Yes                                | No                                     |
| Leave the team                                     | If another owner remains           | Yes                                    |
| Delete the team                                    | Subject to the deletion rule below | No                                     |

The creation and management limits in this table are proposed defaults. Board management must use the existing Owner permissions; membership does not remove post validation or other business rules.

The last team owner cannot leave, be removed, or be demoted. Recheck the acting user's role and the remaining owner count in the same write transaction. Apply this guard to local account deletion paths as well. The last-owner guard does not block an authorized deletion of the whole team through the explicit deletion flow. Deletion through an external auth administration system needs an explicit cleanup policy before it is connected to this feature.

## Board access

Private boards use direct board membership only. A Team board must have a valid team ID. For a registered user on a Team board, calculate the strongest valid grant:

- Team Owner grants Board Owner permissions.
- Team Member grants Board Member permissions.
- A direct board grant remains an independent source of access.

For example, a direct Board Guest who is also a Team Member has Member permissions on that Team board. A user outside the team can still have direct Board Member access. Temporary guest accounts receive no team grant and remain read-only.

Removing or leaving a team removes inherited access only. Direct board grants remain. Show this effect in the removal confirmation and identify the affected boards that the acting owner can manage. Do not describe team removal as removal of all board access.

Show one person once in a board member list, with their effective role and access sources. Use labels such as **Via Product Team** and **Direct board access**. A board role control changes only a direct grant. It cannot lower inherited permissions. A person with team access must be managed through the team for that source of access.

New Team boards need no direct owner row for their creator: team owners already provide ownership. This prevents an accidental permanent grant after a team owner leaves. Existing direct grants on boards moved into a team remain visible and independent.

Keep private defaults in the global Create Board form. Creating a board from a team's Boards tab preselects that team and Team visibility. Team selection is required only for Team visibility; the available teams are those where the user is an owner.

Moving a board requires effective Owner access on the source and Team Owner access on the destination. Moving a Team board to Private must create or retain direct Owner access for the acting user in the same transaction. Retain other direct grants, remove inherited access, and show the access change before saving. Never leave a Private board without an owner.

## Adding people and invite links

An owner can add a registered user through an exact account lookup, following the existing board member workflow. This sends no email. Return only the fields needed to select the account; do not expose a public user directory. If no registered account exists, offer **Create invite link**.

An owner can create and revoke team invite links. Each link grants Member access only. Promotion to Owner is a separate owner action. Reuse the board link expiry choices, progress messages, copy feedback, empty state, and revoke confirmation.

The join flow is:

1. Open the team invitation route, proposed as `/team/invite/[token]`.
2. Validate the link. Show the team name and Member role, without listing members or board contents.
3. If needed, sign in, create an account, or complete the existing guest account upgrade flow.
4. Return to the same invitation. Show **Join team** for a registered account.
5. On submission, verify the account, current link, expiry, and team again on the server. Add membership as Member in one transaction.
6. Open the team's Boards tab. If already a member, open the team without adding a duplicate or changing the current role.

Opening a link, previewing it, or completing sign-in must not create membership by itself. Preserve the invitation through password sign-in, OTP sign-in, account verification, and guest upgrade. Use the existing safe local redirect validation. Keep password recovery behavior intact.

Use the existing unique team and user constraint to make repeated joins safe. A link can be used by multiple registered people until it expires or is revoked. A concurrent revoke or team deletion must prevent a later membership insert; validate and insert in the same transaction. Reject expiry at or before the current time.

Revocation stops future joins and leaves existing members in place. A removed member can rejoin through a still-valid shared link. The removal confirmation must explain this and offer the owner the link management action. A ban list is outside the first version.

Do not add email delivery for invitations. Existing authentication and account verification emails remain part of sign-in and registration.

## Data changes

Reuse the existing team, team membership, and board team-ID definitions in [schema.ts](../../../db/schema.ts). Preserve Nano IDs, foreign keys, relations, and membership uniqueness.

The current `team_invitation` definition requires an email. Adapt it to reusable team links with a new forward migration:

- Remove the email field, its normalization check, and team-plus-email uniqueness.
- Keep the team ID, unique token hash, creator, creation time, and expiry. Allow a null expiry if the existing never-expire choice is retained.
- Index the team ID for owner link lists after removing the composite email index.
- Keep team deletion cascading to its links and memberships. Keep the board-to-team deletion restriction as a guard. The explicit team deletion operation must delete or detach all referenced boards before deleting the team.

Engineering default: generate a high-entropy token with the existing Nano ID dependency and store only its hash. Return the full URL once on creation so the owner can copy it. On later visits, show creation time, creator, expiry, and revoke controls. An owner creates a new link if they need another copy. This is a deliberate difference from the current board link list, which stores recoverable tokens.

Do not rewrite [0009_salty_satana.sql](../../../drizzle/0009_salty_satana.sql). Check migration history and any existing invitation records before producing the forward migration. Preserve compatible records and invalidate old invitation tokens explicitly if a change could turn a recipient-specific invitation into a shared link.

Before enforcing visibility and team-ID consistency, find legacy boards labeled Team without a team ID. Proposed rollout: change those labels to Private while preserving all direct memberships and board contents. Never assign an existing board to a team automatically. Review any other inconsistent rows before migration instead of guessing the intended team.

## Screens and states

Extend the established light interface in [design.pen](../../design.pen). Reuse its navigation, board cards, forms, member rows, and dialogs. Do not redesign unrelated screens.

| Surface                       | Main task and required states                                                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Teams page                    | List the current user's teams and role; Create team; no teams, loading, and retry states.                                                                                                |
| Team Boards tab               | Show accessible Team boards; owners can create or move a board; no boards, loading, and error states.                                                                                    |
| Team Members tab              | Show names and roles; owners add users, open invite links, change roles, or remove a member; show the last-owner restriction.                                                            |
| Team settings                 | Rename; Leave team; owner-only Delete team.                                                                                                                                              |
| Delete team dialog            | Show active and archived board counts; choose Move boards to personal or Delete team and boards; explain data and access effects; confirm, show progress, and allow retry after failure. |
| Team invite links dialog      | Create, copy the newly created link, list active and expired links, revoke, and show errors. No email invitation field.                                                                  |
| Team invitation page          | Invalid or expired link, sign-in required, guest upgrade required, ready to join, joining, already joined, and retry states.                                                             |
| Board create and edit dialogs | Team selector and an explanation of who gains or loses access when visibility or team changes.                                                                                           |
| Board member dialog           | One row per person with direct and inherited sources; explain permissions that cannot be changed here.                                                                                   |

Use readable team names; trim input and propose a 1 to 100 character limit. Allow duplicate team names and use IDs for identity. Search and pagination can follow existing components and expected data size; do not add a global account directory.

On small screens, use one content column and retain all member and board actions. Forms need visible labels, keyboard access, focus return after dialogs, accessible error messages, and announced success. Long names must wrap or truncate without hiding controls. Disable repeated submissions and show progress. Preserve form values on failure.

## Architecture integration

Keep business authorization on the server. Use `actionWithAuth` for team mutations with explicit registered-user and team-role checks. Continue using `rbacWithAuth` for board mutations after it receives the effective board role. Validate all untrusted input with Zod.

| Current area                                                                                                                                                                    | Required change                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Board queries](../../../lib/db/board.ts)                                                                                                                                       | List the union of direct and team board access without duplicate boards. Include inherited ownership in owner board lists.                                                        |
| [Member queries](../../../lib/db/member.ts) and [auth wrappers](../../../lib/actions/actionWithAuth.ts)                                                                         | Calculate effective roles consistently. Keep direct records separate from the derived roster. Recheck authorization and owner invariants inside writes.                           |
| [Board content](../../../components/board/BoardContentWrapper.tsx)                                                                                                              | Authorize before loading protected board data. Use effective roles for read-only and owner controls.                                                                              |
| [Member actions](../../../lib/actions/member/action.ts)                                                                                                                         | Update transaction checks that currently assume a direct owner row. Import only selected direct memberships; do not silently convert inherited memberships into permanent grants. |
| [User profile queries](../../../lib/db/user.ts)                                                                                                                                 | Permit the minimum profile data needed for shared team and effective board membership. Keep unrelated users and email data protected.                                             |
| [Ably token route](../../../app/api/ably/token/route.ts)                                                                                                                        | Generate subscribe-only capabilities from the same authorized board set. Keep `board:{boardId}` channel names and deny users with no authorized boards.                           |
| [Board link route](../../../app/api/board/[boardId]/links/route.ts)                                                                                                             | Recognize inherited board owners. Keep the existing board invitation route and behavior separate from team membership.                                                            |
| [Sign-in form](../../../components/landing/auth/useAuthForm.ts), [callback](../../../app/api/auth/callback/route.ts), and [redirect validation](../../../lib/utils/redirect.ts) | Carry a validated team invitation destination through every supported authentication path. The current form sends successful users to the board list.                             |
| Board and member signals, rosters, avatars, task assignment, and filters                                                                                                        | Consume effective role and roster data. Refresh after access changes; never use client state as authorization. Update affected types and fixtures.                                |

Do not add a team realtime channel for the first version. Team pages refresh after a successful change and on return. Board access is checked again on each server request. Refresh role and roster data when returning to a board or renewing realtime authorization. If access is lost, clear protected state and leave the board; if permissions decrease, refresh the controls.

The current Ably token lifetime is 60 seconds. Retaining it means a removed user can receive events permitted by an already-issued token until expiry. Server reads and writes must reject removed grants on subsequent requests. Already-delivered data cannot be recalled. This bounded realtime delay must be an accepted release condition; immediate revocation requires a separate implementation decision.

## Team deletion

An owner chooses one of two actions when deleting a team with boards. One choice applies to all boards currently assigned to that team, including archived boards. The dialog shows the team name, affected board count, and consequences before submission. Require an explicit choice; do not preselect permanent board deletion.

### Move boards to personal and delete team

Use the existing Private visibility for personal boards; do not add a new board type. Set each board's visibility to Private and clear its team ID. Preserve board IDs, URLs, active or archived state, original creator metadata, posts, votes, tasks, direct membership, and board-specific invite links.

Give the owner performing the deletion direct Owner access to every moved board. Preserve other direct owners and members. This uses the same ownership rule as an ordinary move to Private and prevents boards without an owner. Keep the original creator metadata unchanged; direct membership defines current ownership.

Inherited team access ends. Other people keep access only through their direct board grants. Do not copy the whole team roster into the boards. Explain in the dialog that personal boards can remain shared through direct access and existing board invite links.

Save the board updates and owner grants, then delete the team, its memberships, and its team invite links in one transaction. After success, open the personal board list and report how many boards were moved.

### Delete team and boards

Delete the team's boards and their dependent posts, votes, tasks, direct memberships, and board invite links. Then delete the team, its memberships, and its team invite links in the same transaction. Require the owner to enter the team name and select a button labeled **Delete team and boards**. State clearly that board contents are permanently deleted.

Only boards attached to the selected team are affected. Private boards and boards attached to other teams remain unchanged. After success, open the Teams page and confirm deletion.

### Empty teams and transaction checks

For a team with no boards, show a simple Delete team confirmation without a board-handling choice.

Validate the selected action on the server. Recheck registered account status, current team ownership, and all affected board IDs inside the write transaction. If the board set differs from the confirmation preview, stop and ask the owner to review the updated list. Concurrent board creation or moves must not cause unconfirmed board deletion or leave references to the deleted team. If any step fails, roll back the whole operation and preserve the team and boards.

Keep foreign keys enabled. The current generated migration uses SQLite's default board-to-team foreign-key action instead of explicit `RESTRICT`. Both deletion choices must handle the boards explicitly before removing the team; do not change this foreign key to unconditional cascading board deletion. Review the forward migration and test both choices against the migrated database.

## Acceptance checks for implementation

- Registered users can create and join teams. Anonymous and temporary guest accounts cannot perform team operations, even with a valid session.
- Sign-in, registration verification, OTP, and guest upgrade return to the invitation. Invalid external return URLs are rejected.
- Joining checks current validity, handles repeated submissions, preserves existing Owner membership, and fails safely after expiry, revocation, or team deletion.
- Inherited access works in board lists, board pages, mutations, member controls, profiles, task assignment, and Ably capabilities. Private boards and unrelated teams remain protected.
- Direct and inherited grant combinations follow the approved rule, without duplicate roster entries or accidental permanent grants.
- Removing or demoting a team member updates future server permissions; realtime access follows the accepted token expiry limit.
- Concurrent leave, removal, demotion, and account deletion cannot remove the last team owner. Moving a board to Private cannot leave it without an owner.
- Legacy board conversion preserves data and direct access. Moving boards to personal during team deletion preserves content and direct shares, gives the acting owner direct Owner access to every moved board, and ends inherited access.
- Deleting a team and its boards removes their dependent data and leaves unrelated boards unchanged. Both choices include archived boards, handle empty teams, recheck the preview against concurrent changes, and roll back completely on failure.
- New screens cover loading, empty, error, success, keyboard, and small-screen states. Existing board link journeys still work.

Run specific Jest coverage for the new behavior, then the full Jest suite because auth, shared logic, and database behavior change. Run lint and TypeScript checks. Add local E2E checks for registered joining, guest rejection, inherited access, and removal; use only the isolated test services. Get security and database review before release.

## Engineering defaults

The implementation plan uses these engineering defaults:

- Team owners create Team boards and move boards into a team.
- Store only invite token hashes and make the complete URL available for copying only when the link is created.
- Retain the existing maximum 60-second realtime access window after an inherited grant is removed.

The [implementation plan](../plans/2026-11-28-team-feature.md) defines the tasks and checks. Visual mockups are included in its UI task. No application code or production schema changes are part of this specification.

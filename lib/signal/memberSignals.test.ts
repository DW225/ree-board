import { afterEach, expect, it } from "@jest/globals";
import { Role } from "@/lib/constants/role";
import type { MemberSignal } from "@/lib/types/member";
import {
  addMember,
  initializeMemberSignals,
  memberSignal,
  memberSignalInitial,
  membersSignal,
  removeMember,
  updateMemberRole,
} from "./memberSignals";

afterEach(() => {
  initializeMemberSignals([]);
});

it("keeps member consumers in sync through initialization, addition, and removal", () => {
  const owner: MemberSignal = {
    id: "owner-membership",
    userId: "owner-user",
    role: Role.owner,
    username: "Owner",
    directRole: Role.owner,
    teamRole: null,
    teamId: null,
    teamName: null,
  };
  const guest: MemberSignal = {
    id: "guest-membership",
    userId: "guest-user",
    role: Role.guest,
    username: "Guest",
    directRole: Role.guest,
    teamRole: null,
    teamId: null,
    teamName: null,
  };

  initializeMemberSignals([owner]);
  expect(memberSignal.value).toEqual([owner]);
  addMember(guest);
  expect(memberSignal.value).toEqual([owner, guest]);
  updateMemberRole(guest.id, Role.member);
  const updatedGuest = { ...guest, role: Role.member, directRole: Role.member };
  expect(memberSignal.value).toEqual([owner, updatedGuest]);
  removeMember(owner.id);
  expect(memberSignal.value).toEqual([updatedGuest]);
  expect(membersSignal.value).toEqual([updatedGuest]);
  memberSignalInitial([owner]);
  expect(membersSignal.value).toEqual([owner]);
  expect(memberSignal.value).toEqual([owner]);
});

it.each([
  { teamRole: "member" as const, effectiveRole: Role.member },
  { teamRole: "owner" as const, effectiveRole: Role.owner },
])(
  "retains inherited $teamRole access after a direct grant is removed or lowered",
  ({ teamRole, effectiveRole }) => {
    const member: MemberSignal = {
      id: "direct",
      userId: "user",
      username: "User",
      role: Role.owner,
      directRole: Role.owner,
      teamRole,
      teamId: "team",
      teamName: "Product",
    };
    initializeMemberSignals([member]);
    addMember(member);
    expect(membersSignal.value).toHaveLength(1);
    updateMemberRole("direct", Role.guest);
    expect(membersSignal.value[0]).toMatchObject({
      role: effectiveRole,
      directRole: Role.guest,
    });
    removeMember("direct");
    expect(membersSignal.value).toEqual([
      { ...member, id: null, directRole: null, role: effectiveRole },
    ]);
    removeMember(null);
    expect(membersSignal.value).toHaveLength(1);
  }
);

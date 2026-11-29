import type { Member, MemberSignal } from "@/lib/types/member";
import { signal } from "@preact/signals-react";
import { Role } from "@/lib/constants/role";

export const membersSignal = signal<MemberSignal[]>([]);

export const initializeMemberSignals = (members: MemberSignal[]) => {
  membersSignal.value = [
    ...new Map(members.map((member) => [member.userId, member])).values(),
  ];
};

export const addMember = (newMember: MemberSignal) => {
  membersSignal.value = [
    ...membersSignal.value.filter(
      (member) => member.userId !== newMember.userId
    ),
    newMember,
  ];
};

export const removeMember = (memberId: Member["id"] | null) => {
  if (memberId === null) return;
  membersSignal.value = membersSignal.value.flatMap((member) => {
    if (member.id !== memberId) return [member];
    if (member.teamRole === null) return [];
    return [
      {
        ...member,
        id: null,
        directRole: null,
        role: member.teamRole === "owner" ? Role.owner : Role.member,
      },
    ];
  });
};

export const updateMemberRole = (
  memberId: Member["id"] | null,
  role: Member["role"]
) => {
  if (memberId === null) return;
  membersSignal.value = membersSignal.value.map((member) => {
    if (member.id !== memberId) return member;
    let effectiveRole = role;
    if (member.teamRole === "owner") effectiveRole = Role.owner;
    else if (member.teamRole === "member" && role === Role.guest)
      effectiveRole = Role.member;
    return { ...member, directRole: role, role: effectiveRole };
  });
};

// Legacy aliases still used by the board UI and local transport.
export const memberSignalInitial = initializeMemberSignals;
export const memberSignal = membersSignal;

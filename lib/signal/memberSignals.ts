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
  membersSignal.value = membersSignal.value.flatMap((member) =>
    member.id !== memberId
      ? [member]
      : member.teamRole === null
        ? []
        : [
            {
              ...member,
              id: null,
              directRole: null,
              role: member.teamRole === "owner" ? Role.owner : Role.member,
            },
          ]
  );
};

export const updateMemberRole = (
  memberId: Member["id"] | null,
  role: Member["role"]
) => {
  if (memberId === null) return;
  membersSignal.value = membersSignal.value.map((member) =>
    member.id === memberId
      ? {
          ...member,
          directRole: role,
          role:
            member.teamRole === "owner"
              ? Role.owner
              : member.teamRole === "member" && role === Role.guest
                ? Role.member
                : role,
        }
      : member
  );
};

// Legacy aliases still used by the board UI and local transport.
export const memberSignalInitial = initializeMemberSignals;
export const memberSignal = membersSignal;

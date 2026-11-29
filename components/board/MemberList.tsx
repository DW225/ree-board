"use client";

import { AvatarIcon } from "@/components/common/AvatarIcon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectGroup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Role, roleDisplayName } from "@/lib/constants/role";
import { membersSignal } from "@/lib/signal/memberSignals";
import type { User } from "@/lib/types/user";
import type { Member } from "@/lib/types/member";
import type { MemberSignal } from "@/lib/types/member";
import { cn } from "@/lib/utils";
import { useSignals } from "@preact/signals-react/runtime";
import { Check, UserMinus } from "lucide-react";

interface MemberListProps {
  viewOnly: boolean;
  searchTerm: string;
  handleRemoveMember?: (member: MemberSignal) => void;
  handleRoleChange?: (member: MemberSignal, role: Role) => void;
  updatingMemberId?: Member["id"] | null;
  onAssign?: (member: MemberSignal) => void;
  className?: string;
  selectedUserId?: User["id"] | null;
  onSelect?: (member: MemberSignal) => void;
}

function getRoleBadgeStyles(role: Role): string {
  switch (role) {
    case Role.owner:
      return "bg-[#0F172A] text-white";
    case Role.guest:
      return "bg-[#F0FDF4] text-[#16A34A] border border-[#BBF7D0]";
    default: // member
      return "bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]";
  }
}

export default function MemberList({
  viewOnly,
  searchTerm,
  handleRemoveMember,
  handleRoleChange,
  updatingMemberId,
  onAssign,
  className,
  selectedUserId,
  onSelect,
}: Readonly<MemberListProps>) {
  useSignals();

  const term = searchTerm.toLowerCase();
  const members = membersSignal.value.filter(
    (member) => !term || member.username.toLowerCase().includes(term)
  );
  const canRemove = !viewOnly && handleRemoveMember !== undefined;
  const isSelectionMode = onSelect !== undefined;

  if (members.length === 0) {
    return (
      <div className={cn("overflow-y-auto", className)}>
        <div className="rounded-lg border border-[#E2E8F0] px-4 py-6 text-center text-sm text-slate-400">
          {searchTerm ? "No members match your search." : "No members yet."}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("overflow-y-auto", className)}>
      <div className="rounded-lg border border-[#E2E8F0] overflow-hidden">
        {members.map((member, index) => {
          const isLast = index === members.length - 1;
          const isOwner = member.directRole === Role.owner;
          const isSelected = selectedUserId === member.userId;

          const rowContent = (
            <>
              <div className="flex items-center gap-3 min-w-0 overflow-hidden">
                <AvatarIcon userID={member.userId} className="shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#0F172A] truncate">
                    {member.username}
                  </p>
                  <p className="text-xs text-[#64748B] truncate">
                    {[
                      member.teamName ? `Via ${member.teamName}` : null,
                      member.id !== null ? "Direct board access" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!isSelectionMode &&
                !viewOnly &&
                handleRoleChange &&
                member.id !== null ? (
                  <div className="flex flex-col gap-1">
                    <Select
                      value={String(member.directRole)}
                      onValueChange={(value) =>
                        handleRoleChange(member, Number(value) as Role)
                      }
                      disabled={!!updatingMemberId}
                    >
                      <SelectTrigger
                        aria-label={`${member.teamRole ? "Direct role" : "Role"} for ${member.username}`}
                        className="w-[110px] h-8 text-xs"
                      >
                        <SelectValue>
                          {roleDisplayName[member.directRole ?? member.role]}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {[Role.owner, Role.member, Role.guest].map((role) => (
                            <SelectItem
                              key={role}
                              value={String(role)}
                              disabled={
                                member.teamRole !== null &&
                                role >
                                  (member.teamRole === "owner"
                                    ? Role.owner
                                    : Role.member)
                              }
                            >
                              {roleDisplayName[role]}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    {member.teamRole !== null && (
                      <span className="text-xs text-[#64748B]">
                        Effective role: {roleDisplayName[member.role]}
                      </span>
                    )}
                    {updatingMemberId === member.id && (
                      <output className="text-xs text-[#64748B]">
                        Saving role...
                      </output>
                    )}
                  </div>
                ) : (
                  <span
                    className={cn(
                      "text-xs font-medium px-2.5 py-0.5 rounded-full whitespace-nowrap",
                      getRoleBadgeStyles(member.role)
                    )}
                  >
                    {roleDisplayName[member.role]}
                  </span>
                )}

                {!isSelectionMode &&
                  canRemove &&
                  member.id !== null &&
                  !isOwner && (
                    <button
                      type="button"
                      disabled={!!updatingMemberId}
                      onClick={() => {
                        handleRemoveMember(member);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#E2E8F0] bg-white text-xs font-medium text-[#EF4444] hover:bg-red-50 transition-colors"
                    >
                      <UserMinus className="size-3.5" />
                      Remove
                    </button>
                  )}

                {!isSelectionMode && !viewOnly && onAssign && (
                  <button
                    type="button"
                    onClick={() => onAssign(member)}
                    className="px-3 py-1.5 rounded-md border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] hover:bg-slate-50 transition-colors"
                  >
                    Assign
                  </button>
                )}

                {isSelectionMode && isSelected && (
                  <Check className="w-[18px] h-[18px] text-[#6366F1] shrink-0" />
                )}
              </div>
            </>
          );

          return (
            <div key={member.userId}>
              {isSelectionMode ? (
                <button
                  type="button"
                  onClick={() => onSelect(member)}
                  className={cn(
                    "flex items-center justify-between gap-2 px-4 py-3 w-full text-left transition-colors",
                    isSelected ? "bg-[#F8FAFC]" : "hover:bg-slate-50"
                  )}
                >
                  {rowContent}
                </button>
              ) : (
                <div className="flex items-center justify-between gap-2 px-4 py-3">
                  {rowContent}
                </div>
              )}
              {!isLast && <div className="h-px bg-[#E2E8F0]" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

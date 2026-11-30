"use client";

import { teamData, TeamFeedbackError } from "@/lib/utils/teamResult";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import AddTeamMembers from "./AddTeamMembers";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  removeTeamMemberAction,
  updateTeamMemberRoleAction,
} from "@/lib/actions/team/action";
import type { TeamMemberView, TeamRole, TeamWithRole } from "@/lib/types/team";
import type { User } from "@/lib/types/user";

interface TeamMembersProps {
  team: TeamWithRole;
  initialMembers: TeamMemberView[];
  currentUserId: User["id"];
}
export default function TeamMembers({
  team,
  initialMembers,
  currentUserId,
}: Readonly<TeamMembersProps>) {
  const router = useRouter();
  const [removing, setRemoving] = useState<TeamMemberView | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, startTransition] = useTransition();
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const removed = useRef(false);
  function run(message: string, action: () => Promise<void>, success: string) {
    if (busy.current) return;
    busy.current = true;
    setError("");
    setStatus(message);
    startTransition(async () => {
      try {
        await action();
        setStatus(success);
      } catch (cause) {
        setError(
          cause instanceof TeamFeedbackError
            ? cause.message
            : "Could not change members. Please try again."
        );
        setStatus("");
      } finally {
        busy.current = false;
      }
    });
  }
  return (
    <section className="space-y-5">
      <h2
        ref={heading}
        tabIndex={-1}
        className="text-xl font-semibold text-slate-900"
      >
        Members
      </h2>
      {team.role === "owner" && (
        <AddTeamMembers
          key={team.id}
          teamId={team.id}
          members={initialMembers}
          disabled={pending}
        />
      )}
      <p role="alert" className="text-sm text-red-700">
        {error}
      </p>
      <output className="block text-sm text-slate-600">
        {status ||
          `${initialMembers.length} ${initialMembers.length === 1 ? "member" : "members"} loaded.`}
      </output>
      {initialMembers.length === 0 ? (
        <p className="text-sm text-slate-600">No members.</p>
      ) : (
        <ul
          aria-busy={pending}
          className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white"
        >
          {initialMembers.map((member) => (
            <li
              key={member.id}
              className="flex flex-wrap items-center gap-3 p-4"
            >
              <span className="min-w-0 flex-1 basis-40 wrap-break-word font-medium text-slate-900">
                {member.username}
              </span>
              {team.role === "owner" ? (
                <>
                  <Select
                    value={member.role}
                    disabled={pending}
                    onValueChange={(role: TeamRole) =>
                      run(
                        "Updating role...",
                        async () => {
                          teamData(
                            await updateTeamMemberRoleAction({
                              teamId: team.id,
                              userId: member.userId,
                              role,
                            })
                          );
                          router.refresh();
                          heading.current?.focus();
                        },
                        "Member role updated."
                      )
                    }
                  >
                    <SelectTrigger
                      aria-label={`Role for ${member.username}`}
                      className="w-32 border-slate-500"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem
                        className="focus:ring-2 focus:ring-inset focus:ring-slate-500"
                        value="owner"
                      >
                        Owner
                      </SelectItem>
                      <SelectItem
                        className="focus:ring-2 focus:ring-inset focus:ring-slate-500"
                        value="member"
                      >
                        Member
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    disabled={pending}
                    aria-label={`Remove ${member.username}`}
                    onClick={(event) => {
                      opener.current = event.currentTarget;
                      removed.current = false;
                      setError("");
                      setStatus("");
                      setRemoving(member);
                    }}
                  >
                    Remove
                  </Button>
                </>
              ) : (
                <span className="text-sm text-slate-600">
                  {member.role === "owner" ? "Owner" : "Member"}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={!!removing}
        onOpenChange={(open) => {
          if (!open && !busy.current) setRemoving(null);
        }}
      >
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (removed.current) heading.current?.focus();
            else opener.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="wrap-break-word">
              Remove {removing?.username}?
            </DialogTitle>
            <DialogDescription>
              This person keeps any direct board access. They can rejoin with a
              valid invitation link. At least one owner must remain.
            </DialogDescription>
          </DialogHeader>
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
          <output className="block text-sm text-slate-600">{status}</output>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => setRemoving(null)}
            >
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() => {
                if (!removing) return;
                run(
                  "Removing member...",
                  async () => {
                    teamData(
                      await removeTeamMemberAction({
                        teamId: team.id,
                        userId: removing.userId,
                      })
                    );
                    removed.current = true;
                    setRemoving(null);
                    if (removing.userId === currentUserId) router.push("/team");
                    router.refresh();
                  },
                  "Member removed. Direct board access is unchanged."
                );
              }}
            >
              Confirm removal
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

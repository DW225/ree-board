"use client";

import { teamData, TeamFeedbackError } from "@/lib/utils/teamResult";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { leaveTeamAction, renameTeamAction } from "@/lib/actions/team/action";
import type { TeamWithRole } from "@/lib/types/team";
import { TeamNameSchema } from "@/lib/utils/validation/team";
import DeleteTeamDialog from "./DeleteTeamDialog";

export default function TeamSettings({
  team,
}: Readonly<{ team: TeamWithRole }>) {
  const router = useRouter();
  const [name, setName] = useState(team.name);
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState("");
  const [status, setStatus] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [pending, startTransition] = useTransition();
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLOutputElement>(null);
  function mutate(leave: boolean) {
    if (busy.current) return;
    const parsed = TeamNameSchema.safeParse(name);
    if (!leave && !parsed.success) {
      setNameError("Enter a team name with 1 to 100 characters.");
      input.current?.focus();
      return;
    }
    busy.current = true;
    setError("");
    if (!leave) setNameError("");
    setStatus(leave ? "Leaving team..." : "Saving team name...");
    startTransition(async () => {
      try {
        if (leave) {
          teamData(await leaveTeamAction({ teamId: team.id }));
          setStatus("You left the team. Opening Teams...");
          router.push("/team");
        } else {
          teamData(
            await renameTeamAction({
              teamId: team.id,
              name: parsed.success ? parsed.data : name,
            })
          );
          setStatus("Team name saved.");
          feedback.current?.focus();
        }
        router.refresh();
      } catch (cause) {
        setError(
          cause instanceof TeamFeedbackError
            ? cause.message
            : "Could not save the change. Please try again."
        );
        setStatus("");
        if (!leave) input.current?.focus();
      } finally {
        busy.current = false;
      }
    });
  }
  return (
    <section className="max-w-2xl space-y-6">
      <h2 className="text-xl font-semibold text-slate-900">Settings</h2>
      {team.role === "owner" ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            mutate(false);
          }}
          aria-busy={pending}
        >
          <Label htmlFor="team-name">Team name</Label>
          <Input
            ref={input}
            id="team-name"
            required
            maxLength={100}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setNameError("");
            }}
            readOnly={pending}
            aria-invalid={!!nameError}
            aria-describedby={nameError ? "team-name-error" : undefined}
            className="border-slate-500"
          />
          <Button disabled={pending} type="submit">
            Save name
          </Button>
        </form>
      ) : (
        <p className="text-sm text-slate-600">
          Only owners can change the team name and manage invitation links.
        </p>
      )}
      <p id="team-name-error" role="alert" className="text-sm text-red-700">
        {nameError}
      </p>
      <p role="alert" className="text-sm text-red-700">
        {error}
      </p>
      <output
        ref={feedback}
        tabIndex={-1}
        className="block text-sm text-slate-600"
      >
        {status}
      </output>
      <Dialog
        open={leaving}
        onOpenChange={(open) => {
          if (!busy.current) setLeaving(open);
        }}
      >
        <DialogTrigger asChild>
          <Button variant="outline" disabled={pending}>
            Leave team
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Leave team?</DialogTitle>
            <DialogDescription>
              You keep any direct board access. You can rejoin with a valid
              invitation link. At least one owner must remain.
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
              onClick={() => setLeaving(false)}
            >
              Cancel
            </Button>
            <Button disabled={pending} onClick={() => mutate(true)}>
              Confirm leave
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {team.role === "owner" && <DeleteTeamDialog teamId={team.id} />}
    </section>
  );
}

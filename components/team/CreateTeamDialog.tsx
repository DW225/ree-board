"use client";

import { teamData, TeamFeedbackError } from "@/lib/utils/teamResult";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createTeamAction } from "@/lib/actions/team/action";
import { TeamNameSchema } from "@/lib/utils/validation/team";

export default function CreateTeamDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, startTransition] = useTransition();
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  function submit() {
    if (busy.current) return;
    const parsed = TeamNameSchema.safeParse(name);
    if (!parsed.success) {
      setNameError("Enter a team name with 1 to 100 characters.");
      input.current?.focus();
      return;
    }
    busy.current = true;
    setError("");
    setNameError("");
    setStatus("Creating team...");
    startTransition(async () => {
      try {
        const team = teamData(await createTeamAction({ name: parsed.data }));
        setStatus("Team created. Opening team...");
        router.push(`/team/${team.id}`);
        router.refresh();
      } catch (cause) {
        setError(
          cause instanceof TeamFeedbackError
            ? cause.message
            : "Could not create team. Please try again."
        );
        setStatus("");
        input.current?.focus();
      } finally {
        busy.current = false;
      }
    });
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy.current) setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button>Create team</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create team</DialogTitle>
          <DialogDescription>
            Share boards with registered team members.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="space-y-4"
          aria-busy={pending}
        >
          <Label htmlFor="create-team-name">Team name</Label>
          <Input
            ref={input}
            id="create-team-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setNameError("");
            }}
            required
            maxLength={100}
            readOnly={pending}
            aria-invalid={!!nameError}
            aria-describedby={nameError ? "create-team-name-error" : undefined}
            className="border-slate-500"
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Create team
            </Button>
          </div>
        </form>
        <p
          id="create-team-name-error"
          role="alert"
          className="text-sm text-red-700"
        >
          {nameError}
        </p>
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
        <output className="block text-sm text-slate-600">{status}</output>
      </DialogContent>
    </Dialog>
  );
}

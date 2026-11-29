"use client";

import { teamData, TeamFeedbackError } from "@/lib/utils/teamResult";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createTeamAction,
  getOwnedTeamsAction,
} from "@/lib/actions/team/action";
import type { Team } from "@/lib/types/team";
import { TeamNameSchema } from "@/lib/utils/validation/team";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

interface BoardTeamSelectProps {
  value: Team["id"] | null;
  onChange: (teamId: Team["id"]) => void;
  currentTeamId?: Team["id"] | null;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}

function teamLoadMessage(teams: Pick<Team, "id" | "name">[] | null): string {
  if (teams === null) return "Loading teams...";
  if (teams.length === 0) return "You do not own any destination teams.";
  return `${teams.length} teams loaded.`;
}

export default function BoardTeamSelect({
  value,
  onChange,
  currentTeamId,
  disabled,
  onBusyChange,
}: Readonly<BoardTeamSelectProps>) {
  const id = useId();
  const createButton = useRef<HTMLButtonElement>(null);
  const teamTrigger = useRef<HTMLButtonElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const loadStatus = useRef<HTMLOutputElement>(null);
  const creationFocus = useRef<"team" | "create" | null>(null);
  const [teams, setTeams] = useState<Pick<Team, "id" | "name">[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [createError, setCreateError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    getOwnedTeamsAction()
      .then((result) => {
        if (active) setTeams(teamData(result));
      })
      .catch(() => {
        if (active) setLoadError("Could not load teams. Please try again.");
      });
    return () => {
      active = false;
    };
  }, [retry]);

  useEffect(() => {
    if (document.activeElement !== loadStatus.current) return;
    if (loadError) {
      retryButton.current?.focus();
      return;
    }
    if (teams !== null) {
      const target = teams.length === 0 ? createButton : teamTrigger;
      target.current?.focus();
    }
  }, [loadError, teams]);

  useEffect(() => {
    if (creating || disabled || saving || !creationFocus.current) return;
    const button =
      creationFocus.current === "team"
        ? teamTrigger.current
        : createButton.current;
    if (!button || button.disabled) return;
    button.focus();
    creationFocus.current = null;
  }, [creating, disabled, saving]);

  const saveTeam = async () => {
    if (saving || disabled) return;
    const parsed = TeamNameSchema.safeParse(name);
    if (!parsed.success) {
      setCreateError("Enter a team name with 1 to 100 characters.");
      return;
    }
    setCreateError("");
    setSaving(true);
    onBusyChange(true);
    try {
      const team = teamData(await createTeamAction({ name: parsed.data }));
      setTeams((current) => [
        ...(current ?? []),
        { id: team.id, name: parsed.data },
      ]);
      onChange(team.id);
      creationFocus.current = "team";
      setCreating(false);
      setName("");
      toast.success("Team created successfully");
    } catch (error) {
      setCreateError(
        error instanceof TeamFeedbackError
          ? error.message
          : "Could not create team. Please try again."
      );
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  };
  const missingCurrent =
    currentTeamId && teams && !teams.some((team) => team.id === currentTeamId);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>
        Team <span aria-hidden="true">(required)</span>
      </Label>
      <output
        ref={loadStatus}
        tabIndex={-1}
        className="block text-sm text-muted-foreground"
      >
        {!loadError && teamLoadMessage(teams)}
      </output>
      <output className="block text-sm text-muted-foreground">
        {saving ? "Creating team..." : ""}
      </output>
      {loadError && (
        <>
          <p role="alert" className="text-sm text-destructive">
            {loadError}
          </p>
          <Button
            ref={retryButton}
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              loadStatus.current?.focus();
              setLoadError("");
              setTeams(null);
              setRetry((value) => value + 1);
            }}
          >
            Retry teams
          </Button>
        </>
      )}
      {!loadError && teams && (
        <>
          <Select
            value={value ?? ""}
            required
            onValueChange={onChange}
            disabled={disabled || saving || teams.length === 0}
          >
            <SelectTrigger
              ref={teamTrigger}
              id={id}
              aria-describedby={`${id}-help`}
            >
              <SelectValue placeholder="Select a team" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {missingCurrent && (
                  <SelectItem value={currentTeamId} disabled>
                    Current team (unchanged)
                  </SelectItem>
                )}
                {teams.map((team) => (
                  <SelectItem key={team.id} value={team.id}>
                    {team.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {missingCurrent
              ? "This board keeps its current team. You can move it to a team you own."
              : "Only teams you own are available as destinations."}
          </p>
          {teams.length === 0 && !creating && (
            <Button
              ref={createButton}
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => setCreating(true)}
            >
              Create team
            </Button>
          )}
          {creating && (
            <div className="flex flex-col gap-2" aria-busy={saving}>
              <Label htmlFor={`${id}-name`}>
                Team name <span aria-hidden="true">(required)</span>
              </Label>
              <Input
                id={`${id}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={100}
                required
                disabled={disabled || saving}
                aria-invalid={!!createError}
                aria-describedby={createError ? `${id}-error` : undefined}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void saveTeam();
                  }
                }}
                autoFocus
              />
              {createError && (
                <p
                  id={`${id}-error`}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {createError}
                </p>
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  disabled={disabled || saving || !name.trim()}
                  onClick={() => void saveTeam()}
                >
                  {saving ? "Creating team..." : "Save team"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled || saving}
                  onClick={() => {
                    creationFocus.current = "create";
                    setCreating(false);
                    setName("");
                    setCreateError("");
                  }}
                >
                  Cancel team creation
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

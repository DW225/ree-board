"use client";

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
import { useSupabaseSession } from "@/hooks/useSupabaseSession";
import {
  deleteTeamAction,
  previewTeamDeletionAction,
} from "@/lib/actions/team/delete";
import { BoardState } from "@/lib/constants/board";
import { TEAM_DELETION_ERROR_MESSAGES } from "@/lib/constants/team";
import type {
  Team,
  TeamDeletionInput,
  TeamDeletionPreview,
} from "@/lib/types/team";

export default function DeleteTeamDialog({
  teamId,
}: Readonly<{ teamId: Team["id"] }>) {
  const router = useRouter();
  const { user } = useSupabaseSession();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<TeamDeletionPreview | null>(null);
  const [mode, setMode] = useState<TeamDeletionInput["mode"] | null>(null);
  const [confirmationName, setConfirmationName] = useState("");
  const [nameError, setNameError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [deleting, startTransition] = useTransition();
  const busy = useRef<"preview" | "delete" | null>(null);
  const previewRequest = useRef(0);
  const title = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pending = loading || deleting;
  async function loadPreview() {
    if (busy.current) return;
    busy.current = "preview";
    const request = ++previewRequest.current;
    setLoading(true);
    title.current?.focus();
    setPreview(null);
    setError("");
    setNameError("");
    setStatus("Loading deletion preview...");
    try {
      const result = await previewTeamDeletionAction({ teamId });
      if (request !== previewRequest.current) return;
      if (!result.success) {
        setError(TEAM_DELETION_ERROR_MESSAGES[result.error]);
        setStatus("");
        return;
      }
      setPreview(result.data);
      setStatus(
        "Deletion preview loaded. Review the current boards before confirming."
      );
    } catch {
      if (request !== previewRequest.current) return;
      setError(TEAM_DELETION_ERROR_MESSAGES.internal);
      setStatus("");
    } finally {
      if (request === previewRequest.current) {
        busy.current = null;
        setLoading(false);
      }
    }
  }
  function changeOpen(value: boolean) {
    if (busy.current === "delete") return;
    setOpen(value);
    if (!value) {
      previewRequest.current++;
      busy.current = null;
      setLoading(false);
      return;
    }
    setMode(null);
    setConfirmationName("");
    return loadPreview();
  }
  function submit() {
    if (busy.current || !preview) return;
    const selected = preview.boards.length === 0 ? "delete" : mode;
    if (!selected) return;
    if (
      selected === "delete" &&
      preview.boards.length > 0 &&
      confirmationName.trim() !== preview.teamName
    ) {
      setNameError(
        "Enter the current team name exactly, including letter case."
      );
      input.current?.focus();
      return;
    }
    busy.current = "delete";
    title.current?.focus();
    setError("");
    setNameError("");
    setStatus("Deleting team...");
    startTransition(async () => {
      try {
        const result = await deleteTeamAction({
          teamId,
          mode: selected,
          expectedBoardIds: preview.boards.map((board) => board.id),
          ...(selected === "delete" && preview.boards.length > 0
            ? { confirmationName: confirmationName.trim() }
            : {}),
        });
        if (!result.success) {
          setError(TEAM_DELETION_ERROR_MESSAGES[result.error]);
          setStatus("");
          return;
        }
        setStatus(
          result.data.mode === "personal"
            ? "Team deleted. Opening your personal boards..."
            : "Team deleted. Opening Teams..."
        );
        router.push(result.data.mode === "personal" ? "/board" : "/team");
        router.refresh();
      } catch {
        setError(TEAM_DELETION_ERROR_MESSAGES.internal);
        setStatus("");
      } finally {
        busy.current = null;
      }
    });
  }
  const boardCount = preview?.boards.length ?? 0;
  const archived =
    preview?.boards.filter((board) => board.state === BoardState.archived)
      .length ?? 0;
  let deleteLabel = "Delete team";
  if (boardCount > 0) {
    deleteLabel =
      mode === "delete"
        ? "Delete team and boards"
        : "Delete team and keep boards";
  }
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="border-red-700 text-red-700 hover:bg-red-50 hover:text-red-800"
        >
          Delete team
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1} className="break-words">
            Delete {preview?.teamName ?? "team"}?
          </DialogTitle>
          <DialogDescription>
            Team memberships and team invitation links will be removed. Review
            what happens to the boards before you confirm.
          </DialogDescription>
        </DialogHeader>
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
        <p
          id="delete-team-name-error"
          role="alert"
          className="text-sm text-red-700"
        >
          {nameError}
        </p>
        <output className="block text-sm text-slate-600">{status}</output>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={loadPreview}
        >
          Refresh preview
        </Button>
        {preview && (
          <form
            className="space-y-4"
            aria-busy={pending}
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {boardCount > 0 ? (
              <>
                <p className="text-sm font-medium text-slate-900">
                  {boardCount} {boardCount === 1 ? "board" : "boards"}:{" "}
                  {boardCount - archived} active, {archived} archived.
                </p>
                <ul
                  tabIndex={0}
                  aria-label="Affected boards"
                  className="max-h-36 space-y-1 overflow-y-auto rounded-sm text-sm text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                >
                  {preview.boards.map((board) => (
                    <li key={board.id} className="break-words">
                      {board.title} ·{" "}
                      {board.state === BoardState.archived
                        ? "Archived"
                        : "Active"}
                    </li>
                  ))}
                </ul>
                <fieldset
                  disabled={pending}
                  className="space-y-3"
                  aria-describedby="delete-team-choice-help"
                >
                  <legend className="mb-2 font-medium text-slate-900">
                    Choose how to handle the boards
                  </legend>
                  <p
                    id="delete-team-choice-help"
                    className="text-sm text-slate-600"
                  >
                    Choose one option. Permanent board deletion cannot be
                    undone.
                  </p>
                  <label className="flex items-start gap-3 rounded-lg border border-slate-500 bg-white p-3">
                    <input
                      type="radio"
                      name="delete-team-board-mode"
                      value="personal"
                      checked={mode === "personal"}
                      required
                      onChange={() => {
                        setMode("personal");
                        setNameError("");
                      }}
                      className="mt-1 size-4 shrink-0 accent-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                    />
                    <span className="space-y-1">
                      <span className="block font-medium text-slate-900">
                        Keep boards as personal boards
                      </span>
                      <span className="block text-sm text-slate-600">
                        Your signed-in account (
                        {user?.email ?? "current account"}) receives direct
                        Owner access to every board. Board content, archived
                        state, current direct sharing, and board invitation
                        links stay. People with only team access lose access.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-3 rounded-lg border border-slate-500 bg-white p-3">
                    <input
                      type="radio"
                      name="delete-team-board-mode"
                      value="delete"
                      checked={mode === "delete"}
                      required
                      onChange={() => {
                        setMode("delete");
                        setNameError("");
                      }}
                      className="mt-1 size-4 shrink-0 accent-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                    />
                    <span className="space-y-1">
                      <span className="block font-medium text-slate-900">
                        Permanently delete boards
                      </span>
                      <span className="block text-sm text-slate-600">
                        All listed boards, posts, votes, tasks, direct grants,
                        and board invitation links will be deleted.
                      </span>
                    </span>
                  </label>
                </fieldset>
                {mode === "delete" && (
                  <div className="space-y-2">
                    <Label htmlFor="delete-team-confirmation">
                      Type {preview.teamName} to confirm
                    </Label>
                    <Input
                      ref={input}
                      id="delete-team-confirmation"
                      value={confirmationName}
                      onChange={(event) => {
                        setConfirmationName(event.target.value);
                        setNameError("");
                      }}
                      required
                      maxLength={100}
                      readOnly={pending}
                      className="border-slate-500"
                      aria-invalid={!!nameError}
                      aria-describedby={
                        nameError ? "delete-team-name-error" : undefined
                      }
                    />
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-slate-600">
                This team has no boards. Delete the team and its memberships and
                invitation links?
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={deleting}
                onClick={() => changeOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                className="bg-red-700 text-white hover:bg-red-800"
                disabled={pending || (boardCount > 0 && !mode)}
              >
                {deleteLabel}
              </Button>
            </div>
          </form>
        )}
        {!preview && (
          <Button
            type="button"
            variant="outline"
            disabled={deleting}
            onClick={() => changeOpen(false)}
          >
            Cancel
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

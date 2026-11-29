"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { updateBoardAction } from "@/lib/actions/board/action";
import { BOARD_DESCRIPTION_MAX_LENGTH } from "@/lib/constants/board";
import { boardsSignal, updateBoard } from "@/lib/signal/boardSignals";
import type { Board } from "@/lib/types/board";
import { boardTitleSchema } from "@/lib/utils/validation";
import { Loader2, Lock, Users, X } from "lucide-react";
import type { KeyboardEvent } from "react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import BoardTeamSelect from "./BoardTeamSelect";

interface EditBoardDialogProps {
  boardId: Board["id"];
  currentTitle: Board["title"];
  currentDescription: Board["description"];
  currentVisibility: Board["visibility"];
  currentTeamId: Board["teamId"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Renders the dialog used to update board details. */
export default function EditBoardDialog({
  boardId,
  currentTitle,
  currentDescription,
  currentVisibility,
  currentTeamId,
  open,
  onOpenChange,
}: Readonly<EditBoardDialogProps>) {
  const [title, setTitle] = useState(currentTitle);
  const [titleError, setTitleError] = useState<string>("");
  const [description, setDescription] = useState(currentDescription ?? "");
  const [visibility, setVisibility] = useState(currentVisibility);
  const [teamId, setTeamId] = useState(currentTeamId);
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [isPending, startTransition] = useTransition();
  const isBusy = isPending || creatingTeam;

  const [previous, setPrevious] = useState({
    open,
    boardId,
    currentTitle,
    currentDescription,
    currentVisibility,
    currentTeamId,
  });
  if (open !== previous.open || boardId !== previous.boardId) {
    setPrevious({
      open,
      boardId,
      currentTitle,
      currentDescription,
      currentVisibility,
      currentTeamId,
    });
    if (open) {
      setTitle(currentTitle);
      setTitleError("");
      setDescription(currentDescription ?? "");
      setVisibility(currentVisibility);
      setTeamId(currentTeamId);
    }
  }

  const validateTitle = (value: string): boolean => {
    const validation = boardTitleSchema.safeParse(value.trim());
    if (!validation.success) {
      setTitleError(validation.error.issues[0].message);
      return false;
    }
    setTitleError("");
    return true;
  };

  const handleSubmit = () => {
    if (isBusy || !validateTitle(title) || (visibility === "team" && !teamId))
      return;

    const details: Parameters<typeof updateBoardAction>[1] = {};
    if (title.trim() !== previous.currentTitle) details.title = title.trim();
    const nextDescription = description.trim() || null;
    if (nextDescription !== previous.currentDescription)
      details.description = nextDescription;
    if (
      visibility !== previous.currentVisibility ||
      teamId !== previous.currentTeamId
    ) {
      details.visibility = visibility;
      details.teamId = visibility === "team" ? teamId : null;
    }
    if (Object.keys(details).length === 0) {
      onOpenChange(false);
      return;
    }

    startTransition(async () => {
      try {
        const saved = await updateBoardAction(boardId, details);
        const board = boardsSignal.value.find((entry) => entry.id === boardId);
        if (board) updateBoard({ ...board, ...saved });
        toast.success("Board updated successfully");
        onOpenChange(false);
      } catch (error) {
        console.error("Failed to update board:", error);
        toast.error("Failed to update board. Please try again.");
      }
    });
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !isPending && title.trim()) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(val) => {
        if (!val && isBusy) return;
        onOpenChange(val);
      }}
    >
      <DialogContent className="sm:max-w-[520px] max-h-[90dvh] p-0 gap-0 rounded-xl border border-[#E2E8F0] shadow-lg overflow-y-auto [&>button:last-of-type]:hidden">
        {/* Screen-reader description */}
        <DialogDescription className="sr-only">
          Edit your board name, description, and visibility settings.
        </DialogDescription>

        {/* Header */}
        <div className="flex items-start justify-between px-6 pt-6 pb-5 border-b border-[#E2E8F0]">
          <div className="flex flex-col gap-1">
            <DialogTitle className="text-lg font-bold text-[#0F172A]">
              Edit Board
            </DialogTitle>
            <p className="text-sm text-[#64748B] leading-relaxed">
              Update your board settings and details.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isBusy}
            aria-label="Close edit board dialog"
            className="flex items-center justify-center w-8 h-8 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] hover:bg-slate-100 transition-colors shrink-0 mt-0.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X className="w-4 h-4 text-[#64748B]" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-5 p-6">
          {/* Board Name */}
          <div className="flex flex-col gap-1.5">
            <Label
              htmlFor="edit-board-name"
              className="text-sm font-medium text-[#0F172A]"
            >
              Board Name
            </Label>
            <Input
              id="edit-board-name"
              value={title}
              disabled={isBusy}
              onChange={(e) => {
                setTitle(e.target.value);
                if (titleError) validateTitle(e.target.value);
              }}
              onBlur={() => title && validateTitle(title)}
              onKeyDown={handleKeyDown}
              aria-describedby={titleError ? "board-name-error" : undefined}
              aria-invalid={!!titleError}
              className={`rounded-lg h-10 ${
                titleError
                  ? "border-red-400 focus-visible:ring-red-400"
                  : "border-[#E2E8F0]"
              }`}
              autoFocus
            />
            {titleError && (
              <p
                id="board-name-error"
                role="alert"
                className="text-sm text-red-600"
              >
                {titleError}
              </p>
            )}
          </div>

          {/* Description */}
          <div className="flex flex-col gap-1.5">
            <Label
              htmlFor="edit-board-desc"
              className="text-sm font-medium text-[#0F172A]"
            >
              Description
            </Label>
            <Textarea
              id="edit-board-desc"
              value={description}
              maxLength={BOARD_DESCRIPTION_MAX_LENGTH}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Board description"
              rows={3}
              disabled={isBusy}
              className="rounded-lg border-[#E2E8F0] resize-none text-sm"
            />
          </div>

          {/* Visibility */}
          <div className="flex flex-col gap-1.5">
            <Label className="text-sm font-medium text-[#0F172A]">
              Visibility
            </Label>
            <fieldset
              aria-label="Board visibility"
              aria-describedby="board-visibility-help"
              className="flex gap-3 disabled:opacity-50"
              disabled={isBusy}
            >
              <button
                type="button"
                onClick={() => setVisibility("team")}
                aria-pressed={visibility === "team"}
                disabled={isBusy}
                className={`flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border text-sm font-medium disabled:cursor-not-allowed ${
                  visibility === "team"
                    ? "bg-[#0F172A] border-[#0F172A] text-white"
                    : "bg-white border-[#E2E8F0] text-[#64748B]"
                }`}
              >
                <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
                Team
              </button>
              <button
                type="button"
                onClick={() => setVisibility("private")}
                aria-pressed={visibility === "private"}
                disabled={isBusy}
                className={`flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border text-sm font-medium disabled:cursor-not-allowed ${
                  visibility === "private"
                    ? "bg-[#0F172A] border-[#0F172A] text-white"
                    : "bg-white border-[#E2E8F0] text-[#64748B]"
                }`}
              >
                <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                Private
              </button>
            </fieldset>
            <p id="board-visibility-help" className="text-xs text-[#64748B]">
              {visibility === "team"
                ? "Members of the selected team receive access. The previous team's inherited access ends. Direct board grants remain."
                : "Inherited team access ends. Direct board grants remain, and you receive direct Owner access."}
            </p>
          </div>
          {visibility === "team" && (
            <BoardTeamSelect
              value={teamId}
              onChange={setTeamId}
              currentTeamId={previous.currentTeamId}
              disabled={isBusy}
              onBusyChange={setCreatingTeam}
            />
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-6 py-4 border-t border-[#E2E8F0]">
          {/* Action buttons */}
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isBusy}
              className="rounded-lg border-[#E2E8F0] text-sm font-medium"
            >
              Discard
            </Button>
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={
                isBusy ||
                !title.trim() ||
                !!titleError ||
                (visibility === "team" && !teamId)
              }
              className="rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white text-sm font-medium px-4"
            >
              {isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save Changes"
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

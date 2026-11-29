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
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createTeamLinkAction,
  revokeTeamLinkAction,
} from "@/lib/actions/team/link";
import type {
  CreatedTeamLink,
  TeamLinkView,
  TeamWithRole,
} from "@/lib/types/team";
import { getTimeUntilExpiration } from "@/lib/utils/link-expiration";
import { TEAM_LINK_EXPIRATION_HOURS } from "@/lib/constants/team";
import { EXPIRATION_OPTIONS } from "@/lib/types/link";

interface TeamInviteLinksProps {
  team: TeamWithRole;
  initialLinks: TeamLinkView[];
}
export default function TeamInviteLinks({
  team,
  initialLinks,
}: Readonly<TeamInviteLinksProps>) {
  const router = useRouter();
  const [expirationHours, setExpirationHours] =
    useState<(typeof TEAM_LINK_EXPIRATION_HOURS)[number]>(168);
  const [created, setCreated] = useState<CreatedTeamLink | null>(null);
  const [revoking, setRevoking] = useState<TeamLinkView | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, startTransition] = useTransition();
  const busy = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const revoked = useRef(false);
  const url = useRef<HTMLInputElement>(null);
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
            : "Could not complete the action. Please try again."
        );
        setStatus("");
      } finally {
        busy.current = false;
      }
    });
  }
  if (team.role !== "owner") return null;
  return (
    <section className="max-w-3xl space-y-4">
      <h2
        ref={heading}
        tabIndex={-1}
        className="text-xl font-semibold text-slate-900"
      >
        Invitation links
      </h2>
      <p className="text-sm text-slate-600">
        Links give registered users Member access. Anyone with a valid link can
        join.
      </p>
      <div aria-busy={pending} className="flex flex-wrap items-end gap-3">
        <div className="space-y-2">
          <Label htmlFor="team-link-expiry">Expires after</Label>
          <Select
            value={String(expirationHours)}
            disabled={pending}
            onValueChange={(value) => {
              const hours = TEAM_LINK_EXPIRATION_HOURS.find(
                (item) => String(item) === value
              );
              if (hours !== undefined) setExpirationHours(hours);
            }}
          >
            <SelectTrigger
              id="team-link-expiry"
              className="w-40 border-slate-500"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPIRATION_OPTIONS.map((option) => (
                <SelectItem
                  className="focus:ring-2 focus:ring-inset focus:ring-slate-500"
                  key={option.value}
                  value={String(option.value)}
                >
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          disabled={pending}
          onClick={() =>
            run(
              "Creating invitation link...",
              async () => {
                setCreated(
                  teamData(
                    await createTeamLinkAction({
                      teamId: team.id,
                      expirationHours,
                    })
                  )
                );
                router.refresh();
              },
              "Invitation link created. Copy it now."
            )
          }
        >
          Create invitation link
        </Button>
      </div>
      <p role="alert" className="text-sm text-red-700">
        {error}
      </p>
      <output className="block text-sm text-slate-600">
        {status ||
          (initialLinks.length
            ? `${initialLinks.length} invitation links loaded.`
            : "No invitation links.")}
      </output>
      {created && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <Label htmlFor="new-team-link">New invitation link</Label>
          <p id="new-team-link-help" className="text-sm text-slate-600">
            This full link is available only now. Copy it before leaving or
            reloading this page.
          </p>
          <Input
            ref={url}
            id="new-team-link"
            aria-describedby="new-team-link-help"
            className="border-slate-500"
            readOnly
            value={created.url}
            onFocus={(event) => event.target.select()}
          />
          <Button
            variant="outline"
            disabled={pending}
            onClick={() =>
              run(
                "Copying invitation link...",
                async () => {
                  try {
                    await navigator.clipboard.writeText(created.url);
                  } catch {
                    url.current?.focus();
                    url.current?.select();
                    throw new Error("Copy failed");
                  }
                },
                "Invitation link copied."
              )
            }
          >
            Copy new link
          </Button>
        </div>
      )}
      <ul
        aria-busy={pending}
        className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white empty:hidden"
      >
        {initialLinks.map((link) => {
          const expiry = getTimeUntilExpiration(link.expiresAt);
          return (
            <li key={link.id} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1 basis-52 space-y-1 break-words text-sm text-slate-600">
                <p>Created by {link.creatorName ?? "Former member"}</p>
                <p>
                  Created{" "}
                  {new Date(link.createdAt).toLocaleDateString("en-US", {
                    timeZone: "UTC",
                  })}
                </p>
                <p>
                  {expiry === "never"
                    ? "Never expires"
                    : expiry === "expired"
                      ? "Expired"
                      : `Expires in ${expiry}`}
                </p>
              </div>
              <Button
                variant="outline"
                disabled={pending}
                aria-label={`Revoke link created by ${link.creatorName ?? "former member"}`}
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  revoked.current = false;
                  setError("");
                  setStatus("");
                  setRevoking(link);
                }}
              >
                Revoke
              </Button>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={!!revoking}
        onOpenChange={(open) => {
          if (!open && !busy.current) setRevoking(null);
        }}
      >
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (revoked.current) heading.current?.focus();
            else opener.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Revoke invitation link?</DialogTitle>
            <DialogDescription>
              This link will no longer let people join. Current members keep
              their access.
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
              onClick={() => setRevoking(null)}
            >
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() => {
                if (!revoking) return;
                run(
                  "Revoking invitation link...",
                  async () => {
                    teamData(
                      await revokeTeamLinkAction({
                        teamId: team.id,
                        linkId: revoking.id,
                      })
                    );
                    if (created?.link.id === revoking.id) setCreated(null);
                    revoked.current = true;
                    setRevoking(null);
                    router.refresh();
                  },
                  "Invitation link revoked."
                );
              }}
            >
              Confirm revoke
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

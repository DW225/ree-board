"use client";

import { teamData, TeamFeedbackError } from "@/lib/utils/teamResult";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { UpgradeAccountDialog } from "@/components/guest/UpgradeAccountDialog";
import { joinTeamAction } from "@/lib/actions/team/link";
import type { TeamInvitePreview } from "@/lib/types/team";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

export type TeamInviteAccountState =
  "signed-out" | "guest" | "ready" | "already-member";
const accountDescriptions: Record<TeamInviteAccountState, string> = {
  "signed-out":
    "Sign in or create an account, then return here to join the team.",
  guest: "Upgrade your temporary account, then return here to join the team.",
  "already-member":
    "You are already a member of this team. Your role will stay the same.",
  ready: "Join as a Member to access this team's boards.",
};
interface JoinTeamFormProps {
  token: string;
  preview: TeamInvitePreview | null;
  account: TeamInviteAccountState;
}

export default function JoinTeamForm({
  token,
  preview,
  account,
}: Readonly<JoinTeamFormProps>) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [upgrading, setUpgrading] = useState(false);
  const [pending, startTransition] = useTransition();
  const submitting = useRef(false);
  const upgradeButton = useRef<HTMLButtonElement>(null);
  const invitePath = `/team/invite/${encodeURIComponent(token)}`;
  const join = () => {
    if (!preview || account !== "ready" || submitting.current) return;
    submitting.current = true;
    setError("");
    setMessage("Joining team...");
    startTransition(async () => {
      try {
        const joined = teamData(await joinTeamAction({ token }));
        setMessage(
          joined.alreadyMember
            ? "You are already a member. Opening team..."
            : "Team joined. Opening team..."
        );
        router.push(`/team/${joined.teamId}`);
      } catch (error) {
        setMessage("");
        setError(
          error instanceof TeamFeedbackError
            ? error.message
            : "Could not join the team. Please try again."
        );
      } finally {
        submitting.current = false;
      }
    });
  };
  function renderAction() {
    if (!preview) {
      return (
        <Button asChild variant="outline">
          <Link href="/board">Go to boards</Link>
        </Button>
      );
    }
    switch (account) {
      case "signed-out":
        return (
          <Button asChild>
            <Link href={`/?next=${encodeURIComponent(invitePath)}`}>
              Sign in or create an account
            </Link>
          </Button>
        );
      case "guest":
        return (
          <Button
            ref={upgradeButton}
            type="button"
            onClick={() => setUpgrading(true)}
          >
            Upgrade account
          </Button>
        );
      case "already-member":
        return (
          <Button asChild>
            <Link href={`/team/${preview.teamId}`}>Open team</Link>
          </Button>
        );
      case "ready":
        return (
          <Button type="button" disabled={pending} onClick={join}>
            Join team
          </Button>
        );
    }
  }
  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <h1 className="break-words text-2xl font-semibold">
          {preview ? `Join ${preview.teamName}` : "Team invitation"}
        </h1>
        <CardDescription>
          {preview
            ? accountDescriptions[account]
            : "This invitation link is invalid or expired. Ask a Team Owner for a new link."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <output
          aria-atomic="true"
          className="block text-sm text-muted-foreground"
        >
          {message}
        </output>
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      </CardContent>
      <CardFooter className="flex flex-col items-stretch gap-3">
        {renderAction()}
      </CardFooter>
      {preview && account === "guest" && (
        <UpgradeAccountDialog
          open={upgrading}
          onOpenChange={setUpgrading}
          nextPath={invitePath}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            upgradeButton.current?.focus();
          }}
        />
      )}
    </Card>
  );
}

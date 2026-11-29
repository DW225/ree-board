"use server";

import {
  createTeamLink,
  joinTeam,
  listTeamLinks,
  revokeTeamLink,
} from "@/lib/db/teamLink";
import type {
  CreatedTeamLink,
  TeamJoinResult,
  TeamLinkView,
} from "@/lib/types/team";
import {
  CreateTeamLinkSchema,
  JoinTeamLinkSchema,
  TeamIdSchema,
} from "@/lib/utils/validation/team";
import { headers } from "next/headers";
import { z } from "zod";
import { teamResult } from "./result";
import type { TeamActionResult } from "@/lib/types/team";
import { actionWithAuth } from "../actionWithAuth";

export async function createTeamLinkAction(
  raw: unknown
): Promise<TeamActionResult<CreatedTeamLink>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = CreateTeamLinkSchema.parse(raw);
      const origin =
        process.env.NEXT_PUBLIC_SITE_URL ||
        process.env.SITE_URL ||
        (await headers()).get("origin");
      if (!origin) throw new Error("The site URL is not configured.");
      const base = new URL(origin);
      if (base.protocol !== "https:" && base.protocol !== "http:")
        throw new Error("The site URL is not valid.");
      const created = await createTeamLink(
        data.teamId,
        data.expirationHours,
        actorId,
        session.isGuest
      );
      return {
        link: created.link,
        url: new URL(`/team/invite/${created.token}`, base).toString(),
      };
    })
  );
}

export async function listTeamLinksAction(
  raw: unknown
): Promise<TeamActionResult<TeamLinkView[]>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = z.strictObject({ teamId: TeamIdSchema }).parse(raw);
      return listTeamLinks(data.teamId, actorId, session.isGuest);
    })
  );
}

export async function revokeTeamLinkAction(
  raw: unknown
): Promise<TeamActionResult<void>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = z
        .strictObject({ teamId: TeamIdSchema, linkId: TeamIdSchema })
        .parse(raw);
      return revokeTeamLink(data.teamId, data.linkId, actorId, session.isGuest);
    })
  );
}

export async function joinTeamAction(
  raw: unknown
): Promise<TeamActionResult<TeamJoinResult>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = JoinTeamLinkSchema.parse(raw);
      return joinTeam(data.token, actorId, session.isGuest);
    })
  );
}

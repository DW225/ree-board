import type { Metadata } from "next";
import JoinTeamForm from "@/components/team/JoinTeamForm";
import type { TeamInviteAccountState } from "@/components/team/JoinTeamForm";
import { verifySession } from "@/lib/dal";
import { getTeamRole } from "@/lib/db/team";
import { getTeamInvitePreview } from "@/lib/db/teamLink";
import { createClient } from "@/lib/utils/supabase/server";
import { JoinTeamLinkSchema } from "@/lib/utils/validation/team";

export const metadata: Metadata = { title: "Team invitation" };

interface TeamInvitePageProps {
  params: Promise<{ token: string }>;
}
export default async function TeamInvitePage({
  params,
}: Readonly<TeamInvitePageProps>) {
  const parsed = JoinTeamLinkSchema.safeParse(await params);
  const token = parsed.success ? parsed.data.token : "";
  const preview = parsed.success ? await getTeamInvitePreview(token) : null;
  let account: TeamInviteAccountState = "signed-out";
  if (preview) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user?.is_anonymous) account = "guest";
    else if (user) {
      const session = await verifySession();
      if (session.isGuest) account = "guest";
      else
        account = (await getTeamRole(session.userId, preview.teamId))
          ? "already-member"
          : "ready";
    }
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <JoinTeamForm token={token} preview={preview} account={account} />
    </div>
  );
}

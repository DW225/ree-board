import { renderToStaticMarkup } from "react-dom/server";
import type { TeamMemberView, TeamWithRole } from "@/lib/types/team";
import TeamMembers from "./TeamMembers";
import TeamSettings from "./TeamSettings";
import TeamInviteLinks from "./TeamInviteLinks";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
}));
jest.mock("@/lib/actions/team/action", () => ({
  findTeamUserAction: jest.fn(),
  addTeamMemberAction: jest.fn(),
  updateTeamMemberRoleAction: jest.fn(),
  removeTeamMemberAction: jest.fn(),
  renameTeamAction: jest.fn(),
  leaveTeamAction: jest.fn(),
}));
jest.mock("@/lib/actions/team/link", () => ({
  createTeamLinkAction: jest.fn(),
  revokeTeamLinkAction: jest.fn(),
}));
jest.mock("@/lib/actions/team/delete", () => ({
  previewTeamDeletionAction: jest.fn(),
  deleteTeamAction: jest.fn(),
}));
jest.mock("@/hooks/useSupabaseSession", () => ({
  useSupabaseSession: () => ({ user: { email: "actor@example.invalid" } }),
}));
const team: TeamWithRole = {
  id: "team",
  name: "Product".repeat(14),
  role: "owner",
  createdAt: new Date(),
  updatedAt: new Date(),
};
const members: TeamMemberView[] = [
  { id: "member", userId: "alex", username: "Alex", role: "member" },
];
it("shows member controls only to owners and keeps names visible", () => {
  const owner = renderToStaticMarkup(
    <TeamMembers team={team} initialMembers={members} currentUserId="actor" />
  );
  expect(owner).toContain("Existing user email");
  expect(owner).toContain("Role for Alex");
  expect(owner).toContain("Remove Alex");
  const member = renderToStaticMarkup(
    <TeamMembers
      team={{ ...team, role: "member" }}
      initialMembers={members}
      currentUserId="actor"
    />
  );
  expect(member).toContain("Alex");
  expect(member).not.toContain("Existing user email");
  expect(member).not.toContain("Remove Alex");
});
it("shows rename only to owners but lets members leave", () => {
  const owner = renderToStaticMarkup(<TeamSettings team={team} />);
  expect(owner).toContain(team.name);
  expect(owner).toContain("Save name");
  expect(owner).toContain("Delete team");
  const member = renderToStaticMarkup(
    <TeamSettings team={{ ...team, role: "member" }} />
  );
  expect(member).not.toContain("Save name");
  expect(member).not.toContain("Delete team");
  expect(member).toContain("Leave team");
});
it("announces an empty invite list and never reconstructs old URLs", () => {
  const html = renderToStaticMarkup(
    <TeamInviteLinks team={team} initialLinks={[]} />
  );
  expect(html).toContain("No invitation links.");
  expect(html).toContain("Expires after");
  expect(html).not.toContain("/team/invite/");
});

import { renderToStaticMarkup } from "react-dom/server";
import BoardTeamSelect from "./BoardTeamSelect";

jest.mock("@/lib/actions/team/action", () => ({
  getOwnedTeamsAction: jest.fn(),
  createTeamAction: jest.fn(),
}));

it("keeps team loading and creation status outputs mounted", () => {
  const html = renderToStaticMarkup(
    <BoardTeamSelect
      value={null}
      onChange={jest.fn()}
      disabled={false}
      onBusyChange={jest.fn()}
    />
  );
  expect(html.match(/<output/g)).toHaveLength(2);
  expect(html).toContain("Loading teams...");
});

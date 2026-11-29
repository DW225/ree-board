import { renderToStaticMarkup } from "react-dom/server";
import { Role } from "@/lib/constants/role";
import { membersSignal } from "@/lib/signal/memberSignals";
import MemberList from "./MemberList";

beforeEach(() => {
  membersSignal.value = [
    {
      id: "member",
      userId: "user",
      username: "Alex",
      directRole: Role.member,
      teamRole: null,
      teamId: null,
      teamName: null,
      role: Role.member,
    },
  ];
});
afterEach(() => {
  membersSignal.value = [];
});

it("provides a role selector when a board owner can change roles", () => {
  const props = {
    viewOnly: false,
    searchTerm: "",
    handleRoleChange: jest.fn(),
  };
  const html = renderToStaticMarkup(<MemberList {...props} />);
  expect(html).toContain('role="combobox"');
  expect(html).toContain('aria-label="Role for Alex"');
});

it.each([{ viewOnly: true }, { viewOnly: false, onSelect: jest.fn() }])(
  "keeps role controls out of read-only and assignment lists: %j",
  (mode) => {
    const props = { ...mode, searchTerm: "", handleRoleChange: jest.fn() };
    const html = renderToStaticMarkup(<MemberList {...props} />);
    expect(html).not.toContain('role="combobox"');
    expect(html).toContain("Member");
  }
);

it("labels inherited access, omits email, and keeps inherited-only grants out of direct role controls", () => {
  membersSignal.value = [
    {
      id: null,
      userId: "team-user",
      username: "Team user",
      role: Role.member,
      directRole: null,
      teamRole: "member",
      teamId: "team",
      teamName: "Product",
    },
  ];
  const html = renderToStaticMarkup(
    <MemberList
      viewOnly={false}
      searchTerm=""
      handleRoleChange={jest.fn()}
      handleRemoveMember={jest.fn()}
    />
  );
  expect(html).toContain("Via Product");
  expect(html).not.toContain('role="combobox"');
  expect(html).not.toContain("Remove</button>");
  expect(html).not.toContain("@example");
});

it("shows the effective role separately from a direct grant for an inherited owner", () => {
  membersSignal.value = [
    {
      id: "direct",
      userId: "team-user",
      username: "Team user",
      role: Role.owner,
      directRole: Role.guest,
      teamRole: "owner",
      teamId: "team",
      teamName: "Product",
    },
  ];
  const html = renderToStaticMarkup(
    <MemberList viewOnly={false} searchTerm="" handleRoleChange={jest.fn()} />
  );
  expect(html).toContain("Effective role: Owner");
  expect(html).toContain('aria-label="Direct role for Team user"');
  expect(html).toContain("Via Product · Direct board access");
  expect(html.match(/>Team user<\/p>/g)).toHaveLength(1);
});

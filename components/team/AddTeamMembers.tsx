"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  addTeamMembersAction,
  resolveTeamUsersAction,
  searchTeamUsersAction,
} from "@/lib/actions/team/action";
import {
  TEAM_MEMBER_BATCH_LIMIT,
  TEAM_USER_SEARCH_LIMIT,
} from "@/lib/constants/team";
import type {
  TeamMemberView,
  TeamUserMatch,
  TeamUserResolution,
} from "@/lib/types/team";
import { teamData, TeamFeedbackError } from "@/lib/utils/teamResult";
import { TeamMemberListSchema } from "@/lib/utils/validation/team";

interface AddTeamMembersProps {
  teamId: string;
  members: TeamMemberView[];
  disabled: boolean;
}

function searchMessage(
  query: string,
  searching: boolean,
  error: string,
  count: number
): string {
  if (searching) return "Searching users...";
  if (query.trim().length < 2 || error) return "";
  if (count === 0)
    return "No users found. Try another name or a full email address.";
  const limit =
    count === TEAM_USER_SEARCH_LIMIT
      ? " Showing the first 20. Type more to narrow the search."
      : "";
  return `${count} matches.${limit}`;
}

function reviewMessage(entry: TeamUserResolution): string {
  if (entry.ambiguous) return "More than one match. Use an email address.";
  return entry.user ? "Already in team." : "No registered user found.";
}

function addButtonLabel(count: number, adding: boolean): string {
  if (adding) return "Adding members...";
  if (count === 0) return "Add members";
  return `Add ${count} ${count === 1 ? "member" : "members"}`;
}

export default function AddTeamMembers({
  teamId,
  members,
  disabled,
}: Readonly<AddTeamMembersProps>) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<TeamUserMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [selected, setSelected] = useState<TeamUserMatch[]>([]);
  const [list, setList] = useState("");
  const [review, setReview] = useState<TeamUserResolution[]>([]);
  const [listError, setListError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState<"review" | "add" | null>(null);
  const busy = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const listInput = useRef<HTMLTextAreaElement>(null);
  const locked = disabled || pending !== null;
  const memberIds = new Set(members.map((member) => member.userId));

  useEffect(() => {
    if (query.trim().length < 2) return;
    let current = true;
    const timeout = setTimeout(async () => {
      setSearching(true);
      try {
        const matches = teamData(
          await searchTeamUsersAction({ teamId, query })
        );
        if (current) {
          setResults(matches);
          setSearchError("");
        }
      } catch (cause) {
        if (current)
          setSearchError(
            cause instanceof TeamFeedbackError
              ? cause.message
              : "Could not search users. Change the search to try again."
          );
      } finally {
        if (current) setSearching(false);
      }
    }, 300);
    return () => {
      current = false;
      clearTimeout(timeout);
    };
  }, [query, teamId, members]);

  async function reviewList() {
    if (busy.current || disabled) return;
    if (!TeamMemberListSchema.safeParse(list).success) {
      setListError(
        `Enter 1 to ${TEAM_MEMBER_BATCH_LIMIT} email addresses or exact user names, with no more than 254 characters each.`
      );
      listInput.current?.focus();
      return;
    }
    busy.current = true;
    setPending("review");
    setError("");
    setListError("");
    setStatus("Checking list...");
    try {
      const checked = teamData(await resolveTeamUsersAction({ teamId, list }));
      const next = new Map(selected.map((user) => [user.id, user]));
      for (const entry of checked) {
        if (
          entry.user &&
          !entry.user.alreadyMember &&
          !memberIds.has(entry.user.id)
        )
          next.set(entry.user.id, entry.user);
      }
      setReview(checked);
      if (next.size > TEAM_MEMBER_BATCH_LIMIT) {
        setListError(
          `Select no more than ${TEAM_MEMBER_BATCH_LIMIT} people. Remove some selected people or shorten the list.`
        );
        setStatus("");
        listInput.current?.focus();
        return;
      }
      setSelected([...next.values()]);
      const unresolved = checked.filter((entry) => !entry.user).length;
      const entryLabel = unresolved === 1 ? "entry needs" : "entries need";
      const correction = unresolved
        ? ` ${unresolved} ${entryLabel} correction. Read the list review below.`
        : " Review the names, then choose Add.";
      setStatus(
        `List checked. ${next.size} ${next.size === 1 ? "person" : "people"} selected.${correction}`
      );
    } catch (cause) {
      setError(
        cause instanceof TeamFeedbackError
          ? cause.message
          : "Could not check the list. Please try again."
      );
      setStatus("");
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  async function addMembers() {
    if (busy.current || disabled || selected.length === 0) return;
    busy.current = true;
    setPending("add");
    setError("");
    setStatus("Adding members...");
    try {
      const result = teamData(
        await addTeamMembersAction({
          teamId,
          userIds: selected.map((user) => user.id),
        })
      );
      setSelected([]);
      setQuery("");
      setResults([]);
      setSearching(false);
      setSearchError("");
      setList("");
      setReview([]);
      setListError("");
      const existing = result.alreadyMembers
        ? ` ${result.alreadyMembers} already in the team.`
        : "";
      setStatus(
        `${result.added} ${result.added === 1 ? "member" : "members"} added.${existing}`
      );
      router.refresh();
      searchInput.current?.focus();
    } catch (cause) {
      setError(
        cause instanceof TeamFeedbackError
          ? cause.message
          : "Could not add members. Please try again."
      );
      setStatus("");
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div>
        <h3 className="font-semibold text-slate-900">Add members</h3>
        <p className="mt-1 text-sm text-slate-600">
          Find registered users and select up to {TEAM_MEMBER_BATCH_LIMIT}{" "}
          people. They will get Member access to this team. No invitation email
          is sent.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="team-member-search">User name or email</Label>
        <Input
          ref={searchInput}
          id="team-member-search"
          value={query}
          readOnly={locked}
          maxLength={254}
          autoComplete="off"
          placeholder="Search by name or enter a full email address"
          aria-describedby="team-member-search-help"
          onChange={(event) => {
            setQuery(event.target.value);
            setResults([]);
            setSearchError("");
            setSearching(event.target.value.trim().length >= 2);
          }}
          className="border-slate-500"
        />
        <p id="team-member-search-help" className="text-sm text-slate-600">
          Type at least 2 characters. Partial names and skipped letters work.
        </p>
      </div>
      <output className="text-sm text-slate-600 empty:sr-only">
        {searchMessage(query, searching, searchError, results.length)}
      </output>
      <p role="alert" className="text-sm text-red-700 empty:sr-only">
        {searchError}
      </p>
      {results.length > 0 && (
        <fieldset disabled={locked} className="min-w-0">
          <legend className="sr-only">Search results</legend>
          <ul
            aria-label="Search results"
            className="rounded-md border border-slate-200"
          >
            {results.map((user) => {
              const checked = selected.some((entry) => entry.id === user.id);
              const existing = user.alreadyMember || memberIds.has(user.id);
              return (
                <li key={user.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50">
                    <Checkbox
                      checked={checked}
                      disabled={
                        locked ||
                        existing ||
                        (!checked && selected.length >= TEAM_MEMBER_BATCH_LIMIT)
                      }
                      onCheckedChange={(value) =>
                        setSelected(
                          value === true
                            ? [...selected, user]
                            : selected.filter((entry) => entry.id !== user.id)
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 wrap-break-word text-sm text-slate-900">
                      {user.name}
                    </span>
                    {existing && (
                      <span className="text-sm text-slate-600">
                        Already in team
                      </span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
      <details className="border-t border-slate-200 pt-3">
        <summary className="w-fit cursor-pointer rounded-sm py-1 text-sm font-medium text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600">
          Paste a list
        </summary>
        <div className="mt-3 flex flex-col gap-2">
          <Label htmlFor="team-member-list">
            Email addresses or exact user names
          </Label>
          <Textarea
            ref={listInput}
            id="team-member-list"
            value={list}
            readOnly={locked}
            maxLength={12800}
            rows={3}
            placeholder={"alex_morgan\ntaylor@example.com"}
            aria-invalid={!!listError}
            aria-describedby={`team-member-list-help${listError ? " team-member-list-error" : ""}`}
            onChange={(event) => {
              setList(event.target.value);
              setReview([]);
              setListError("");
            }}
            className="border-slate-500"
          />
          <p id="team-member-list-help" className="text-sm text-slate-600">
            Separate entries with commas, semicolons, or new lines. Review the
            list before adding members.
          </p>
          <p
            id="team-member-list-error"
            role="alert"
            className="text-sm text-red-700 empty:sr-only"
          >
            {listError}
          </p>
          <Button
            type="button"
            variant="outline"
            className="self-start aria-disabled:opacity-50"
            disabled={disabled || !list.trim()}
            aria-disabled={locked || !list.trim()}
            onClick={reviewList}
          >
            {pending === "review" ? "Checking list..." : "Review list"}
          </Button>
          {review.length > 0 && (
            <ul
              aria-label="List review"
              className="flex flex-col gap-1 text-sm text-slate-600"
            >
              {review
                .filter(
                  (entry) =>
                    !entry.user ||
                    entry.user.alreadyMember ||
                    memberIds.has(entry.user.id)
                )
                .map((entry) => (
                  <li key={entry.identifier} className="wrap-break-word">
                    {entry.identifier} — {reviewMessage(entry)}
                  </li>
                ))}
            </ul>
          )}
        </div>
      </details>
      <div className="flex flex-col gap-3 border-t border-slate-200 pt-4">
        <p className="text-sm font-medium text-slate-900">
          Selected ({selected.length}/{TEAM_MEMBER_BATCH_LIMIT})
        </p>
        {selected.length ? (
          <ul aria-label="Selected people" className="flex flex-wrap gap-2">
            {selected.map((user) => (
              <li key={user.id} className="max-w-full">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-auto min-h-9 max-w-full whitespace-normal text-left"
                  disabled={locked}
                  aria-label={`Unselect ${user.name}`}
                  onClick={() => {
                    setSelected(
                      selected.filter((entry) => entry.id !== user.id)
                    );
                    searchInput.current?.focus();
                  }}
                >
                  <span className="min-w-0 wrap-break-word">{user.name}</span>
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">
            Select people from search results or paste a list.
          </p>
        )}
        <Button
          type="button"
          disabled={disabled || !selected.length}
          aria-disabled={locked || !selected.length}
          className="self-start aria-disabled:opacity-50"
          onClick={addMembers}
        >
          {addButtonLabel(selected.length, pending === "add")}
        </Button>
      </div>
      <p role="alert" className="text-sm text-red-700 empty:sr-only">
        {error}
      </p>
      <output className="text-sm text-slate-600 empty:sr-only">{status}</output>
    </div>
  );
}

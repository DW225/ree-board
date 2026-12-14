import { z } from "zod";

interface UserNameSource {
  user_metadata?: Record<string, unknown> | null;
  email?: string;
}

const nameSchema = z.string().trim().catch("");
const nameSegmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

/** Leaves empty names to callers so they can keep their own guest labels. */
export function resolveUserName(
  user: UserNameSource | null | undefined,
  fallbackName?: string
) {
  const metadata = user?.user_metadata;
  const fullName =
    nameSchema.parse(metadata?.full_name) ||
    nameSchema.parse(metadata?.name) ||
    nameSchema.parse(fallbackName) ||
    nameSchema.parse(user?.email?.split("@")[0]);
  const displayName = nameSchema.parse(metadata?.display_name) || fullName;
  const initials = fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => {
      if (nameSegmenter) {
        return nameSegmenter.segment(part).containing(0)?.segment ?? "";
      }
      // shortcut: Legacy fallback keeps a code point and marks; add a polyfill for joined emoji.
      return part.match(/^.\p{Mark}*/u)?.[0] ?? "";
    })
    .join("")
    .toUpperCase()
    .normalize("NFC");

  return { fullName, displayName, initials };
}

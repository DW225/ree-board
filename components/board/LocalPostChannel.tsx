"use client";
import type { Board } from "@/lib/types/board";

import { localMessageSchema } from "@/lib/realtime/localMessage";
import type { LocalMessage } from "@/lib/realtime/localMessage";
import { membersSignal, memberSignalInitial } from "@/lib/signal/memberSignals";
import {
  initializePostSignals,
  postsSignal,
  tasksSignal,
  votesSignal,
} from "@/lib/signal/postSignals";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useVotedPosts, useBoardAccessContext } from "./PostProvider";
import type { BoardInitialData } from "./PostProvider";

const boardSignals = [postsSignal, tasksSignal, votesSignal, membersSignal];

interface SignalSnapshot {
  readonly signal: (typeof boardSignals)[number];
  readonly value: unknown;
}

export function LocalPostChannel({
  boardId,
  onMessage,
  initials,
}: {
  readonly boardId: Board["id"];
  readonly initials: BoardInitialData;
  readonly onMessage: (message: LocalMessage) => void;
}) {
  const [status, setStatus] = useState("Connecting");
  const router = useRouter();
  const { resetVotedPosts } = useVotedPosts();
  const { refresh: refreshAccess } = useBoardAccessContext();
  const connected = useRef(false);
  const snapshot = useRef<{
    values: SignalSnapshot[];
    invalidated: boolean;
  } | null>(null);
  const refresh = useCallback(() => {
    if (snapshot.current) {
      snapshot.current.invalidated = true;
      return;
    }
    snapshot.current = {
      values: boardSignals.map((signal) => ({ signal, value: signal.peek() })),
      invalidated: false,
    };
    setStatus("Syncing");
    router.refresh();
  }, [router]);

  useEffect(() => {
    const pending = snapshot.current;
    if (!pending) return;
    snapshot.current = null;
    if (!connected.current) return;
    // Do not replace an edit or event received while the server was reading.
    if (
      pending.invalidated ||
      pending.values.some(({ signal, value }) => value !== signal.peek())
    ) {
      refresh();
      return;
    }
    initializePostSignals(initials.posts, initials.actions);
    memberSignalInitial(initials.members);
    resetVotedPosts(initials.votedPosts);
    setStatus("Connected");
  }, [initials, refresh, resetVotedPosts]);
  useEffect(() => {
    let active = true;
    const stream = new EventSource(
      `/api/e2e/realtime/${encodeURIComponent(boardId)}`
    );
    // Re-read committed state on every connection; the local relay has no replay.
    stream.addEventListener("ready", () => {
      if (!active) return;
      connected.current = true;
      void refreshAccess();
      refresh();
    });
    stream.onerror = () => {
      if (!active) return;
      connected.current = false;
      if (snapshot.current) snapshot.current.invalidated = true;
      setStatus("Reconnecting");
    };
    stream.onmessage = (event) => {
      if (!active) return;
      try {
        const message = localMessageSchema.safeParse(JSON.parse(event.data));
        if (message.success) onMessage(message.data);
      } catch {
        /* Ignore malformed inbound events. */
      }
    };
    return () => {
      active = false;
      connected.current = false;
      snapshot.current = null;
      stream.close();
    };
  }, [boardId, onMessage, refresh, refreshAccess]);
  return (
    <output className="sr-only" data-testid="local-realtime-status">
      {status}
    </output>
  );
}

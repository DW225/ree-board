"use client";
import type { User } from "@/lib/types/user";
import type { Board } from "@/lib/types/board";

import {
  createPostMessageProcessor,
  createTaskMessageProcessor,
} from "@/lib/realtime/messageProcessors";
import { EVENT_PREFIX } from "@/lib/utils/ably";
import { useAbly, useChannel, useConnectionStateListener } from "ably/react";
import { useMemo, useEffect, useRef } from "react";
import { useBoardAccessContext } from "./PostProvider";
import { toast } from "sonner";
import { LocalPostChannel } from "./LocalPostChannel";
import type { BoardInitialData } from "./PostProvider";

interface PostChannelProps {
  boardId: Board["id"];
  userId: User["id"];
}

interface BoardMessage {
  name?: string;
  data?: unknown;
  extras?: { headers?: { user?: string | null } };
}

function useMessageDispatcher(userId: User["id"]) {
  const postProcessor = useMemo(() => createPostMessageProcessor(), []);
  const taskProcessor = useMemo(() => createTaskMessageProcessor(), []);
  return useMemo(
    () => (message: BoardMessage) => {
      const messageType = message.name;
      if (messageType === undefined) return;
      if (
        message.extras?.headers?.user !== userId &&
        messageType.startsWith(EVENT_PREFIX.POST)
      ) {
        postProcessor(messageType, message.data, userId);
      }
      if (messageType.startsWith(EVENT_PREFIX.ACTION)) {
        taskProcessor(messageType, message.data, userId);
      }
    },
    [postProcessor, taskProcessor, userId]
  );
}

export function AblyPostChannel({
  boardId,
  userId,
}: Readonly<PostChannelProps>) {
  const dispatch = useMessageDispatcher(userId);
  const client = useAbly();
  const outage = useRef(false);
  const { refresh, revision } = useBoardAccessContext();
  useConnectionStateListener("connected", () => {
    void refresh();
  });
  useEffect(() => {
    if (revision === 0) return;
    void client.auth
      .authorize()
      .then(() => {
        outage.current = false;
      })
      .catch(() => {
        if (!outage.current)
          toast.error("Could not renew board connection. Please try again.");
        outage.current = true;
      });
  }, [client, revision]);
  useChannel(`board:${boardId}`, dispatch);
  return null;
}

function LocalBoardMessages({
  boardId,
  userId,
  initials,
}: Readonly<PostChannelProps & { initials: BoardInitialData }>) {
  const dispatch = useMessageDispatcher(userId);
  return (
    <LocalPostChannel
      boardId={boardId}
      onMessage={dispatch}
      initials={initials}
    />
  );
}

export default function PostChannel(
  props: Readonly<PostChannelProps & { initials: BoardInitialData }>
) {
  return process.env.NEXT_PUBLIC_E2E_RUN_ID &&
    process.env.NEXT_PUBLIC_E2E_REALTIME_MODE !== "ably" ? (
    <LocalBoardMessages {...props} />
  ) : (
    <AblyPostChannel {...props} />
  );
}

"use client";
import type { Board } from "@/lib/types/board";

import { getBoardAccessAction } from "@/lib/actions/member/action";
import type { Role } from "@/lib/constants/role";
import { initializeMemberSignals } from "@/lib/signal/memberSignals";
import { initializePostSignals } from "@/lib/signal/postSignals";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export function useBoardAccess(boardId: Board["id"], initialRole: Role) {
  const router = useRouter();
  const [role, setRole] = useState(initialRole);
  const [hasAccess, setHasAccess] = useState(true);
  const [revision, setRevision] = useState(0);
  const currentRole = useRef(initialRole);
  const epoch = useRef(0);
  const outage = useRef(false);
  const active = useRef(true);
  const pending = useRef<{
    boardId: Board["id"];
    promise: Promise<void>;
    invalidated: boolean;
  } | null>(null);

  const refresh = useCallback((): Promise<void> => {
    if (pending.current?.boardId === boardId) return pending.current.promise;
    const generation = epoch.current;
    const request = { boardId, promise: Promise.resolve(), invalidated: false };
    pending.current = request;
    request.promise = (async () => {
      try {
        for (;;) {
          request.invalidated = false;
          try {
            const snapshot = await getBoardAccessAction(boardId);
            if (!active.current || epoch.current !== generation) return;
            // A committed mutation requires a read that starts after the write.
            if (request.invalidated) continue;
            if (snapshot === null) {
              initializePostSignals([], []);
              initializeMemberSignals([]);
              setHasAccess(false);
              toast.info("Your board access has ended.", {
                id: "board-access-ended",
              });
              router.replace("/board");
              return;
            }
            outage.current = false;
            initializeMemberSignals(snapshot.members);
            setRole(snapshot.role);
            setRevision((value) => value + 1);
            if (currentRole.current !== snapshot.role) {
              currentRole.current = snapshot.role;
              router.refresh();
            }
            return;
          } catch {
            if (!active.current || epoch.current !== generation) return;
            if (request.invalidated) continue;
            if (!outage.current)
              toast.error("Could not refresh board access. Please try again.");
            outage.current = true;
            return;
          }
        }
      } finally {
        if (pending.current === request) pending.current = null;
      }
    })();
    return request.promise;
  }, [boardId, router]);

  const refreshAfterMutation = useCallback((): Promise<void> => {
    if (pending.current?.boardId === boardId) {
      pending.current.invalidated = true;
    }
    return refresh();
  }, [boardId, refresh]);

  useEffect(() => {
    active.current = true;
    epoch.current += 1;
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener("focus", onFocus);
    const timer = setInterval(onFocus, 60_000);
    return () => {
      active.current = false;
      epoch.current += 1;
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [boardId, refresh]);

  return { role, refresh, refreshAfterMutation, hasAccess, revision };
}

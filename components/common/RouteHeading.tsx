"use client";

import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

export default function RouteHeading({
  children,
  className,
}: Readonly<{ children: ReactNode; className: string }>) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (active === document.body || !active?.isConnected) {
      heading.current?.focus({ preventScroll: true });
    }
  }, []);
  return (
    <h1 ref={heading} tabIndex={-1} className={className}>
      {children}
    </h1>
  );
}

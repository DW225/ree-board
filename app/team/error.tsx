"use client";
import { Button } from "@/components/ui/button";

export default function TeamError({ reset }: Readonly<{ reset: () => void }>) {
  return (
    <div className="space-y-4 p-6">
      <h1 className="text-2xl font-bold">Could not load teams</h1>
      <p role="alert">Please try again.</p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}

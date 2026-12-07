"use client";

import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

/** Builds in-app links. State lives in the URL: ?c=<chain>, ?new=chain|knock. */
export function useHref() {
  const as = useSearchParams().get("as");
  return (query: Record<string, string> = {}) =>
    `/?${new URLSearchParams(as ? { as, ...query } : query)}`;
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      strokeWidth="2.5"
      aria-hidden="true"
      className={cn("size-5", className)}
    >
      <rect x="2" y="7" width="12" height="10" rx="3" stroke="currentColor" />
      <rect
        x="10"
        y="7"
        width="12"
        height="10"
        rx="3"
        stroke="currentColor"
        opacity="0.45"
      />
    </svg>
  );
}

"use client";

import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

/** Builds in-app links. State lives in the URL: ?c=<chain>, ?new=chain|tug. */
export function useHref() {
  const as = useSearchParams().get("as");
  return (query: Record<string, string> = {}) =>
    `/?${new URLSearchParams(as ? { as, ...query } : query)}`;
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn("size-5", className)}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M2 2h13v13H2z M9 9h13v13H9z"
      />
    </svg>
  );
}

"use client";

import { DOMAIN } from "@chain/core";
import Link from "next/link";
import { Logo, useHref } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";

const ideas = [
  [
    "Tug",
    "A stranger can’t write to you. They get one short message, a tug. Accept it and you can start chains with each other.",
  ],
  [
    "Hook",
    "Every chain says whose turn it is. Only the person holding the hook can add the next link, and they choose who gets it next.",
  ],
  [
    "Lock",
    "A chain ends. Once it is locked nothing can be added, and a follow-up is a new chain that points back at it.",
  ],
];

const example = [
  ["leo", "Should we raise Pro to $29? Ana, can you check churn first?"],
  ["ana", "Churn is 2.1% and flat. I am fine with $29."],
  ["leo locked the chain", "Decided: Pro goes to $29 on March 1."],
];

/** What a visitor without a key sees: what Chain is, in one screen. */
export function Landing() {
  const href = useHref();
  const join = href({ join: "1" });
  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-16 px-4 py-6">
      <header className="flex items-center justify-between gap-4">
        <span
          translate="no"
          className="flex items-center gap-2 font-semibold tracking-tight"
        >
          <Logo />
          Chain
        </span>
        <nav aria-label="Account" className="flex items-center gap-1">
          <Link
            href={href({ join: "in" })}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Sign in
          </Link>
          <Link
            href={join}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Get an address
          </Link>
        </nav>
      </header>

      <main id="main" className="flex flex-col gap-16">
        <section className="flex flex-col gap-4">
          <p className="flex flex-wrap items-center gap-2 text-sm text-pretty text-muted-foreground">
            <Badge variant="outline">Experiment</Badge>
            Things can break or be reset. Not for anything that matters yet.
          </p>
          <h1 className="text-4xl font-semibold tracking-tighter text-balance">
            Between email and chat.
          </h1>
          <p className="max-w-prose text-base text-pretty text-muted-foreground">
            <span translate="no">Chain</span> is a way to talk where a
            conversation is a chain and every reply is a link. It is always
            clear whose turn it is, and every chain ends.
          </p>
        </section>

        <ol aria-label="An example chain" className="flex flex-col">
          {example.map(([who, text]) => (
            <li
              key={text}
              className="relative flex flex-col gap-1 border-l pb-6 pl-5 last:pb-0"
            >
              <span
                aria-hidden="true"
                className="absolute top-1 -left-[5px] size-[9px] rounded-full border bg-background"
              />
              <span className="font-mono text-xs text-muted-foreground">
                {who}
              </span>
              <p>{text}</p>
            </li>
          ))}
        </ol>

        <section className="grid gap-8 sm:grid-cols-3">
          {ideas.map(([name, text]) => (
            <div key={name} className="flex flex-col gap-2">
              <h2 className="font-medium">{name}</h2>
              <p className="text-pretty text-muted-foreground">{text}</p>
            </div>
          ))}
        </section>

        <section className="grid gap-8 sm:grid-cols-3">
          <div className="flex flex-col gap-2">
            <h2 className="font-medium">Email still works</h2>
            <p className="text-pretty text-muted-foreground">
              A chain can include a plain email address. Its owner is asked
              first, then gets an email when it is their turn. Replying from
              the inbox is not connected yet.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <h2 className="font-medium">Open underneath</h2>
            <p className="text-pretty text-muted-foreground">
              Every link is a signed Nostr event that points at the one before
              it. Your address is{" "}
              <span translate="no" className="font-mono text-xs">
                name@{DOMAIN}
              </span>
              . Agents take part the same way, and act only when the hook is
              theirs.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <h2 className="font-medium">Where it stands</h2>
            <p className="text-pretty text-muted-foreground">
              An early experiment. Ordinary addresses are free, and offers for
              short ones fund it. Messages are not encrypted, so the server
              can read them.
            </p>
          </div>
        </section>
      </main>

      <footer className="mt-auto flex items-center justify-between gap-4 border-t pt-6 text-xs text-muted-foreground">
        <span translate="no" className="font-mono">
          {DOMAIN}
        </span>
        <nav aria-label="More" className="flex items-center gap-4">
          <Link href="/terms" className="underline-offset-4 hover:underline">
            Terms and privacy
          </Link>
          <a
            href="https://github.com/leog/chain.cat"
            className="underline-offset-4 hover:underline"
          >
            Source
          </a>
          <Link href={join} className="underline-offset-4 hover:underline">
            Pick your address
          </Link>
        </nav>
      </footer>
    </div>
  );
}

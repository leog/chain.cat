"use client";

import { type Chain, KIND, link, lock } from "@chain/core";
import { CircleDotIcon, ClockIcon, LockIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { type Me, publish } from "@/lib/client";

type Props = {
  chain: Chain;
  me: Me;
  label(pk: string): string;
  /** Keys that are agents: they are not handed the hook unless someone ticks them. */
  bots: Set<string>;
  onDone(): Promise<void>;
};

const when = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function ChainView({ chain, me, label, bots, onDone }: Props) {
  const myTurn = chain.hook.includes(me.pk);
  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold tracking-tight text-balance break-words">
          {chain.title || "Untitled"}
        </h1>
        <p
          translate="no"
          className="break-words font-mono text-xs text-muted-foreground"
        >
          {chain.participants.map(label).join(", ")}
        </p>
        {chain.locked ? (
          <Badge variant="outline" className="self-start">
            <LockIcon aria-hidden="true" />
            Locked
          </Badge>
        ) : myTurn ? (
          <Badge className="self-start">
            <CircleDotIcon aria-hidden="true" />
            Your turn
          </Badge>
        ) : (
          <Badge variant="secondary" className="max-w-full self-start">
            <ClockIcon aria-hidden="true" />
            <span className="truncate">
              Waiting on {chain.hook.map(label).join(", ")}
            </span>
          </Badge>
        )}
      </header>

      <ol className="flex flex-col">
        {chain.links.map((l) => (
          <li
            key={l.id}
            className="relative flex flex-col gap-1 border-l pb-6 pl-5 last:pb-0"
          >
            <span
              aria-hidden="true"
              className="absolute top-1 -left-[5px] size-[9px] rounded-full border bg-background"
            />
            <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
              <span translate="no" className="font-mono text-foreground">
                {label(l.pubkey)}
              </span>
              {l.kind === KIND.LOCK && <span>locked the chain</span>}
              <time dateTime={new Date(l.created_at * 1000).toISOString()}>
                {when.format(l.created_at * 1000)}
              </time>
            </p>
            {l.content && (
              <p className="break-words whitespace-pre-wrap">{l.content}</p>
            )}
          </li>
        ))}
      </ol>

      {chain.locked ? (
        <p className="text-muted-foreground">
          This chain is locked. Nothing more can be added to it.
        </p>
      ) : myTurn ? (
        // Remount on every new link so the draft and the hook choice start fresh.
        <Composer
          key={chain.head}
          chain={chain}
          me={me}
          label={label}
          bots={bots}
          onDone={onDone}
        />
      ) : (
        <p className="text-muted-foreground">
          You can add a link when the hook comes back to you.
        </p>
      )}
    </article>
  );
}

function Composer({ chain, me, label, bots, onDone }: Props) {
  // Ticked to begin with: the other people. An agent acts the moment it holds the hook, so it
  // is ticked by hand, unless nobody else is in the chain.
  const others = chain.participants.filter((p) => p !== me.pk);
  const people = others.filter((p) => !bots.has(p));
  const next = people.length ? people : others;
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState<"link" | "lock">();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(action: "link" | "lock") {
    if (!form.current || busy) return;
    const data = new FormData(form.current);
    const text = String(data.get("text") ?? "").trim();
    const hook = data.getAll("hook").map(String);
    const problem =
      action === "lock"
        ? undefined
        : !text
          ? "Write something first."
          : !hook.length
            ? "Pass the hook to at least one person."
            : undefined;
    if (problem) {
      setError(problem);
      if (!text) form.current.querySelector("textarea")?.focus();
      return;
    }
    setBusy(action);
    setError(undefined);
    try {
      await publish(
        action === "link"
          ? link(me.sk, chain, text, hook)
          : lock(me.sk, chain, text),
      );
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(undefined);
    }
  }

  return (
    <form
      ref={form}
      className="flex flex-col gap-4 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit("link");
      }}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="text">Your link</Label>
        <Textarea
          id="text"
          name="text"
          rows={4}
          placeholder="Write your reply…"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "composer-error" : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit("link");
            }
          }}
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs font-medium text-muted-foreground">
          Pass the hook to
        </legend>
        {chain.participants.map((p) => (
          <Label key={p} className="font-normal">
            <Checkbox name="hook" value={p} defaultChecked={next.includes(p)} />
            <span translate="no" className="truncate font-mono text-xs">
              {label(p)}
            </span>
            {p === me.pk && (
              <span className="text-muted-foreground">(you)</span>
            )}
          </Label>
        ))}
      </fieldset>

      <p
        id="composer-error"
        role="alert"
        aria-live="polite"
        className="text-destructive empty:hidden"
      >
        {error}
      </p>

      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="basis-full text-pretty">
            Lock this chain for everyone? Nothing can be added afterwards.
            Anything you wrote above becomes the final note.
          </p>
          <Button
            type="button"
            variant="destructive"
            disabled={Boolean(busy)}
            onClick={() => submit("lock")}
          >
            {busy === "lock" && <Spinner />}
            Lock chain
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={Boolean(busy)}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={Boolean(busy)}>
            {busy === "link" && <Spinner />}
            Add link
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={Boolean(busy)}
            onClick={() => setConfirming(true)}
          >
            Lock chain…
          </Button>
          <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">
            <kbd className="font-mono">⌘/Ctrl&nbsp;Enter</kbd> to send
          </span>
        </div>
      )}
    </form>
  );
}

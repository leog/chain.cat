"use client";

import { DOMAIN, dismiss, type Event, grant } from "@chain/core";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { type Me, type OwnerDesk, publish } from "@/lib/client";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const tag = (e: Event, name: string) =>
  e.tags.find((t) => t[0] === name)?.[1] ?? "";

/** For whoever runs the server: answer offers, and see who left an email. */
export function Owner({
  me,
  desk,
  onDone,
}: {
  me: Me;
  desk: OwnerDesk;
  onDone(): Promise<unknown>;
}) {
  const [busy, setBusy] = useState<string>();
  const [confirming, setConfirming] = useState<string>();
  const [error, setError] = useState<string>();

  async function act(id: string, event: Event) {
    setBusy(id);
    setError(undefined);
    try {
      await publish(event);
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(undefined);
    setConfirming(undefined);
  }

  const offers = [...desk.offers].sort(
    (a, b) => Number(tag(b, "amount")) - Number(tag(a, "amount")),
  );
  const news = desk.people.filter((p) => p.news && p.email);

  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-xl font-semibold tracking-tight">Name offers</h1>
          <p className="text-pretty text-muted-foreground">
            Granting lets that person claim the name, for good. Take payment
            first: nothing is charged here.
          </p>
        </div>
        <p
          role="alert"
          aria-live="polite"
          className="text-destructive empty:hidden"
        >
          {error}
        </p>
        {offers.length === 0 && (
          <p className="text-muted-foreground">No offers are waiting.</p>
        )}
        <ul className="flex flex-col">
          {offers.map((o) => {
            const name = tag(o, "name");
            return (
              <li
                key={o.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b py-3 last:border-b-0"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-baseline gap-2">
                    <span translate="no" className="truncate font-mono text-xs">
                      {name}@{DOMAIN}
                    </span>
                    <span className="font-medium tabular-nums">
                      {usd.format(Number(tag(o, "amount")))}
                    </span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    <a
                      href={`mailto:${o.email}`}
                      className="underline underline-offset-4"
                    >
                      {o.email}
                    </a>{" "}
                    · {day.format(o.created_at * 1000)}
                  </span>
                </div>
                {confirming === o.id ? (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      disabled={Boolean(busy)}
                      onClick={() => act(o.id, grant(me.sk, name, o.pubkey))}
                    >
                      {busy === o.id && <Spinner />}
                      Grant {name}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(busy)}
                      onClick={() => setConfirming(undefined)}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busy)}
                      onClick={() => setConfirming(o.id)}
                    >
                      Grant…
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(busy)}
                      onClick={() => act(o.id, dismiss(me.sk, o.id))}
                    >
                      {busy === o.id && <Spinner />}
                      Dismiss
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <h2 className="font-medium">
            People{" "}
            <span className="tabular-nums text-muted-foreground">
              {desk.people.length}
            </span>
          </h2>
          <p className="text-pretty text-muted-foreground">
            {news.length} asked for news. Only write to those.
          </p>
        </div>
        <ul className="flex flex-col gap-1">
          {desk.people.map((p) => (
            <li
              key={p.name}
              className="flex items-baseline justify-between gap-4"
            >
              <span
                translate="no"
                className="min-w-0 truncate font-mono text-xs"
              >
                {p.name}@{DOMAIN}
              </span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {p.email
                  ? `${p.email}${p.confirmed ? "" : " (unconfirmed)"}`
                  : "no email"}
                {p.news ? " · news" : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

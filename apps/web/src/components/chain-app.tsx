"use client";

import {
  accept,
  address,
  agents,
  type Chain,
  chains,
  contact,
  type Event,
  KIND,
  names,
  tugs,
} from "@chain/core";
import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ChainView } from "@/components/chain-view";
import { NewChain, NewTug } from "@/components/forms";
import { Landing } from "@/components/landing";
import { Owner } from "@/components/owner";
import { Logo, useHref } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Confirm, SignIn, Welcome } from "@/components/welcome";
import {
  fetchEvents,
  loadKey,
  type Me,
  type OwnerDesk,
  ownerDesk,
  publish,
} from "@/lib/client";
import { cn } from "@/lib/utils";

export function ChainApp() {
  const params = useSearchParams();
  const as = params.get("as");
  const href = useHref();
  const [me, setMe] = useState<Me | null>(); // undefined until this browser's key is read
  useEffect(() => setMe(loadKey(as)), [as]);

  if (me === undefined)
    return <p className="p-4 text-muted-foreground">Loading…</p>;
  // Links from emails: confirm an address, allow a sender, stop all mail.
  for (const what of ["confirm", "allow", "stop"] as const) {
    const token = params.get(what);
    const next = what === "confirm" && !me ? href({ join: "1" }) : href();
    if (token) return <Confirm what={what} token={token} next={next} />;
  }
  if (me === null)
    return params.get("join") === "in" ? (
      <SignIn as={as} onDone={setMe} />
    ) : params.has("join") ? (
      // Keyed by name so a link from the offers board starts the form over with that name.
      <Welcome key={params.get("name")} as={as} onDone={setMe} />
    ) : (
      <Landing />
    );
  return <Mailbox me={me} />;
}

function Mailbox({ me }: { me: Me }) {
  const params = useSearchParams();
  const href = useHref();
  const [events, setEvents] = useState<Event[]>();
  const [offline, setOffline] = useState(false);
  const [mail, setMail] = useState(false);
  const [asked, setAsked] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const { events: next, mail } = await fetchEvents(me);
      // Events are only ever added, so an equal count means nothing changed.
      setEvents((prev) => (prev?.length === next.length ? prev : next));
      setMail(mail);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, [me]);

  useEffect(() => {
    refresh();
    // ponytail: polls every 3 s. Move to server-sent events or a relay socket when that hurts.
    const timer = setInterval(() => !document.hidden && refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  // Only the server's owner gets an answer here; for everyone else it stays empty.
  const [desk, setDesk] = useState<OwnerDesk>();
  const loadDesk = useCallback(
    () =>
      ownerDesk(me)
        .then(setDesk)
        .catch(() => {}),
    [me],
  );
  useEffect(() => {
    loadDesk();
  }, [loadDesk]);

  const who = useMemo(() => names(events ?? []), [events]);
  const bots = useMemo(() => agents(events ?? []), [events]);
  const label = useCallback(
    (pk: string) =>
      who.has(pk)
        ? address(who.get(pk) as string) + (bots.has(pk) ? " (agent)" : "")
        : `${pk.slice(0, 8)}…`,
    [who, bots],
  );
  const all = useMemo(
    () =>
      chains(events ?? [], me.pk).sort(
        (a, b) =>
          (b.links.at(-1)?.created_at ?? 0) - (a.links.at(-1)?.created_at ?? 0),
      ),
    [events, me.pk],
  );
  const pending = useMemo(() => tugs(events ?? [], me.pk), [events, me.pk]);

  // The email this person left, while the server is still waiting for them to confirm it.
  const left = events?.findLast(
    (e) => e.kind === KIND.CONTACT && e.pubkey === me.pk,
  );
  const unconfirmed =
    mail &&
    left &&
    !events?.some(
      (e) => e.kind === KIND.CONFIRMED && e.content === left.content,
    );

  const view = params.get("new");
  const chain = all.find((c) => c.id === params.get("c"));
  const focused = Boolean(view || chain); // on a phone, show either the list or the detail
  useEffect(() => {
    document.title = chain ? `${chain.title || "Untitled"} · Chain` : "Chain";
  }, [chain]);

  const open = all.filter((c) => !c.locked);
  const sections: [string, Chain[]][] = [
    ["Your turn", open.filter((c) => c.hook.includes(me.pk))],
    ["Waiting on others", open.filter((c) => !c.hook.includes(me.pk))],
    ["Locked", all.filter((c) => c.locked)],
  ];

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b px-4">
        <div className="flex items-center gap-2">
          <Link
            href={href()}
            translate="no"
            className="flex items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Logo />
            Chain
          </Link>
          <Badge variant="outline">Experiment</Badge>
        </div>
        <span
          translate="no"
          className="truncate font-mono text-xs text-muted-foreground"
        >
          {label(me.pk)}
        </span>
      </header>
      {offline && (
        <output className="block border-b bg-muted px-4 py-1.5 text-xs">
          Can’t reach the server. Retrying…
        </output>
      )}

      {unconfirmed && (
        <output className="block border-b bg-muted px-4 py-1.5 text-xs text-pretty">
          {asked ? (
            `Sent to ${left.content}. If nothing arrives, check spam: only one link goes out per day.`
          ) : (
            <>
              Confirm {left.content} so your saved key can only be fetched
              through a link sent there. Check your inbox, or{" "}
              <button
                type="button"
                className="underline underline-offset-4"
                onClick={() =>
                  publish(
                    contact(
                      me.sk,
                      left.content,
                      left.tags.some((t) => t[0] === "news"),
                    ),
                  ).then(
                    () => setAsked(true),
                    () => {},
                  )
                }
              >
                send the link
              </button>
              .
            </>
          )}
        </output>
      )}

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Chains"
          className={cn(
            "w-full shrink-0 flex-col gap-5 overflow-y-auto overscroll-contain border-r p-3 md:flex md:w-80",
            focused ? "hidden" : "flex",
          )}
        >
          <div className="flex gap-2">
            <Link
              href={href({ new: "chain" })}
              className={cn(buttonVariants(), "flex-1")}
            >
              <PlusIcon aria-hidden="true" />
              New chain
            </Link>
            <Link
              href={href({ new: "tug" })}
              className={cn(buttonVariants({ variant: "outline" }), "flex-1")}
            >
              Tug
            </Link>
          </div>

          {desk && (
            <Link
              href={href({ new: "owner" })}
              className="flex justify-between rounded-md px-2 py-1.5 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Name offers
              <span className="tabular-nums text-muted-foreground">
                {desk.offers.length}
              </span>
            </Link>
          )}

          {!events ? (
            <p className="px-2 text-muted-foreground">Loading…</p>
          ) : (
            <>
              {pending.length > 0 && (
                <Section title="Tugs" count={pending.length}>
                  {pending.map((k) => (
                    <Tug
                      key={k.id}
                      tug={k}
                      from={label(k.pubkey)}
                      me={me}
                      onDone={refresh}
                    />
                  ))}
                </Section>
              )}
              {sections.map(
                ([title, list]) =>
                  list.length > 0 && (
                    <Section key={title} title={title} count={list.length}>
                      {list.map((c) => (
                        <li key={c.id}>
                          <Link
                            href={href({ c: c.id })}
                            aria-current={
                              c.id === chain?.id ? "page" : undefined
                            }
                            className="flex flex-col gap-0.5 rounded-md px-2 py-1.5 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-muted"
                          >
                            <span className="truncate font-medium">
                              {c.title || "Untitled"}
                            </span>
                            <span
                              translate="no"
                              className="truncate text-xs text-muted-foreground"
                            >
                              {c.participants
                                .filter((p) => p !== me.pk)
                                .map(label)
                                .join(", ") || "Only you"}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </Section>
                  ),
              )}
              {all.length === 0 && pending.length === 0 && (
                <p className="px-2 text-pretty text-muted-foreground">
                  No chains yet. Start one with someone you know, or tug on
                  someone new.
                </p>
              )}
            </>
          )}
        </nav>

        <main
          id="main"
          className={cn(
            "min-w-0 flex-1 overflow-y-auto",
            focused ? "block" : "hidden md:block",
          )}
        >
          <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-6">
            <Link
              href={href()}
              className="self-start rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:hidden"
            >
              ← All chains
            </Link>
            {view === "chain" ? (
              <NewChain me={me} events={events ?? []} onDone={refresh} />
            ) : view === "tug" ? (
              <NewTug me={me} />
            ) : view === "owner" && desk ? (
              <Owner me={me} desk={desk} onDone={loadDesk} />
            ) : chain ? (
              <ChainView
                key={chain.id}
                chain={chain}
                me={me}
                label={label}
                bots={bots}
                onDone={refresh}
              />
            ) : (
              <p className="py-16 text-center text-muted-foreground">
                {params.get("c") && events
                  ? "That chain is not in your list."
                  : "Pick a chain, or start a new one."}
              </p>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="flex justify-between px-2 text-xs font-medium text-muted-foreground">
        {title}
        <span className="tabular-nums">{count}</span>
      </h2>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </section>
  );
}

function Tug({
  tug,
  from,
  me,
  onDone,
}: {
  tug: Event;
  from: string;
  me: Me;
  onDone(): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function allow() {
    setBusy(true);
    setError(undefined);
    try {
      await publish(accept(me.sk, tug));
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <li className="flex flex-col gap-2 rounded-md border p-2">
      <span translate="no" className="truncate font-mono text-xs">
        {from}
      </span>
      {tug.content && (
        <p className="break-words whitespace-pre-wrap">{tug.content}</p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        disabled={busy}
        onClick={allow}
      >
        {busy && <Spinner />}
        Accept
      </Button>
    </li>
  );
}

"use client";

import {
  backup,
  contact,
  DOMAIN,
  getPublicKey,
  offer,
  profile,
  restore,
} from "@chain/core";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Field, field, Submit, useForm } from "@/components/forms";
import { Logo, useHref } from "@/components/shared";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  fetchBackup,
  follow,
  type Me,
  type NamesView,
  namesView,
  pendingKey,
  publish,
  saveKey,
} from "@/lib/client";

type Props = { as: string | null; onDone(me: Me): void };

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const local = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(new RegExp(`@${DOMAIN}$`), "");
const PASSWORD_MIN = 10;

const says: Record<string, string> = {
  invalid: "Use up to 32 lowercase letters, digits, dots or dashes.",
  reserved: "That name is reserved.",
  taken: "That name is taken.",
  free: "That name is free.",
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" className="flex min-h-dvh justify-center px-4 py-16">
      <div className="flex w-full max-w-sm flex-col gap-10">{children}</div>
    </main>
  );
}

/** Pick an address. Ordinary names are free; held-back ones take offers. */
export function Welcome({ as, onDone }: Props) {
  const href = useHref();
  const [me] = useState(() => pendingKey(as));
  const [name, setName] = useState(local(useSearchParams().get("name") ?? ""));
  const [info, setInfo] = useState<NamesView>();
  const [sent, setSent] = useState<string>();
  const [tick, setTick] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick re-asks after an offer
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () =>
        namesView(name, me)
          .then((v) => live && setInfo(v))
          .catch(() => {}),
      200,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [name, me, tick]);

  const state = info?.name?.name === name ? info.name : undefined;
  const offering = state?.status === "held" && !state.granted;
  const min = info?.min ?? 10;

  const { errors, busy, onSubmit } = useForm(
    async ({ email, news, amount, password }) => {
      if (!name) return { name: "Pick a name." };
      if (!state) return { name: "Still checking that name. Try again." };
      if (state.status !== "free" && state.status !== "held")
        return { name: says[state.status] };

      if (offering) {
        const dollars = Number(amount);
        if (!Number.isInteger(dollars) || dollars < min)
          return {
            amount: `Offer ${usd.format(min)} or more, in whole dollars.`,
          };
        if (!email) return { email: "Add an email so you can be reached." };
        try {
          await publish(contact(me.sk, email, news === "on"));
        } catch (err) {
          return { email: (err as Error).message };
        }
        await publish(offer(me.sk, name, dollars));
        setSent(`${usd.format(dollars)} for ${name}@${DOMAIN}`);
        setTick((t) => t + 1);
        return;
      }

      if ((password ?? "").length < PASSWORD_MIN)
        return { password: `Use ${PASSWORD_MIN} characters or more.` };
      if (email)
        try {
          await publish(contact(me.sk, email, news === "on"));
        } catch (err) {
          return { email: (err as Error).message };
        }
      // The name goes last: it is the one step that cannot be taken back.
      await publish(backup(me.sk, password as string));
      try {
        await publish(profile(me.sk, name));
      } catch (err) {
        return { name: (err as Error).message };
      }
      saveKey(as, me.sk);
      onDone(me);
    },
  );

  return (
    <Shell>
      <form onSubmit={onSubmit} className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <Logo className="size-8" />
          <h1 className="text-2xl font-semibold tracking-tight">
            Pick your address
          </h1>
          <p className="text-pretty text-muted-foreground">
            Ordinary names are free. Names of four characters or fewer and
            common words are held back, and offers for them fund{" "}
            <span translate="no">Chain</span>.
          </p>
        </div>

        <Field name="name" label="Address" error={errors.name}>
          <div className="flex items-center gap-2">
            <Input
              {...field("name", errors)}
              value={name}
              onChange={(e) => {
                setName(local(e.target.value));
                setSent(undefined);
              }}
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="ada…"
            />
            <span translate="no" className="font-mono text-muted-foreground">
              @{DOMAIN}
            </span>
          </div>
          <p
            aria-live="polite"
            className="text-xs text-muted-foreground empty:hidden"
          >
            {!state
              ? ""
              : state.granted
                ? "This name is yours to claim."
                : state.status === "held"
                  ? state.top
                    ? `Held back. Highest offer so far: ${usd.format(state.top)}.`
                    : "Held back. No offers yet."
                  : says[state.status]}
          </p>
        </Field>

        {offering && (
          <Field
            name="amount"
            label="Your offer, in US dollars"
            error={errors.amount}
          >
            <Input
              {...field("amount", errors)}
              type="number"
              inputMode="numeric"
              min={min}
              step={1}
              autoComplete="off"
              placeholder={`${Math.max(min, (state?.top ?? 0) + 10)}…`}
              className="tabular-nums"
            />
          </Field>
        )}

        <Field
          name="email"
          label={offering ? "Email" : "Email (optional)"}
          error={errors.email}
        >
          <Input
            {...field("email", errors)}
            key={info?.email}
            defaultValue={info?.email}
            type="email"
            autoComplete="email"
            spellCheck={false}
            placeholder="you@example.com…"
          />
          <Label className="font-normal">
            <Checkbox name="news" />
            Send me news about <span translate="no">Chain</span>
          </Label>
        </Field>

        {!offering && (
          <Field name="password" label="Password" error={errors.password}>
            <Input
              {...field("password", errors)}
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
            />
            <p className="text-pretty text-xs text-muted-foreground">
              Gets you back in on another device. It cannot be reset: your key
              is locked with it in this browser and we never see it.
            </p>
          </Field>
        )}

        <p
          role="alert"
          aria-live="polite"
          className="text-destructive empty:hidden"
        >
          {errors.form}
        </p>
        <output aria-live="polite" className="text-pretty empty:hidden">
          {sent &&
            `Offer sent: ${sent}. If it is accepted you get an email, and you claim the name from this browser.`}
        </output>

        <Submit busy={busy}>
          {offering
            ? "Make offer"
            : state?.granted
              ? "Claim address"
              : "Create address"}
        </Submit>
        {offering && (
          <p className="text-pretty text-xs text-muted-foreground">
            Offers are public and not binding. Nothing is charged here.
          </p>
        )}
        <p className="text-pretty text-xs text-muted-foreground">
          Chain is an experiment. Going on means you accept the{" "}
          <Link href="/terms" className="underline underline-offset-4">
            terms and privacy
          </Link>
          .
        </p>
        <p className="text-xs text-muted-foreground">
          Already have an address?{" "}
          <Link
            href={href({ join: "in" })}
            className="text-foreground underline underline-offset-4"
          >
            Sign in
          </Link>
        </p>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">Offers</h2>
        {info?.board.length ? (
          <ul className="flex flex-col">
            {info.board.map((b) => {
              const mine = info.mine.find((m) => m.name === b.name);
              return (
                <li key={b.name} className="border-b last:border-b-0">
                  <Link
                    href={href({ join: "1", name: b.name })}
                    className="flex items-baseline justify-between gap-4 rounded-md py-2 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <span
                      translate="no"
                      className="min-w-0 truncate font-mono text-xs"
                    >
                      {b.name}@{DOMAIN}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {mine?.amount ? (
                        <span className="text-xs text-muted-foreground">
                          yours {usd.format(mine.amount)} ·{" "}
                        </span>
                      ) : null}
                      {usd.format(b.top)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-pretty text-muted-foreground">
            {info
              ? "No offers yet. Type a short name above to make the first one."
              : "Loading…"}
          </p>
        )}
        {info?.mine
          .filter((m) => m.granted)
          .map((m) => (
            <Link
              key={m.name}
              href={href({ join: "1", name: m.name })}
              className="underline underline-offset-4"
            >
              {m.name}@{DOMAIN} is yours to claim
            </Link>
          ))}
      </section>
    </Shell>
  );
}

/** Get back in with an address and the password that locks its saved key. */
export function SignIn({ as, onDone }: Props) {
  const href = useHref();
  const params = useSearchParams();
  const t = params.get("t"); // present when arriving from the emailed link
  const [sent, setSent] = useState(false);
  const { errors, busy, onSubmit } = useForm(async ({ name, password }) => {
    setSent(false);
    if (!name) return { name: "Enter your address." };
    if (!password) return { password: "Enter your password." };
    let saved: string | undefined;
    try {
      saved = (await fetchBackup(local(name), t)).backup;
    } catch (err) {
      return { name: (err as Error).message };
    }
    if (!saved) return void setSent(true);
    try {
      const sk = restore(saved, password);
      saveKey(as, sk);
      onDone({ sk, pk: getPublicKey(sk) });
    } catch {
      return { password: "That password does not open this address." };
    }
  });

  return (
    <Shell>
      <form onSubmit={onSubmit} className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <Logo className="size-8" />
          <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
          {t && (
            <p className="text-pretty text-muted-foreground">
              Enter your password to finish.{" "}
              <Link
                href={href({ join: "in", name: params.get("name") ?? "" })}
                className="text-foreground underline underline-offset-4"
              >
                Link expired?
              </Link>
            </p>
          )}
        </div>
        <Field name="name" label="Address" error={errors.name}>
          <div className="flex items-center gap-2">
            <Input
              {...field("name", errors)}
              defaultValue={params.get("name") ?? ""}
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="ada…"
            />
            <span translate="no" className="font-mono text-muted-foreground">
              @{DOMAIN}
            </span>
          </div>
        </Field>
        <Field name="password" label="Password" error={errors.password}>
          <Input
            {...field("password", errors)}
            type="password"
            autoComplete="current-password"
          />
        </Field>
        <output aria-live="polite" className="text-pretty empty:hidden">
          {sent &&
            "We sent a sign-in link to the email confirmed for that address. Open it on this device to finish."}
        </output>
        <Submit busy={busy}>Sign in</Submit>
        <p className="text-xs text-muted-foreground">
          New here?{" "}
          <Link
            href={href({ join: "1" })}
            className="text-foreground underline underline-offset-4"
          >
            Pick your address
          </Link>
        </p>
      </form>
    </Shell>
  );
}

const landed = {
  confirm: (d: { email?: string }) => [
    "Email confirmed",
    `${d.email} is confirmed.`,
  ],
  allow: (d: { from?: string }) => [
    "Allowed",
    `${d.from}@${DOMAIN} can now write to you. Their messages arrive as email. Answering by email is not connected yet.`,
  ],
  stop: (d: { email?: string }) => [
    "Stopped",
    `${d.email} will get no more mail from Chain.`,
  ],
};

/** Where a link in an email lands: it confirms an address, allows a sender, or stops all mail. */
export function Confirm({
  what,
  token,
  next,
}: {
  what: keyof typeof landed;
  token: string;
  next: string;
}) {
  const [state, setState] = useState<string[]>();
  useEffect(() => {
    follow(what, token).then(
      (d) => setState(landed[what](d)),
      (err: Error) => setState(["That did not work", err.message]),
    );
  }, [what, token]);
  return (
    <Shell>
      <div className="flex flex-col items-start gap-3">
        <Logo className="size-8" />
        <h1 className="text-2xl font-semibold tracking-tight">
          {state?.[0] ?? "One moment…"}
        </h1>
        <p aria-live="polite" className="text-pretty text-muted-foreground">
          {state?.[1]}
        </p>
        {state && (
          <Link href={next} className={buttonVariants({ variant: "outline" })}>
            Continue
          </Link>
        )}
      </div>
    </Shell>
  );
}

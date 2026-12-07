"use client";

import {
  DOMAIN,
  type Event,
  KNOCK_MAX,
  contacts,
  generateSecretKey,
  getPublicKey,
  knock,
  open,
  profile,
} from "@chain/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { Logo, useHref } from "@/components/shared";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { type Me, publish, resolve, saveKey } from "@/lib/client";

type Errors = Record<string, string | undefined>;
const outside = (a: string) =>
  a.includes("@") && !a.toLowerCase().endsWith(`@${DOMAIN}`);

/** Runs a submit handler, shows the errors it returns next to their fields, and focuses the first. */
function useForm(
  run: (data: Record<string, string>) => Promise<Errors | undefined>,
) {
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const data = Object.fromEntries(
      [...new FormData(form)].map(([k, v]) => [k, String(v).trim()]),
    );
    setBusy(true);
    let found: Errors;
    try {
      found = (await run(data)) ?? {};
    } catch (err) {
      found = { form: (err as Error).message };
    }
    setErrors(found);
    setBusy(false);
    const first = Object.keys(found).find((k) => found[k] && k !== "form");
    if (first) form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }
  return { errors, busy, onSubmit };
}

function Field({
  name,
  label,
  error,
  children,
}: {
  name: string;
  label: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={name}>{label}</Label>
      {children}
      <p
        id={`${name}-error`}
        role="alert"
        aria-live="polite"
        className="text-destructive empty:hidden"
      >
        {error}
      </p>
    </div>
  );
}

const field = (name: string, errors: Errors) => ({
  id: name,
  name,
  "aria-invalid": errors[name] ? (true as const) : undefined,
  "aria-describedby": errors[name] ? `${name}-error` : undefined,
});

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button type="submit" disabled={busy} className="self-start">
      {busy && <Spinner />}
      {children}
    </Button>
  );
}

export function Welcome({
  as,
  onDone,
}: {
  as: string | null;
  onDone(me: Me): void;
}) {
  const { errors, busy, onSubmit } = useForm(async ({ name }) => {
    const wanted = (name ?? "")
      .toLowerCase()
      .replace(new RegExp(`@${DOMAIN}$`), "");
    if (!wanted) return { name: "Pick a name." };
    const sk = generateSecretKey();
    try {
      await publish(profile(sk, wanted));
    } catch (err) {
      return { name: (err as Error).message };
    }
    saveKey(as, sk);
    onDone({ sk, pk: getPublicKey(sk) });
  });

  return (
    <main id="main" className="flex min-h-dvh items-center justify-center p-4">
      <form onSubmit={onSubmit} className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex flex-col gap-3">
          <Logo className="size-8" />
          <h1 className="text-2xl font-semibold tracking-tight">
            Pick your address
          </h1>
          <p className="text-pretty text-muted-foreground">
            <span translate="no">Chain</span> sits between email and chat. Every
            conversation is a chain, and it is always clear whose turn it is.
          </p>
        </div>
        <Field name="name" label="Address" error={errors.name}>
          <div className="flex items-center gap-2">
            <Input
              {...field("name", errors)}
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
        <Submit busy={busy}>Create address</Submit>
        <p className="text-pretty text-xs text-muted-foreground">
          Your key is created and kept in this browser only. There is no
          password and no way to recover it yet.
        </p>
      </form>
    </main>
  );
}

export function NewChain({
  me,
  events,
  onDone,
}: {
  me: Me;
  events: Event[];
  onDone(): Promise<void>;
}) {
  const router = useRouter();
  const href = useHref();
  const { errors, busy, onSubmit } = useForm(async ({ to, title, text }) => {
    const addresses = (to ?? "").split(/[\s,;]+/).filter(Boolean);
    if (!addresses.length) return { to: "Add at least one address." };
    if (!title) return { title: "Give the chain a title." };
    if (!text) return { text: "Write the first message." };

    const known = contacts(events, me.pk);
    const people: string[] = [];
    for (const a of addresses) {
      const pk = await resolve(me, a).catch(() => undefined);
      if (!pk) return { to: `Nobody is at ${a}.` };
      if (pk === me.pk) continue;
      if (!known.has(pk)) {
        if (!outside(a))
          return {
            to: `${a} has not accepted a knock from you yet. Knock first.`,
          };
        await publish(knock(me.sk, pk, "")); // email needs no knock: the bridge accepts at once
      }
      people.push(pk);
    }
    if (!people.length) return { to: "Add someone other than yourself." };

    const first = open(me.sk, { title, to: people, text });
    await publish(first);
    await onDone();
    router.push(href({ c: first.id }));
  });

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <h1 className="text-xl font-semibold tracking-tight">New chain</h1>
      <Field name="to" label="To" error={errors.to}>
        <Input
          {...field("to", errors)}
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={`ada@${DOMAIN}, grace@example.com…`}
        />
        <p className="text-pretty text-xs text-muted-foreground">
          People on <span translate="no">Chain</span> must have accepted a knock
          from you. Any other email address works straight away: they get an
          email when it is their turn.
        </p>
      </Field>
      <Field name="title" label="Title" error={errors.title}>
        <Input
          {...field("title", errors)}
          autoComplete="off"
          placeholder="Pricing for next year…"
        />
      </Field>
      <Field name="text" label="Message" error={errors.text}>
        <Textarea
          {...field("text", errors)}
          rows={6}
          placeholder="Write the first link…"
        />
      </Field>
      <p
        role="alert"
        aria-live="polite"
        className="text-destructive empty:hidden"
      >
        {errors.form}
      </p>
      <Submit busy={busy}>Start chain</Submit>
    </form>
  );
}

export function NewKnock({ me }: { me: Me }) {
  const href = useHref();
  const [sent, setSent] = useState<string>();
  const [length, setLength] = useState(0);
  const { errors, busy, onSubmit } = useForm(async ({ to, text }) => {
    if (!to) return { to: "Enter an address." };
    if (outside(to))
      return {
        to: "Email addresses need no knock. Start a chain with them directly.",
      };
    if (!text) return { text: "Say who you are and what you want." };
    const pk = await resolve(me, to).catch(() => undefined);
    if (!pk) return { to: `Nobody is at ${to}.` };
    await publish(knock(me.sk, pk, text));
    setSent(to);
  });

  if (sent)
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold tracking-tight">Knock sent</h1>
        <p className="text-pretty text-muted-foreground">
          You can start chains with <span translate="no">{sent}</span> once they
          accept. They only get this one message from you until then.
        </p>
        <Link
          href={href()}
          className={`${buttonVariants({ variant: "outline" })} self-start`}
        >
          Back to chains
        </Link>
      </div>
    );

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold tracking-tight">Knock</h1>
        <p className="text-pretty text-muted-foreground">
          A knock is the one short message you can send to someone who does not
          know you. If they accept, you can start chains with each other.
        </p>
      </div>
      <Field name="to" label="To" error={errors.to}>
        <Input
          {...field("to", errors)}
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={`ada@${DOMAIN}…`}
        />
      </Field>
      <Field name="text" label="Message" error={errors.text}>
        <Textarea
          {...field("text", errors)}
          rows={3}
          maxLength={KNOCK_MAX}
          placeholder="Who you are and what you want…"
          onChange={(e) => setLength(e.target.value.length)}
        />
        <p className="self-end text-xs tabular-nums text-muted-foreground">
          {length} / {KNOCK_MAX}
        </p>
      </Field>
      <p
        role="alert"
        aria-live="polite"
        className="text-destructive empty:hidden"
      >
        {errors.form}
      </p>
      <Submit busy={busy}>Send knock</Submit>
    </form>
  );
}

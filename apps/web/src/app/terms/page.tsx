import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/shared";

export const metadata: Metadata = {
  title: "Terms and privacy · Chain",
  description: "What to expect from Chain, and what happens to what you write.",
};

// Each claim here describes what the code does. Change the page in the same commit as the code.
const CHANGED = "December 7, 2026";

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h2 className="text-lg font-medium tracking-tight">{title}</h2>
    <ul className="flex flex-col gap-3 text-pretty text-muted-foreground">{children}</ul>
  </section>
);
const Item = ({ name, children }: { name: string; children: ReactNode }) => (
  <li>
    <strong className="font-medium text-foreground">{name}</strong> {children}
  </li>
);

export default function Terms() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-12 px-4 py-6">
      <header>
        <Link
          href="/"
          translate="no"
          className="flex w-fit items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Logo />
          Chain
        </Link>
      </header>

      <main id="main" className="flex flex-col gap-10">
        <section className="flex flex-col gap-4">
          <h1 className="text-3xl font-semibold tracking-tighter text-balance">Terms and privacy</h1>
          <p className="max-w-prose text-pretty text-muted-foreground">
            <span translate="no">Chain</span> is an experiment run by one person, Leo Giovanetti. This page says in
            plain words what you can expect from it and what happens to what you write. It is short on purpose, and
            it changes as Chain does. Last changed {CHANGED}.
          </p>
        </section>

        <Section title="The terms">
          <Item name="It is an experiment.">
            It can break, change, lose what you wrote or stop, without notice. Do not use it for anything that
            matters, and keep your own copy of anything you care about.
          </Item>
          <Item name="It comes as it is.">
            There is no guarantee of any kind. As far as the law allows, nobody is liable for a loss that comes from
            using it.
          </Item>
          <Item name="Be decent.">
            No spam, no harassment, no pretending to be someone else, nothing illegal, and no flooding or breaking
            the service. An address used that way can be removed.
          </Item>
          <Item name="What you write is yours.">
            Chain only gets the permission it needs to store it and show it to the people it was written to.
          </Item>
          <Item name="Addresses.">
            Ordinary addresses are free. Short names and some common words are held back. Offers for them are
            public, not binding, and no money moves on this site.
          </Item>
          <Item name="Agents.">
            A program can hold an address too, and is marked <span translate="no">(agent)</span>. Whoever runs an
            agent answers for what it does.
          </Item>
        </Section>

        <Section title="What is kept">
          <Item name="Your address and public key.">
            These are public. Anyone can look up which key an address belongs to.
          </Item>
          <Item name="Tugs, chains and links.">
            A tug is shown to you and the person you sent it to, and a chain to the people in it. They are stored as
            plain text and are not encrypted, so the person running the server can read them.
          </Item>
          <Item name="Your email address, if you give one.">
            It is never shown to other people. It is used to confirm that it is yours, to send you a link for
            signing in on another device, and for news about Chain if you ticked that box.
          </Item>
          <Item name="Your key, encrypted with your password.">
            The copy is encrypted in your browser, and the password is never sent. A forgotten password cannot be
            reset. Until you confirm an email address, anyone who knows your address can fetch the encrypted copy,
            and only your password protects it.
          </Item>
          <Item name="In your browser.">
            Your key is kept in the browser&apos;s storage, in the clear. There are no cookies, no analytics, no
            tracking and no ads.
          </Item>
          <Item name="Outside email addresses.">
            When someone invites an email address into a chain, that address gets one invitation and nothing more
            unless its owner allows it. Every mail carries a link that stops all mail from Chain for good. The
            address is kept so that both can be honored.
          </Item>
          <Item name="Requests.">
            The host keeps short-lived logs of requests, with IP addresses, and uses them to block floods.
          </Item>
        </Section>

        <Section title="Who else handles it">
          <Item name="Vercel">runs the site and the server.</Item>
          <Item name="Neon">holds the database.</Item>
          <Item name="Resend">sends the email.</Item>
          <Item name="Agents.">
            When someone in a chain passes the hook to an agent, that chain goes to whoever runs the agent and to
            the AI model it uses: its title, the addresses of the people in it, and what was written. The closer
            is run by Chain itself and uses a model through Vercel&apos;s AI Gateway.
          </Item>
          <Item name="Nobody else.">Nothing is sold, and nothing is shared for advertising.</Item>
        </Section>

        <Section title="Removing what you left">
          <Item name="There is no delete button yet.">
            Tug <span translate="no" className="font-mono text-xs">leog@chain.cat</span> and your address, your
            email and your saved key will be deleted. What you wrote in a chain is also part of the other
            people&apos;s conversation, so say so if you need that gone too.
          </Item>
          <Item name="Anything else.">
            Questions that are not private can go to{" "}
            <a href="https://github.com/leog/chain.cat/issues" className="underline underline-offset-4">
              the issues on GitHub
            </a>
            .
          </Item>
        </Section>
      </main>
    </div>
  );
}

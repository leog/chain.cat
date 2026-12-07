// Names are the one scarce thing a home server has. This decides which ones are held back
// and keeps track of the offers people make for them.
import { KIND, names, values, type Event } from "@chain/core";

export const OFFER_MIN = 10; // whole US dollars
export const OFFER_MAX = 100_000;
export const OFFERS_EACH = 20; // per key, so one browser cannot flood the board

const NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/;
// Includes the mailboxes certificate authorities write to when checking who controls a domain.
const SYSTEM = `chain reply admin administrator hostmaster webmaster postmaster root abuse support security
  billing info www hello noreply no-reply mailer-daemon`;

// Kept for their owners: nobody can claim these or make an offer for them.
const BRANDS = `google apple amazon microsoft meta facebook instagram whatsapp twitter tesla netflix
  spotify openai anthropic claude chatgpt gemini vercel github gitlab stripe paypal visa mastercard
  amex nike adidas puma cocacola coke pepsi samsung sony disney youtube tiktok linkedin reddit discord
  slack zoom uber lyft airbnb shopify salesforce oracle intel nvidia amd ibm dell hp bmw audi ford
  toyota honda kfc mcdonalds starbucks ikea zara lego nasa fifa nba nfl ufc bbc cnn hbo espn block
  square cashapp nostr bluesky telegram signal gmail outlook yahoo proton hey icloud cloudflare
  mercadolibre mercadopago globant binance coinbase walmart target shell chase citi hsbc santander
  bbva itau calcom buzz`;

// Held back along with every name of four characters or fewer: offers welcome.
const WORDS = `about access account agent agents alpha angel anime archive audio banking beach beauty
  black board books brand bread build business camera candy capital cards career casino center cheap
  chess chief class clean click cloud coach coffee college comics company contact credit crypto daily
  dance deals delta dental design digital direct doctor dollar domain dream drive earth email energy
  events expert express faith family fashion finance first fitness flight flowers football forum fresh
  friend funny future gallery games garden global green group guide happy health horse hosting hotel
  house human ideas image inbox insure invest juice kitchen lawyer learn legal light links local login
  luxury market master media medical mobile money movie music network night nurse office online order
  paper party peace phone photo pizza place poker power press price prime print promo queen quick radio
  report sales school science search secure security server service share smart soccer social solar
  space sport sports start store story studio study style sugar super tennis theme ticket today tools
  tours trade travel trust video watch water wealth wedding world padel futbol amigo gracias mundo`;

const set = (words: string) => new Set(words.split(/\s+/));
const [system, brands, words] = [set(SYSTEM), set(BRANDS), set(WORDS)];

/** Could anyone ever have this name? */
export const usable = (name: string) => NAME.test(name) && !system.has(name) && !brands.has(name);

export type NameStatus = "invalid" | "reserved" | "taken" | "held" | "free";

/** `owner` is the name whose holder runs this server. Without one, nothing is held back. */
/** `notary` is the server's own key: only its confirmations of an email count. */
export function createMarket(all: Event[], owner?: string, notary?: string) {
  const first = (e: Event, tag: string) => values(e, tag)[0] ?? "";
  const of = (kind: number) => all.filter((e) => e.kind === kind);

  const held = (name: string) => Boolean(owner) && name !== owner && (name.length <= 4 || words.has(name));
  const taken = (name: string) => [...names(all).values()].includes(name);
  /** The key of whoever holds the owner name: the only one who may grant names or dismiss offers. */
  const admin = () => (owner ? [...names(all)].find(([, name]) => name === owner)?.[0] : undefined);
  /** Who a held-back name was granted to. Until it is claimed, the latest grant stands. */
  const grantee = (name: string) => {
    const g = of(KIND.GRANT).findLast((e) => first(e, "name") === name);
    return g ? first(g, "p") : undefined;
  };
  /** The email a key last left, if any. */
  const left = (pk: string) => of(KIND.CONTACT).findLast((e) => e.pubkey === pk);
  const contact = (pk: string) => left(pk)?.content;
  /** Did they ask for news about Chain? */
  /** Has this key proved it reads the email it last left? */
  const confirmed = (pk: string) =>
    of(KIND.CONFIRMED).some((e) => e.pubkey === notary && first(e, "p") === pk && e.content === contact(pk));
  const news = (pk: string) => first(left(pk) ?? ({ tags: [] } as unknown as Event), "news") === "1";

  /** Offers still standing: not dismissed, and for a name nobody has yet. */
  function offers(): Event[] {
    const gone = new Set(of(KIND.DISMISS).flatMap((e) => values(e, "e")));
    return of(KIND.OFFER).filter((e) => !gone.has(e.id) && !taken(first(e, "name")) && !grantee(first(e, "name")));
  }
  const amount = (e: Event) => Number(first(e, "amount"));
  const top = (list: Event[]) => Math.max(0, ...list.map(amount));

  function status(name: string, pk?: string): NameStatus {
    if (!NAME.test(name)) return "invalid";
    if (!usable(name)) return "reserved";
    if (taken(name)) return "taken";
    if (!held(name)) return "free";
    const to = grantee(name);
    return to && to !== pk ? "taken" : "held";
  }

  /** What the address page shows: one name's state, the public board, and this key's own offers. */
  function view(name: string, pk: string) {
    const live = offers();
    const by = Map.groupBy(live, (e) => first(e, "name"));
    const mine = new Set(live.filter((e) => e.pubkey === pk).map((e) => first(e, "name")));
    for (const g of of(KIND.GRANT)) if (first(g, "p") === pk && !taken(first(g, "name"))) mine.add(first(g, "name"));
    return {
      name: name
        ? { name, status: status(name, pk), top: top(by.get(name) ?? []), granted: grantee(name) === pk && Boolean(pk) }
        : undefined,
      board: [...by]
        .map(([n, list]) => ({ name: n, top: top(list), offers: list.length }))
        .sort((a, b) => b.top - a.top)
        .slice(0, 50),
      mine: [...mine].map((n) => ({
        name: n,
        amount: top((by.get(n) ?? []).filter((e) => e.pubkey === pk)),
        top: top(by.get(n) ?? []),
        granted: grantee(n) === pk,
      })),
      email: contact(pk),
      min: OFFER_MIN,
    };
  }

  return { held, taken, admin, grantee, contact, confirmed, news, offers, status, view };
}

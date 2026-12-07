import {
  type Event,
  generateSecretKey,
  getPublicKey,
  keyFromHex,
  keyToHex,
  token,
} from "@chain/core";

export type Me = { sk: Uint8Array; pk: string };

// ponytail: the secret key sits in localStorage in the clear. Move to a browser signer
// (NIP-07) or a passkey-wrapped key before real use.
// `as` lets one browser hold several people (?as=ana), which is handy for trying it alone.
const slot = (as: string | null) => `chain.key${as ? `.${as}` : ""}`;

export function loadKey(as: string | null): Me | null {
  const hex = localStorage.getItem(slot(as));
  if (!hex || !/^[0-9a-f]{64}$/.test(hex)) return null;
  const sk = keyFromHex(hex);
  return { sk, pk: getPublicKey(sk) };
}

export const saveKey = (as: string | null, sk: Uint8Array) =>
  localStorage.setItem(slot(as), keyToHex(sk));

/** The key a visitor uses before they have an address: for offers, and then for the address itself. */
export function pendingKey(as: string | null): Me {
  const at = `chain.pending${as ? `.${as}` : ""}`;
  const hex = localStorage.getItem(at);
  const sk =
    hex && /^[0-9a-f]{64}$/.test(hex) ? keyFromHex(hex) : generateSecretKey();
  localStorage.setItem(at, keyToHex(sk));
  return { sk, pk: getPublicKey(sk) };
}

async function call(
  method: "GET" | "POST",
  path: string,
  me?: Me,
  body?: unknown,
) {
  const url = location.origin + path;
  const res = await fetch(url, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: me
      ? { authorization: await token(me.sk, url, method) }
      : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(sentence(data.error ?? "something went wrong"));
  return data;
}

// "restricted: tug first" → "Tug first."
const sentence = (s: string) => {
  const text = s.replace(/^\w+: /, "");
  return `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}.`;
};

export const publish = (e: Event) => call("POST", "/api/events", undefined, e);
/** `mail` says whether this server confirms email addresses. */
export const fetchEvents = (
  me: Me,
): Promise<{ events: Event[]; mail: boolean }> =>
  call("GET", "/api/events", me);
/** What a link in an email does: confirm an address, allow a sender, or stop all mail. */
export const follow = (
  what: "confirm" | "allow" | "stop",
  token: string,
): Promise<{ email?: string; from?: string }> =>
  call("POST", `/api/${what}`, undefined, { token });
export const resolve = (me: Me, address: string): Promise<string> =>
  call("GET", `/api/resolve?address=${encodeURIComponent(address)}`, me).then(
    (d) => d.pubkey,
  );

export type NamesView = {
  name?: {
    name: string;
    status: "invalid" | "reserved" | "taken" | "held" | "free";
    top: number;
    granted: boolean;
  };
  board: { name: string; top: number; offers: number }[];
  mine: { name: string; amount: number; top: number; granted: boolean }[];
  email?: string;
  min: number;
};
export const namesView = (name: string, me: Me): Promise<NamesView> =>
  call("GET", `/api/names?name=${encodeURIComponent(name)}`, me);
/** The saved key, or `sent` when it leaves only through a link mailed to its owner. `t` comes from that link. */
export const fetchBackup = (
  name: string,
  t?: string | null,
): Promise<{ backup?: string; sent?: boolean }> =>
  call("GET", `/api/backup?${new URLSearchParams(t ? { name, t } : { name })}`);

export type OwnerDesk = {
  offers: (Event & { email?: string })[];
  people: { name: string; email?: string; confirmed: boolean; news: boolean }[];
};
export const ownerDesk = (me: Me): Promise<OwnerDesk> =>
  call("GET", "/api/owner", me);

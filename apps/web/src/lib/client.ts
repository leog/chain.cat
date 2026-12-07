import {
  type Event,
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

// "restricted: knock first" → "Knock first."
const sentence = (s: string) => {
  const text = s.replace(/^\w+: /, "");
  return `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}.`;
};

export const publish = (e: Event) => call("POST", "/api/events", undefined, e);
export const fetchEvents = (me: Me): Promise<Event[]> =>
  call("GET", "/api/events", me).then((d) => d.events);
export const resolve = (me: Me, address: string): Promise<string> =>
  call("GET", `/api/resolve?address=${encodeURIComponent(address)}`, me).then(
    (d) => d.pubkey,
  );

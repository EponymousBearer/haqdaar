/**
 * Everything goes through the web app's own address:
 *   /api/*          -> the API container
 *   /witness-svc/*  -> the witness container
 * (see next.config.mjs). One origin means one HTTPS link, no CORS, and it works
 * the same on localhost, on a phone over Wi-Fi and on a deployed server.
 */
export const apiBase = () => "/api";
export const witnessBase = () => "/witness-svc";

export async function get<T = any>(path: string, base = apiBase()): Promise<T> {
  const r = await fetch(base + path, { cache: "no-store" });
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return r.json();
}

export async function post<T = any>(path: string, body: any, base = apiBase()): Promise<T> {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? `${r.status} ${path}`);
  return r.json();
}

/**
 * "Acting as" switcher. This is NOT authentication: it only chooses which NGO's
 * view the browser shows, so a judge can play both organisations from one link.
 * Real use needs login, with the NGO taken from the session on the server.
 */
export const NGOS = [
  { id: "saylani", name: "Saylani (demo)" },
  { id: "other-ngo", name: "Second NGO (demo)" },
];
export function ngoId(): string {
  if (typeof window === "undefined") return "saylani";
  return localStorage.getItem("ngo") ?? "saylani";
}
export const ngoName = () => NGOS.find((n) => n.id === ngoId())?.name ?? ngoId();

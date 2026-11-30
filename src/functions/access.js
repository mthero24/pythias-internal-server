// Who may use this server (3.0.28, 2026-11-30). Premier's hub was reachable from the internet through its router's port
// forward, and someone outside used it: an open sign-up gave them the settings page, and the public activity log showed
// the API key on every print call. Now:
//   • the print API answers only this building's network, Tailscale, and the Pythias cloud (plus any address listed in
//     settings.security.apiAllow — "*" there means anyone with the key, the old behaviour);
//   • the activity log needs a login unless you're on this building's network (the screen on this PC still shows it).

// The Pythias cloud server that sends the print jobs.
export const PYTHIAS_CLOUD = ["34.27.154.113"];

const LOCAL = [
  /^127\./,                                   // this PC
  /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./,   // this building's network
  /^169\.254\./,                              // link-local
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // Tailscale (100.64.0.0/10)
];

/** The caller's IPv4 address from the socket (never a header a caller can set). */
export function callerIp(req) {
  let ip = String(req?.socket?.remoteAddress || "");
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (ip === "::1") ip = "127.0.0.1";
  return ip;
}

export const isLocal = (ip) => LOCAL.some((r) => r.test(ip));

/** May this caller use the print API? */
export function apiCallerAllowed(ip, settings) {
  if (isLocal(ip)) return true;
  const extra = settings?.security?.apiAllow;
  const list = [...PYTHIAS_CLOUD, ...(Array.isArray(extra) ? extra : String(extra || "").split(/[\s,]+/))].map((s) => String(s).trim()).filter(Boolean);
  return list.includes("*") || list.includes(ip);
}

// Wrong passwords: 8 tries per caller per 15 minutes, then 15 minutes locked out.
const fails = new Map();
const WINDOW = 15 * 60 * 1000, MAX = 8;
export function loginLocked(ip) {
  const f = fails.get(ip);
  return !!f && f.count >= MAX && Date.now() - f.first < WINDOW;
}
export function noteLogin(ip, ok) {
  if (ok) { fails.delete(ip); return; }
  const f = fails.get(ip);
  if (!f || Date.now() - f.first >= WINDOW) fails.set(ip, { first: Date.now(), count: 1 });
  else f.count++;
}

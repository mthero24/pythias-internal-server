import fs from "fs";
import path from 'node:path';
import os from "os";
import { app } from "electron";

// Every station / scale / printer address this server talks to lives in ONE file. 2026-11-30 (Premier: "the local hub
// server erased all of their ip addresses") — it was written in place with no backup, and every save replaced the whole
// object with whatever the settings page sent, so a crash mid-write or a stale settings tab could wipe everything.
// Now: atomic writes (temp file + rename), a rolling backup before every change, automatic restore from the newest
// good backup when the file is missing / empty / unreadable, section-level saves, and a refusal to save a change
// that would drop most of the addresses at once.
const settingsDir = os.homedir() + "/Documents/pythias/";
const settingsPath = settingsDir + "settings.json";
const backupDir = settingsDir + "backups/";
const MAX_BACKUPS = 30;

const defaultSettings = { shipping: { scales: {}, printers: {} }, emb: {}, dtf: {}, roq: {}, labelPrinters: {}, picklistPrinters: {}, sublimation: {}, dtgPrinters: {}, gtx: { host: "localhost" }, synergy: { host: "localhost", port: "8001" }, tajima: { spoolerPort: 9050, ftpPort: 2121, machines: ["default"], ipMap: {} } };

fs.mkdirSync(settingsDir, { recursive: true });
fs.mkdirSync(backupDir, { recursive: true });

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Parse a settings file; null when it's missing, empty, or not a JSON object. */
function readSettingsFile(p) {
  try {
    const raw = fs.readFileSync(p, "utf8");
    if (!raw || !raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Write via a temp file + rename, so a crash or power cut never leaves a half-written (or empty) settings file. */
function writeAtomic(p, obj) {
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { encoding: "utf8", flag: "w" });
  fs.renameSync(tmp, p);
}

/** How many addresses (non-empty string values) the settings hold — the thing a bad save would lose. */
export function countAddresses(obj) {
  let n = 0;
  const walk = (v) => {
    if (typeof v === "string") { if (v.trim()) n++; return; }
    if (Array.isArray(v)) return v.forEach(walk);
    if (isObj(v)) Object.values(v).forEach(walk);
  };
  // gtx / synergy hosts default to "localhost" — only count the device sections
  for (const k of ["shipping", "emb", "dtf", "roq", "labelPrinters", "picklistPrinters", "sublimation", "dtgPrinters"]) walk(obj?.[k]);
  walk(obj?.tajima?.ipMap);
  return n;
}

/** Backups, newest first. */
export function listBackups() {
  try {
    return fs.readdirSync(backupDir)
      .filter((f) => /^settings-.*\.json$/.test(f))
      .sort()
      .reverse()
      .map((f) => backupDir + f);
  } catch {
    return [];
  }
}

/** Save a copy of the settings (after each change and at each start); keep the newest MAX_BACKUPS. */
function backupSettings(obj, reason) {
  try {
    if (!isObj(obj) || countAddresses(obj) === 0) return;   // nothing worth keeping
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    writeAtomic(`${backupDir}settings-${stamp}-${reason}.json`, obj);
    for (const old of listBackups().slice(MAX_BACKUPS)) fs.rmSync(old, { force: true });
  } catch (e) {
    console.error("[settings] backup failed", e);
  }
}

/** Fill in any section a file is missing (new sections added by later versions), without touching saved values. */
function withDefaults(s) {
  const out = { ...defaultSettings, ...s };
  out.shipping = { ...defaultSettings.shipping, ...(s.shipping || {}) };
  out.tajima = { ...defaultSettings.tajima, ...(s.tajima || {}) };
  return out;
}

function loadSettings() {
  const current = readSettingsFile(settingsPath);
  if (current) return current;

  // Missing, empty or unreadable: restore the newest good backup before anything else.
  for (const b of listBackups()) {
    const saved = readSettingsFile(b);
    if (saved && countAddresses(saved) > 0) {
      try {
        if (fs.existsSync(settingsPath)) fs.copyFileSync(settingsPath, `${settingsPath}.unreadable-${Date.now()}`);
        writeAtomic(settingsPath, saved);
        console.warn(`[settings] settings.json was missing or unreadable — restored from ${path.basename(b)}`);
      } catch (e) {
        console.error("[settings] restore failed", e);
      }
      return saved;
    }
  }

  // First install: migrate from the locations older versions used.
  for (const legacy of [path.join(app.getPath('userData'), 'settings.json'), path.join(path.dirname(app.getPath('exe')), 'settings.json')]) {
    const saved = readSettingsFile(legacy);
    if (saved) {
      try {
        writeAtomic(settingsPath, saved);
        fs.renameSync(legacy, legacy + '.migrated');
      } catch { /* keep going with what we read */ }
      return saved;
    }
  }

  writeAtomic(settingsPath, defaultSettings);
  return { ...defaultSettings };
}

let useSettings = withDefaults(loadSettings());
// One copy at every start, so there's always a recent good version to go back to.
backupSettings(useSettings, "startup");

/**
 * Replace the settings. Refused (nothing written) when it would remove more than half of the saved addresses at once
 * — that is what a stale settings page or a broken request looks like, never a normal edit (which changes one entry).
 * `force` skips that check for a deliberate bulk change.
 */
export const updateSettings = async (set, { force = false, reason = "save" } = {}) => {
  try {
    if (!isObj(set)) return { error: true, msg: "settings must be an object" };
    const before = countAddresses(useSettings);
    const after = countAddresses(set);
    if (!force && before >= 3 && after < before / 2) {
      return {
        error: true,
        code: "would_erase",
        msg: `Not saved: this would remove ${before - after} of ${before} saved addresses. Reload the settings page and try again.`,
      };
    }
    const next = withDefaults(set);
    writeAtomic(settingsPath, next);
    useSettings = next;
    // A copy of what was just saved, so the newest backup is always the last good state (the state before this change
    // is the previous copy, or the one taken at start).
    backupSettings(next, reason);
    return { error: false, msg: "json updated", useSettings };
  } catch (e) {
    return { error: true, msg: e?.message || String(e) };
  }
};

/**
 * Save ONE section (e.g. ["shipping", "printers"]) into the CURRENT settings — other sections are never touched, so a
 * settings page opened before someone else's change can't overwrite it.
 */
export const updateSettingsSection = async (sectionPath, value, opts = {}) => {
  if (!Array.isArray(sectionPath) || sectionPath.length === 0 || sectionPath.some((p) => typeof p !== "string" || !p || p === "__proto__" || p === "constructor" || p === "prototype")) {
    return { error: true, msg: "invalid settings section" };
  }
  const setAt = (obj, [head, ...rest]) => ({ ...(isObj(obj) ? obj : {}), [head]: rest.length ? setAt(obj?.[head], rest) : value });
  return updateSettings(setAt(useSettings, sectionPath), { reason: sectionPath.join("."), ...opts });
};

export function getSettings() {
  return useSettings;
}

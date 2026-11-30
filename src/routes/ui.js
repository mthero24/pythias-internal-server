'use strict'
import express from "express";
const router = express.Router();
import {getOutput} from "../functions/output.js"
import path from "node:path";
import {getSettings, updateSettings, updateSettingsSection, listBackups, countAddresses} from "../functions/settings.js"
import fs from "fs";
import { getKeys, login, newUser, checkIfUsers, generateApiKey, listUsers, removeUser } from "../functions/user.js";
import { callerIp, isLocal, loginLocked, noteLogin } from "../functions/access.js";
import { addOutput } from "../functions/output.js";
import { setMachineIPMap } from "../functions/tajimaSpooler.js";
/* 
    {
        key: encripted string
        lastUsed: Date.now()
    }
*/
let activeKeys = []

setInterval(()=>{
    activeKeys = activeKeys.filter(k=> k.lastUsed > Date.now() - (30 * 60 * 1000))
}, 1000)

// get routes


// 3.0.28: the activity log (this page + /output) needs a login unless the caller is on this building's network — it
// was public and showed the API key on every print call.
const localOrSignedIn = (req) => isLocal(callerIp(req)) || signedIn(req);

router.get("/", async (req,res)=>{
    if (!localOrSignedIn(req)) return res.redirect("/login");
    res.render("index", { output: getOutput(), key: req.query.key });

})
router.get("/settings", async (req,res)=>{ 
    if (!req.query.key || !activeKeys.filter(k=> k.key == req.query.key)[0]) return res.redirect("/login");
    let key = activeKeys.filter((k) => k.key == req.query.key)[0];
    key.lastUsed = Date.now()
    let settings = await getSettings()
    console.log(settings)
    res.render("settings", {settings: settings, key: req.query.key});
      
})
router.get("/setup", async (req, res) => {
    const settings = await getSettings();
    res.render("setup", { key: req.query.key || '', localIP: process.env.localIP || '' });
})
router.get("/account", (req,res)=>{
    if (!req.query.key || !activeKeys.filter((k) => k.key == req.query.key)[0]) return res.redirect("/login");
    let key = activeKeys.filter((k) => k.key == req.query.key)[0];
    key.lastUsed = Date.now();
    res.render("account", {key: req.query.key, apiKey: getKeys()})
})
// auth routes

router.get("/login", async (req,res)=>{
    console.log(!checkIfUsers())
    let register = !checkIfUsers()
    console.log(register)
    res.render("login", { key: req.query.key, register });
})
router.get("/logout", (req,res)=>{
    activeKeys = activeKeys.filter((k) => k.key !== req.query.key);
    res.redirect("/")
})

// post routes

function signedIn(req) {
    const given = req.body?.key ?? req.query?.key;
    if (!given) return false;   // a request with no key never matches (a bad sign-up used to leave a key-less entry)
    const key = activeKeys.filter((k) => k.key && k.key == given)[0];
    if (key) key.lastUsed = Date.now();
    return !!key;
}

// Whole-settings save (older pages). Refused when it would wipe most of the saved addresses (see settings.js).
router.post("/update-settings", async (req,res)=>{
    if (!req.body.key || !signedIn(req)) return res.send({ error: true, msg: "invalid key" });
    const result = await updateSettings(req.body.settings)
    if (result.error) return res.send({ error: true, msg: result.msg, code: result.code });
    // keep Tajima IP map in sync whenever settings are saved
    if (result.useSettings?.tajima?.ipMap) setMachineIPMap(result.useSettings.tajima.ipMap);
    res.send({ error: false, settings: result.useSettings })
})

// Save ONE section ({ section: ["shipping","printers"], value: {...} }) into the current settings — the settings page
// uses this, so a page opened before someone else's change can't overwrite the other sections.
router.post("/update-settings-section", async (req,res)=>{
    if (!req.body.key || !signedIn(req)) return res.send({ error: true, msg: "invalid key" });
    const result = await updateSettingsSection(req.body.section, req.body.value)
    if (result.error) return res.send({ error: true, msg: result.msg, code: result.code });
    if (result.useSettings?.tajima?.ipMap) setMachineIPMap(result.useSettings.tajima.ipMap);
    res.send({ error: false, settings: result.useSettings })
})

// Backups of the settings (one before every change + one at every start, newest 30 kept) — list and restore.
router.get("/settings-backups", (req,res)=>{
    if (!signedIn(req)) return res.send({ error: true, msg: "invalid key" });
    const backups = listBackups().map((p) => {
        let addresses = 0;
        try { addresses = countAddresses(JSON.parse(fs.readFileSync(p, "utf8"))); } catch { /* unreadable */ }
        return { file: path.basename(p), at: fs.statSync(p).mtime, addresses };
    });
    res.send({ error: false, current: countAddresses(getSettings()), backups });
})
router.post("/restore-settings", async (req,res)=>{
    if (!req.body.key || !signedIn(req)) return res.send({ error: true, msg: "invalid key" });
    const file = listBackups().find((p) => path.basename(p) === req.body.file);
    if (!file) return res.send({ error: true, msg: "backup not found" });
    let saved;
    try { saved = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return res.send({ error: true, msg: "that backup can't be read" }); }
    const result = await updateSettings(saved, { force: true, reason: "restored" });
    if (result.error) return res.send({ error: true, msg: result.msg });
    if (result.useSettings?.tajima?.ipMap) setMachineIPMap(result.useSettings.tajima.ipMap);
    res.send({ error: false, settings: result.useSettings })
})
router.post("/login", async (req, res) => {
    const ip = callerIp(req);
    if (loginLocked(ip)) return res.send({ error: true, msg: "Too many wrong passwords — try again in 15 minutes." });
    let resp = await login(req.body.userName, req.body.password)
    noteLogin(ip, !resp.error);
    if (!resp.error) { activeKeys.push({key: resp.key, lastUsed: Date.now()}); addOutput(`Signed in: ${req.body.userName} from ${ip}`); }
    else addOutput(`Wrong password for "${String(req.body.userName || "").slice(0, 40)}" from ${ip}`);
    res.send(resp);
});
// 3.0.28: an account can only be created while there are none (first-time setup). It used to be open to anyone, at
// any time — that's how someone outside got into Premier's settings. Further accounts: Account page → Add an account.
router.post("/register", async (req, res) => {
  if (checkIfUsers()) {
    addOutput(`Refused a new-account request from ${callerIp(req)} (accounts already exist)`);
    return res.send({ error: true, msg: "This server already has an account. Sign in, then add people on the Account page." });
  }
  const resp = await newUser(req.body.userName, req.body.password);
  if (resp.error) return res.send(resp);
  const signin = await login(req.body.userName, req.body.password);
  if (!signin.error) activeKeys.push({ key: signin.key, lastUsed: Date.now() });
  addOutput(`First account created: ${req.body.userName} from ${callerIp(req)}`);
  res.send(signin);
});
// Accounts (3.0.28): see who can sign in, add someone, remove someone (never the last account).
router.get("/accounts", (req, res) => {
  if (!signedIn(req)) return res.send({ error: true, msg: "invalid key" });
  res.send({ error: false, accounts: listUsers() });
});
router.post("/add-account", async (req, res) => {
  if (!signedIn(req)) return res.send({ error: true, msg: "invalid key" });
  const resp = await newUser(req.body.userName, req.body.password);
  if (!resp.error) addOutput(`Account added: ${req.body.userName}`);
  res.send(resp.error ? resp : { error: false, accounts: listUsers() });
});
router.post("/remove-account", (req, res) => {
  if (!signedIn(req)) return res.send({ error: true, msg: "invalid key" });
  const resp = removeUser(req.body.userName);
  if (!resp.error) addOutput(`Account removed: ${req.body.userName}`);
  res.send(resp.error ? resp : { error: false, accounts: listUsers() });
});

router.post("/generate-api-key", async (req,res)=>{
    if (!req.body.key || !activeKeys.filter((k) => k.key == req.body.key)[0]) return res.send({ error: true, msg: "invalid key" });
    let key = activeKeys.filter((k) => k.key == req.body.key)[0];
    key.lastUsed = Date.now();
    let apiKey = await generateApiKey();
    return res.send(apiKey);
})

// auto data pulls
router.get("/output", (req, res) => {
  if (!localOrSignedIn(req)) return res.status(401).send({ error: true, msg: "sign in to see the activity log" });
  res.send(getOutput());
});
export default router
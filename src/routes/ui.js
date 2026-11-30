'use strict'
import express from "express";
const router = express.Router();
import {getOutput} from "../functions/output.js"
import path from "node:path";
import {getSettings, updateSettings, updateSettingsSection, listBackups, countAddresses} from "../functions/settings.js"
import fs from "fs";
import { getKeys, login, newUser, checkIfUsers, generateApiKey } from "../functions/user.js";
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


router.get("/", async (req,res)=>{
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

const signedIn = (req) => {
    const key = activeKeys.filter((k) => k.key == (req.body?.key ?? req.query?.key))[0];
    if (key) key.lastUsed = Date.now();
    return !!key;
};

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
    // verify user
    let resp = await login(req.body.userName, req.body.password)
    if(!resp.error) activeKeys.push({key: resp.key, lastUsed: Date.now()})
    //login
    res.send(resp);
});
router.post("/register", async (req, res) => {
  // verify user
  let resp = newUser(req.body.userName, req.body.password);
  if (!resp.error) activeKeys.push({ key: resp.key, lastUsed: Date.now() });
  //login
  res.send(resp);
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
  res.send(getOutput());
});
export default router
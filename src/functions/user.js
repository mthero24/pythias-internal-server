import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import fs from "fs";
import path from "node:path";
import os from "os";
const desktopPath = os.homedir() + "/Documents/pythias/";
fs.access(desktopPath, fs.constants.F_OK, (err) => {
  if (err) {
    // Directory doesn't exist, create it
    fs.mkdir(desktopPath, { recursive: true }, (err) => {
      if (err) {
        console.error('Error creating directory:', err);
      } else {
        console.log('Directory created successfully');
      }
    });
  } else {
    console.log('Directory already exists');
  }
});
import { fileURLToPath } from "url";
import { dirname } from "path";
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
let users =[]
let apiKeys={}
try{
  users = await fs.readFileSync(os.homedir() + "/Documents/pythias/users.json")
}catch(e){
  console.log(e)
  await fs.writeFileSync(os.homedir() + '/Documents/pythias/users.json', JSON.stringify(users), {encoding:'utf8',flag:'w'})
}
try{
  apiKeys = await fs.readFileSync(os.homedir() + "/Documents/pythias/apiKeys.json")
}catch(e){
  console.log(e)
  await fs.writeFileSync(os.homedir() + '/Documents/pythias/apiKeys.json', JSON.stringify(apiKeys), {encoding:'utf8',flag:'w'})
}
// (a first start has no files yet: users / apiKeys are then still the [] / {} defaults, not JSON text — parsing those
// threw "Unexpected end of JSON input" and took the server down; a damaged file falls back to empty too)
const parseOr = (raw, fallback) => { if (typeof raw !== "string" && !Buffer.isBuffer(raw)) return raw; try { return JSON.parse(String(raw)) ?? fallback; } catch { return fallback; } };
let useUsers = parseOr(users, [])
let useApiKey = parseOr(apiKeys, {})

function generateRandomCharacter() {
   const characters ="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@!#$%^&*";
    return characters.charAt(Math.floor(Math.random() * characters.length));
}
let random = (number)=>{
    let ran = ""
    for(let i = 0; i < number; i++){
        ran += generateRandomCharacter()
    }
    return ran
}
const USERS_PATH = os.homedir() + '/Documents/pythias/users.json';
const saveUsers = () => fs.writeFileSync(USERS_PATH, JSON.stringify(useUsers), { encoding: 'utf8', flag: 'w' });

// 3.0.28: no longer prints the new password to the console; refuses an empty name, a short password or a duplicate.
export const newUser = async (username, password)=>{
    const name = String(username || "").trim();
    if (!name || name.length > 60) return { error: true, msg: "Enter a user name." };
    if (String(password || "").length < 8) return { error: true, msg: "Use a password of at least 8 characters." };
    if (useUsers.some((u) => u.username === name)) return { error: true, msg: "That user name is already taken." };
    var salt = bcrypt.genSaltSync(10);
    useUsers.push({ username: name, password: await bcrypt.hash(String(password), salt), createdAt: new Date().toISOString() })
    saveUsers();
    return {error: false, msg: "user created"}
}
/** Who can sign in (names + when added; never the password hashes). */
export const listUsers = () => useUsers.map((u) => ({ username: u.username, createdAt: u.createdAt || null }));
/** Remove an account — never the last one, so the server can't be left with no way in. */
export const removeUser = (username) => {
    if (!useUsers.some((u) => u.username === username)) return { error: true, msg: "No such account." };
    if (useUsers.length <= 1) return { error: true, msg: "That's the only account — add another before removing it." };
    useUsers = useUsers.filter((u) => u.username !== username);
    saveUsers();
    return { error: false };
}

export const login = async (username, password)=>{
  console.log("+++++ login +++++")
    let user = useUsers.filter(u=> u.username == username)[0]
    if(user){
        if(bcrypt.compareSync(password, user.password)){
            return {error: false, msg: "logged in", key: await genKey()}
        }else return {error: true, msg: "message username or password do not match!"}
    }else{
        return {error: true, msg:"message username or password do not match!"}
    }
}
// Keys come from the system's secure random source (3.0.28; was Math.random).
export const generateApiKey = async ()=>{
    let apiKey = crypto.randomBytes(32).toString("base64url");
    await fs.writeFileSync(os.homedir() + '/Documents/pythias/apiKeys.json',JSON.stringify({key: apiKey}),{ encoding: "utf8", flag: "w" });
    useApiKey = {key: apiKey};
    return {error: false, apiKey: {key: apiKey}}
}
const genKey = async () => crypto.randomBytes(32).toString("base64url");
export const getKeys = ()=>{
    return useApiKey
}
export const checkIfUsers = ()=>{
    console.log(useUsers.length)
    return useUsers.length > 0
} 
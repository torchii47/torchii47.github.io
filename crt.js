"use strict";
// RA-DOS: the boot sequence, a fake DOS with a fake file system, secrets, two small games,
// glitches, degauss, phosphor colour and the clock.
const $ = id => document.getElementById(id);
const screen = $("screen"), content = $("content"), boot = $("boot"), desktop = $("desktop");
const out = $("out"), cmd = $("cmd"), typed = $("typed"), promptEl = $("prompt");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const touch = matchMedia("(pointer: coarse)").matches;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- phosphor colour (remembered) ----------
const COLOURS = ["green", "amber", "white"];
let colour = localStorage.getItem("crt-colour") || "green";
const setColour = c => { document.body.classList.remove(...COLOURS); if (c !== "green") document.body.classList.add(c); colour = c; localStorage.setItem("crt-colour", c); };
setColour(COLOURS.includes(colour) ? colour : "green");
$("colour").addEventListener("click", () => setColour(COLOURS[(COLOURS.indexOf(colour) + 1) % COLOURS.length]));

// =====================================================================================================
// The file system. Names are DOS style. hidden: only shown by DIR /A. lock: needs that user logged in.
// =====================================================================================================
const LINKS = {ainsbury: "https://ainsbury.art", whetnotes: "https://torchii47.github.io/Whetnotes/", github: "https://github.com/torchii47"};
const FS = {dir: {
  "README.TXT": {text:
`Welcome to RA-DOS.

Type HELP for a list of commands.
Type DIR to see what's here, CD to move around and TYPE to read a file.

Not everything is listed. Some things need a password.`},
  "RAINBOW.EXE": {run: "rainbow", size: 4096},
  "PROJECTS": {dir: {
    "AINSBURY.LNK": {url: LINKS.ainsbury},
    "WHETNOTES.LNK": {url: LINKS.whetnotes},
    "GITHUB.LNK": {url: LINKS.github},
  }},
  "DOCS": {dir: {
    "TODO.TXT": {text:
`TO DO
[x] Build a website
[x] Make the website look like a computer from 1998
[ ] Explain to anyone why
[ ] Finish the marking
[ ] Finish the marking (again)`},
    "COFFEE.LOG": {text:
`DAY    CUPS  NOTES
MON      3   fine
TUE      4   fine
WED      6   deadline
THU      9   ??????
FRI      2   it is friday`},
    "IDEAS.TXT": {text:
`IDEAS
- Notes app that looks like paper.       DONE (WHETNOTES)
- Revision site that looks like Win 98.  DONE (AINSBURY.ART)
- Website that looks like an old CRT.    YOU ARE HERE
- Remember the admin password.
  It's the notes app, spelt backwards.
  (Note to self: stop writing passwords in text files.)`},
  }},
  "GAMES": {dir: {
    "SNAKE.EXE": {run: "snake", size: 12288},
    "GUESS.EXE": {run: "guess", size: 2048},
    "ZORK.EXE": {run: "zork1", size: 86838},
    "ZORK2.EXE": {run: "zork2", size: 92524},
    "ZORK3.EXE": {run: "zork3", size: 87984},
    "DOOM.EXE": {run: "doom", size: 10611522},
    "CREDITS.TXT": {text:
`ZORK I, II and III (c) Infocom. Source and story files released
by Microsoft in 2025 under the MIT licence. The Z-machine
interpreter running them here was written for this page.

DOOM.EXE runs doom.wasm by Jacob Enget (GPL-2.0), built from
id Software's DOOM source, with Freedoom 0.13.0 for the
levels and art (BSD-style licence, freedoom.github.io).
No DOOM WAD files from id Software are included.

Licences are in the games folder of this site.`},
  }},
  "SYSTEM": {hidden: true, dir: {
    "MATRIX.EXE": {run: "matrix", size: 8192},
    "FLIP.EXE": {run: "flip", size: 1024},
    "BEEP.COM": {run: "beep", size: 64},
    "SECRETS.TXT": {text:
`Things that aren't in HELP:

  MATRIX.EXE  FLIP.EXE  BEEP.COM   (in this folder)
  COWSAY  FORTUNE  SUDO  COFFEE  XYZZY  TREE

And a code your thumbs might remember:
  UP UP DOWN DOWN LEFT RIGHT LEFT RIGHT B A`},
  }},
  "VAULT": {hidden: true, lock: "admin", dir: {
    "WELLDONE.TXT": {text:
`You read IDEAS.TXT, didn't you.

Well done. There's nothing valuable in here,
but you did break in, and that's the point.`},
    "PLANS.TXT": {text:
`PLANS
1. World domination.   Status: postponed.
   Reason: marking.`},
  }},
}};
const MAIL = {
  guest: [],
  admin: [
    {from: "SYSOP", subject: "Your password", body: "Please stop writing your password in IDEAS.TXT.\nAnyone can read it. Someone just did."},
    {from: "SYSOP", subject: "COFFEE.LOG", body: "Nine cups on Thursday is a lot. Are you all right?"},
  ],
};
const USERS = {guest: "", admin: "setontehw"};

// =====================================================================================================
// Output
// =====================================================================================================
const scrollDown = () => { desktop.scrollTop = desktop.scrollHeight; };
function print(text = "", cls){
  const p = document.createElement("pre");
  if (cls) p.className = cls;
  p.textContent = text;
  out.append(p); scrollDown();
  return p;
}

// =====================================================================================================
// State: where we are, who we are, and what the next line of input is for
// =====================================================================================================
let cwd = [];                     // path from C:\, e.g. ["DOCS"]
let user = "guest";
let mode = null;                  // {label, mask, line(text)} while a program or login wants input
let game = null;                  // SNAKE.EXE or DOOM.EXE while it's running: it has the keys
let statusText = "";              // ZORK's room and score replace the usual status line
const history = []; let hpos = 0;

const pathText = p => "C:\\" + p.join("\\");
const nodeAt = p => p.reduce((n, name) => n && n.dir && n.dir[name], FS);
const canEnter = n => !n.lock || n.lock === user;
function resolve(arg){
  // turns "..\DOCS\TODO.TXT", "docs/todo.txt", "\GAMES" or "rainbow" into [path, node]
  const parts = arg.replace(/\//g, "\\").split("\\");
  const p = arg.startsWith("\\") || arg.startsWith("/") || /^c:/i.test(arg) ? [] : [...cwd];
  if (/^c:$/i.test(parts[0])) parts.shift();
  for (const raw of parts){
    const name = raw.toUpperCase();
    if (!name || name === ".") continue;
    if (name === ".."){ p.pop(); continue; }
    const here = nodeAt(p);
    if (!here || !here.dir) return [null, null];
    const key = here.dir[name] ? name : Object.keys(here.dir).find(k => k.split(".")[0] === name);
    if (!key) return [null, null];
    p.push(key);
  }
  return [p, nodeAt(p)];
}
function setPrompt(){
  promptEl.firstElementChild.textContent = mode ? mode.label : pathText(cwd) + ">\u00a0";
  typed.textContent = mode && mode.mask ? "*".repeat(cmd.value.length) : cmd.value;
  document.querySelector(".status span").textContent = statusText || "RA-DOS 6.22   USER: " + user.toUpperCase();
}

// =====================================================================================================
// Commands
// =====================================================================================================
const HELP =
`RA-DOS commands:

  HELP            this list
  DIR [/A]        list files (LS works too)
  CD NAME         change folder (CD .. goes back)
  TYPE FILE       show a text file (CAT works too)
  OPEN NAME       open AINSBURY, WHETNOTES or GITHUB
  CLS / MENU      clear the screen / show the projects
  LOGIN / LOGOUT  change user
  MAIL            read your mail
  COLOUR [GREEN|AMBER|WHITE]
  DEGAUSS         demagnetise the screen
  DATE  TIME  VER  WHOAMI  ECHO  HISTORY
  REBOOT  SHUTDOWN

To run a program, type its name, e.g. RAINBOW.EXE`;
const PUBLIC = ["help", "dir", "cd", "type", "open", "cls", "menu", "login", "logout", "mail", "colour", "degauss", "date", "time", "ver", "whoami", "echo", "history", "reboot", "shutdown"];

const FORTUNES = [
  "There are 10 kinds of people: those who understand binary and those who don't.",
  "It works on my machine.",
  "Have you tried turning it off and on again? (Type REBOOT.)",
  "A program is never finished, only handed in.",
  "Weeks of coding can save you hours of planning.",
  "The best time to back up was yesterday. The second best is now.",
];

const sizeOf = n => n.size || (n.text ? n.text.length : 1024);
function dirListing(showHidden){
  const here = nodeAt(cwd);
  const rows = Object.entries(here.dir).filter(([, n]) => showHidden || !n.hidden);
  const lines = [` Volume in drive C is RA-DOS`, ` Directory of ${pathText(cwd)}`, ""];
  if (cwd.length) lines.push(`..                <DIR>`);
  let files = 0, bytes = 0;
  for (const [name, n] of rows){
    const [base, ext = ""] = name.split(".");
    const size = n.dir ? "<DIR>" : sizeOf(n).toLocaleString("en-GB");
    if (!n.dir){ files++; bytes += sizeOf(n); }
    lines.push(`${base.padEnd(9)}${ext.padEnd(4)}${size.padStart(10)}${n.lock ? "  [LOCKED]" : ""}`);
  }
  lines.push("", `${String(files).padStart(9)} file(s)  ${bytes.toLocaleString("en-GB")} bytes`);
  return lines.join("\n");
}
function tree(node, indent = ""){
  return Object.entries(node.dir).filter(([, n]) => !n.hidden && n.dir).map(([name, n]) => indent + "+-- " + name + "\n" + tree(n, indent + "    ")).join("");
}
function openUrl(name, url){
  print(`Opening ${name}...`);
  setTimeout(() => { location.href = url; }, 450);
}
function runFile(node, name){
  if (node.url) return openUrl(name, node.url);
  if (node.run) return PROGRAMS[node.run]();
  if (node.text) return print(node.text);
}

const COMMANDS = {
  help: () => print(HELP),
  dir: a => print(dirListing(/^(\/a|-a|-la|-al)$/i.test(a[0] || ""))),
  ls: a => COMMANDS.dir(a),
  cd: a => {
    if (!a.length) return print(pathText(cwd));
    const [p, n] = resolve(a.join(" "));
    if (!n || !n.dir) return print("Invalid directory");
    if (!canEnter(n)) return print("Access denied. You need to be logged in as " + n.lock.toUpperCase() + ". (Try LOGIN.)");
    cwd = p;
  },
  type: a => {
    if (!a.length) return print("Required parameter missing");
    const [p, n] = resolve(a.join(" "));
    if (!n || n.dir) return print("File not found");
    if (!canEnter(nodeAt(p.slice(0, -1)))) return print("Access denied");
    if (n.text) return print(n.text);
    print("This file isn't text. To run it, type its name.");
  },
  cat: a => COMMANDS.type(a),
  more: a => COMMANDS.type(a),
  open: a => {
    const key = (a[0] || "").toLowerCase().replace(/\.(lnk|art)$/, "");
    if (LINKS[key]) return openUrl(key.toUpperCase() + ".LNK", LINKS[key]);
    print("Open what? AINSBURY, WHETNOTES or GITHUB");
  },
  start: a => COMMANDS.open(a),
  cls: () => { out.textContent = ""; desktop.classList.add("cleared"); },
  clear: () => COMMANDS.cls(),
  menu: () => { out.textContent = ""; desktop.classList.remove("cleared"); },
  colour: a => {
    const c = (a[0] || "").toLowerCase();
    setColour(COLOURS.includes(c) ? c : COLOURS[(COLOURS.indexOf(colour) + 1) % COLOURS.length]);
  },
  color: a => COMMANDS.colour(a),
  degauss: () => degauss(),
  date: () => print("Current date is " + new Date().toLocaleDateString("en-GB", {weekday: "short", day: "2-digit", month: "2-digit", year: "numeric"})),
  time: () => print("Current time is " + new Date().toLocaleTimeString("en-GB")),
  ver: () => print("RA-DOS Version 6.22"),
  whoami: () => print(user),
  echo: (a, raw) => print(raw.replace(/^\S+\s?/, "")),
  history: () => print(history.map((h, i) => String(i + 1).padStart(3) + "  " + h).join("\n") || "(empty)"),
  tree: () => print("C:\\\n" + tree(FS)),
  login: () => {
    let name = "";
    mode = {label: "Username: ", line: t => {
      name = t.trim().toLowerCase();
      if (!(name in USERS)){ mode = null; return print("Unknown user."); }
      if (!USERS[name]){ mode = null; user = name; return print("Logged in as " + name + "."); }
      mode = {label: "Password: ", mask: true, line: pw => {
        mode = null;
        if (pw.trim().toLowerCase() !== USERS[name]){ beep(220, .2); return print("Access denied."); }
        user = name;
        print(`Logged in as ${name}.` + (MAIL[name].length ? ` You have ${MAIL[name].length} new messages. Type MAIL to read them.` : ""));
      }};
    }};
  },
  logout: () => {
    user = "guest";
    if (cwd.some((_, i) => !canEnter(nodeAt(cwd.slice(0, i + 1))))) cwd = [];
    print("Logged out.");
  },
  mail: a => {
    const box = MAIL[user] || [];
    if (!box.length) return print("No mail.");
    const n = Number(a[0]);
    if (n >= 1 && n <= box.length){ const m = box[n - 1]; return print(`From: ${m.from}\nSubject: ${m.subject}\n\n${m.body}`); }
    print(box.map((m, i) => `${String(i + 1).padStart(2)}  ${m.from.padEnd(8)} ${m.subject}`).join("\n") + "\n\nType MAIL and a number to read a message.");
  },
  reboot: () => { print("Rebooting..."); setTimeout(() => location.reload(), 500); },
  shutdown: () => shutdown(),
  exit: () => print("There's no escape. (Try SHUTDOWN.)"),
  pwd: () => print(pathText(cwd)),
  // ----- not in HELP -----
  cowsay: (a, raw) => {
    const said = raw.replace(/^\S+\s?/, "") || "Moo.";
    print(` ${"_".repeat(said.length + 2)}\n< ${said} >\n ${"-".repeat(said.length + 2)}\n        \\   ^__^\n         \\  (oo)\\_______\n            (__)\\       )\\/\\\n                ||----w |\n                ||     ||`);
  },
  fortune: () => print(FORTUNES[Math.floor(Math.random() * FORTUNES.length)]),
  sudo: () => print(user + " is not in the sudoers file. This incident will be reported."),
  coffee: () => print("Error 418: I'm a teapot."),
  tea: () => print("Brewing... done. Milk, no sugar."),
  xyzzy: () => print("Nothing happens."),
  hello: () => print("Hello, " + user + "."),
  hi: () => COMMANDS.hello(),
  rm: () => print("Nice try."),
  del: () => print("Nice try."),
  format: () => print("Nice try."),
};

// Programs you run by typing their name
const PROGRAMS = {
  rainbow: () => { const on = document.body.classList.toggle("rainbow"); print(on ? "Rainbow mode on. Run it again to turn it off." : "Rainbow mode off."); },
  flip: () => { const on = content.classList.toggle("flipped"); print(on ? "Screen flipped. Run FLIP.EXE again to fix it." : "The right way up again."); },
  beep: () => { beep(880, .12); setTimeout(() => beep(660, .12), 140); },
  matrix: () => matrix(),
  snake: () => snake(),
  guess: () => guess(),
  zork1: () => zork(1),
  zork2: () => zork(2),
  zork3: () => zork(3),
  doom: () => doom(),
};

function run(line){
  const raw = line.trim();
  if (!raw) return;
  const [word, ...args] = raw.split(/\s+/);
  const w = word.toLowerCase();
  if (/^\d$/.test(w)){                                     // 1, 2, 3 open the projects in menu order
    const k = Object.keys(LINKS)[Number(w) - 1];
    return k ? openUrl(k.toUpperCase() + ".LNK", LINKS[k]) : print("Bad command or file name");
  }
  if (/^[a-z]:$/.test(w)){ if (w === "c:") cwd = []; else print("Not ready reading drive " + w.toUpperCase()); return; }
  if (w === "cd.." || w === "cd\\") return COMMANDS.cd([w.slice(2)]);
  if (COMMANDS[w]) return COMMANDS[w](args, raw);
  let [p, node] = resolve(word.replace(/^\.[\\/]/, ""));  // a file here, or a path to one: run it
  if (!node && !/[\\/]/.test(word)){                      // like DOS's PATH: programs in C:\, GAMES and SYSTEM run from anywhere
    for (const dir of [[], ["GAMES"], ["SYSTEM"]]){
      const [q, n] = resolve("\\" + [...dir, word].join("\\"));
      if (n && n.run){ [p, node] = [q, n]; break; }
    }
  }
  if (node && !node.dir){
    if (!canEnter(nodeAt(p.slice(0, -1)))) return print("Access denied");
    return runFile(node, p[p.length - 1]);
  }
  if (node && node.dir) return COMMANDS.cd([word]);
  print("Bad command or file name");
}

// =====================================================================================================
// Typing
// =====================================================================================================
function submit(){
  const text = cmd.value; cmd.value = "";
  if (mode){
    const m = mode;
    print(m.label + (m.mask ? "*".repeat(text.length) : text), "echo");
    if (m.history && text.trim()){ history.push(text.trim()); hpos = history.length; }
    m.line(text);
  } else {
    print(pathText(cwd) + ">" + text, "echo");
    if (text.trim()){ history.push(text.trim()); hpos = history.length; }
    run(text);
  }
  setPrompt(); scrollDown();
}
function complete(){
  const parts = cmd.value.split(/\s+/), last = parts[parts.length - 1].toUpperCase();
  if (!last) return;
  const here = nodeAt(cwd).dir;
  const names = [...Object.keys(here).filter(n => !here[n].hidden), ...(parts.length === 1 ? PUBLIC.map(c => c.toUpperCase()) : [])];
  const hits = [...new Set(names.filter(n => n.startsWith(last)))];
  if (hits.length === 1){ parts[parts.length - 1] = PUBLIC.includes(hits[0].toLowerCase()) ? hits[0].toLowerCase() : hits[0]; cmd.value = parts.join(" "); }
  else if (hits.length > 1) print(hits.join("  "));
}
cmd.addEventListener("input", setPrompt);
cmd.addEventListener("keydown", e => {
  if (game) return;                                         // the game has the keys
  if (e.key === "Enter"){ e.preventDefault(); submit(); }
  else if (e.key === "Tab" && cmd.value && !mode){ e.preventDefault(); complete(); setPrompt(); }
  else if (e.key === "ArrowUp" && (!mode || mode.history) && history.length){ e.preventDefault(); hpos = Math.max(0, hpos - 1); cmd.value = history[hpos]; setPrompt(); }
  else if (e.key === "ArrowDown" && (!mode || mode.history) && history.length){ e.preventDefault(); hpos = Math.min(history.length, hpos + 1); cmd.value = history[hpos] || ""; setPrompt(); }
  else if (e.key === "Escape"){ cmd.value = ""; if (mode && !mode.keep){ mode = null; print("Cancelled."); } setPrompt(); }
});
// clicking anywhere on the screen (but not on a link) puts you at the prompt
screen.addEventListener("click", e => {
  if (e.target.closest("a") || String(getSelection()) || !document.body.classList.contains("ready")) return;
  cmd.focus({preventScroll: true});
});

// =====================================================================================================
// Effects and secrets
// =====================================================================================================
let audio;
function beep(freq = 880, len = .1){
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = "square"; o.frequency.value = freq; g.gain.value = .05;
    o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + len);
  } catch {}
}

function degauss(){
  content.classList.remove("glitch", "degauss"); void content.offsetWidth;
  content.classList.add("degauss");
  setTimeout(() => content.classList.remove("degauss"), 1350);
}
$("degauss").addEventListener("click", degauss);

let matrixTimer = 0;
function matrix(){
  const c = $("matrix"), ctx = c.getContext("2d");
  const w = c.width = screen.clientWidth, h = c.height = screen.clientHeight;
  const size = 16, drops = Array.from({length: Math.ceil(w / size)}, () => Math.random() * -40);
  const ph = getComputedStyle(document.body).getPropertyValue("--ph").trim() || "#4dff88";
  const chars = "01アイウエオカキクケコサシスセソタチツテトナニヌネノABCDEF0123456789";
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h);
  document.body.classList.add("matrix");
  print("Wake up. (Press any key to stop.)");
  clearInterval(matrixTimer);
  const end = Date.now() + 15000;
  matrixTimer = setInterval(() => {
    ctx.fillStyle = "rgba(0,0,0,.12)"; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = ph; ctx.font = size + "px monospace";
    drops.forEach((y, i) => {
      ctx.fillText(chars[Math.floor(Math.random() * chars.length)], i * size, y * size);
      drops[i] = y * size > h && Math.random() > .97 ? 0 : y + 1;
    });
    if (Date.now() > end) stopMatrix();
  }, 50);
  setTimeout(() => { addEventListener("keydown", stopMatrix, {once: true}); screen.addEventListener("click", stopMatrix, {once: true}); }, 300);
}
function stopMatrix(){ clearInterval(matrixTimer); document.body.classList.remove("matrix"); }

// The Konami code: rainbow, a degauss and a message
const KONAMI = ["arrowup", "arrowup", "arrowdown", "arrowdown", "arrowleft", "arrowright", "arrowleft", "arrowright", "b", "a"];
let kpos = 0;
addEventListener("keydown", e => {
  const k = e.key.toLowerCase();
  kpos = k === KONAMI[kpos] ? kpos + 1 : k === "arrowup" ? (kpos === 2 ? 2 : 1) : 0;
  if (kpos === KONAMI.length){
    kpos = 0; setTimeout(() => { cmd.value = ""; setPrompt(); });
    document.body.classList.add("rainbow"); degauss(); beep(523, .1); setTimeout(() => beep(784, .15), 120);
    print("+30 lives. (Not that you needed them.)");
  }
});

function shutdown(){
  print("It's now safe to turn off your computer.");
  setTimeout(() => {
    screen.classList.add("off"); document.body.classList.add("off"); cmd.blur();
    const on = () => location.reload();
    setTimeout(() => { addEventListener("keydown", on, {once: true}); screen.addEventListener("click", on, {once: true}); }, 600);
  }, 700);
}

// ---------- GUESS.EXE ----------
function guess(){
  const n = 1 + Math.floor(Math.random() * 100); let tries = 0;
  print("GUESS.EXE\nI'm thinking of a number between 1 and 100. (Esc to give up.)");
  mode = {label: "Guess: ", line: t => {
    const g = Number(t); tries++;
    if (!Number.isInteger(g)) return print("That's not a whole number.");
    if (g < n) return print("Higher.");
    if (g > n) return print("Lower.");
    mode = null; print(`Got it in ${tries} ${tries === 1 ? "try. Suspicious." : "tries."}`);
  }};
}

// ---------- SNAKE.EXE ----------
function snake(){
  const W = 40, H = 13;
  let body = [[8, 6], [7, 6], [6, 6]], dir = [1, 0], next = [1, 0], score = 0, over = false;
  const place = () => { let f; do f = [Math.floor(Math.random() * W), Math.floor(Math.random() * H)]; while (body.some(([x, y]) => x === f[0] && y === f[1])); return f; };
  let food = place();
  const board = print("", "game");
  function draw(){
    const rows = ["SNAKE.EXE   SCORE " + String(score).padStart(3, "0") + "   ARROWS/SWIPE TO STEER, ESC QUITS", "+" + "-".repeat(W) + "+"];
    for (let y = 0; y < H; y++){
      let r = "|";
      for (let x = 0; x < W; x++){
        const i = body.findIndex(([bx, by]) => bx === x && by === y);
        r += i === 0 ? "@" : i > 0 ? "o" : food[0] === x && food[1] === y ? "*" : " ";
      }
      rows.push(r + "|");
    }
    rows.push("+" + "-".repeat(W) + "+");
    if (over) rows.push(`GAME OVER. Score ${score}.`);
    board.textContent = rows.join("\n"); scrollDown();
  }
  function step(){
    dir = next;
    const head = [body[0][0] + dir[0], body[0][1] + dir[1]];
    if (head[0] < 0 || head[1] < 0 || head[0] >= W || head[1] >= H || body.some(([x, y]) => x === head[0] && y === head[1])) return end();
    body.unshift(head);
    if (head[0] === food[0] && head[1] === food[1]){ score++; food = place(); beep(1200, .03); } else body.pop();
    draw();
  }
  const steer = (dx, dy) => { if (dx !== -dir[0] || dy !== -dir[1]) next = [dx, dy]; };
  function key(e){
    const k = {arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0]}[e.key.toLowerCase()];
    if (k){ e.preventDefault(); steer(...k); }
    if (e.key === "Escape" || e.key === "q"){ e.preventDefault(); end(); }
  }
  let sx = 0, sy = 0;
  const ts = e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; };
  const te = e => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
    Math.abs(dx) > Math.abs(dy) ? steer(Math.sign(dx), 0) : steer(0, Math.sign(dy));
  };
  function end(){
    if (over) return;
    over = true; clearInterval(timer); draw();
    removeEventListener("keydown", key, true); screen.removeEventListener("touchstart", ts); screen.removeEventListener("touchend", te);
    setTimeout(() => { game = null; }, 50);
    const best = Math.max(score, Number(localStorage.getItem("crt-snake") || 0));
    localStorage.setItem("crt-snake", best); print("Best score: " + best);
  }
  addEventListener("keydown", key, true); screen.addEventListener("touchstart", ts, {passive: true}); screen.addEventListener("touchend", te);
  game = {end}; draw();
  const timer = setInterval(step, 120);
}

// ---------- loading the bigger programs ----------
function loadScript(src){
  return new Promise((ok, fail) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => fail(new Error("Couldn't load " + src));
    document.head.append(s);
  });
}

// Game files are stored as base64 in .js files so they load from a web server and from a file:// copy alike
// (browsers block fetch() on file://). Over http the file is fetched instead, to show progress.
async function loadData(name, progress){
  const src = `games/${name}.js`;
  let b64;
  if (progress && location.protocol !== "file:"){
    const res = await fetch(src);
    if (!res.ok) throw new Error("HTTP " + res.status + " for " + src);
    const reader = res.body.getReader(), parts = [];
    let got = 0;
    for (;;){
      const {done, value} = await reader.read();
      if (done) break;
      parts.push(value); got += value.length; progress(got);
    }
    const text = await new Blob(parts).text();
    b64 = text.slice(text.indexOf('= "') + 3, text.lastIndexOf('"'));
  } else {
    await loadScript(src);
    b64 = window.GAMEDATA[name]; delete window.GAMEDATA[name];
  }
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64);
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ---------- ZORK.EXE, ZORK2.EXE, ZORK3.EXE ----------
async function zork(n){
  const name = n === 1 ? "ZORK" : "ZORK" + n, key = "crt-zork" + n;
  let zm;
  game = {end(){}};                                         // hold the keys while it loads
  try {
    await loadScript("games/zork/zmachine.js");
    const story = await loadData(`zork/zork${n}.z3`);
    let buf = "";
    zm = new ZMachine(story, {
      print: t => { buf += t; },
      status: (room, right) => { statusText = room.toUpperCase() + "   " + right.toUpperCase(); },
      save: state => { localStorage.setItem(key, state); },
      restore: () => localStorage.getItem(key),
    });
    print(`${name}.EXE   Type QUIT to go back to RA-DOS. SAVE and RESTORE keep one saved game in this browser.`);
    const go = () => {
      try { zm.run(); } catch (e){ buf += `\n[${name} stopped: ${e.message}]\n`; zm.done = true; }
      let label = "";
      if (zm.waiting){ const i = buf.lastIndexOf("\n"); label = buf.slice(i + 1); buf = buf.slice(0, i + 1); }
      const text = buf.replace(/^\n+|\n+$/g, ""); buf = "";
      if (text) print(text);
      if (zm.done){ mode = null; statusText = ""; print("Back in RA-DOS."); }
      else mode = {label: label || ">", keep: true, history: true, line: t => { zm.input(t); go(); }};
      setPrompt();
    };
    game = null;
    go();
  } catch (e){
    game = null; print(`${name}.EXE failed to start: ${e.message}`);
  }
}

// ---------- DOOM.EXE ----------
let doomWad = null;                                         // kept after the first load so a second run is quick
async function doom(asked){
  if (touch && !asked){
    mode = {label: "DOOM.EXE needs a keyboard. Run it anyway? (Y/N) ", line: t => { mode = null; if (/^y/i.test(t.trim())) doom(true); }};
    return;
  }
  if (!window.WebAssembly || !window.DecompressionStream) return print("This browser can't run DOOM.EXE.");
  game = {end(){}};
  const status = print("");
  const show = t => { status.textContent = t; scrollDown(); };
  let canvas, timer, keys;
  const dbl = () => quit();                                  // double-click or double-tap leaves, for anyone without an End key
  const errors = [];
  function quit(msg){
    clearInterval(timer);
    if (keys){ removeEventListener("keydown", keys, true); removeEventListener("keyup", keys, true); }
    if (canvas){ canvas.removeEventListener("dblclick", dbl); canvas.remove(); }
    document.body.classList.remove("doom");
    game = null;
    print(msg || "Back in RA-DOS.");
    cmd.focus({preventScroll: true});
  }
  try {
    if (!doomWad){
      const SIZE = 13663549;                               // freedoom1.wad.gz.js
      show("Loading FREEDOOM1.WAD...");
      let bytes = await loadData("doom/freedoom1.wad.gz",
        got => show(`Loading FREEDOOM1.WAD  ${String(Math.min(99, Math.floor(got / SIZE * 100))).padStart(3)}%`));
      if (bytes[0] === 0x1f && bytes[1] === 0x8b){       // still gzipped (most servers): unpack it here
        show("Unpacking FREEDOOM1.WAD...");
        bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
      }
      doomWad = bytes;
    }
    show("Loading FREEDOOM1.WAD  100%");
    const wad = doomWad;
    let mem;
    const dv = () => new DataView(mem.buffer);
    const text = (p, n) => new TextDecoder().decode(new Uint8Array(mem.buffer, p, n));
    const SAVE = id => "crt-doom-save" + id;
    canvas = document.createElement("canvas");
    canvas.className = "doom"; canvas.setAttribute("aria-label", "DOOM");
    const ctx = canvas.getContext("2d");
    let img, px;
    const imports = {
      loading: {
        wadSizes: (nPtr, totalPtr) => { dv().setInt32(nPtr, 1, true); dv().setUint32(totalPtr, wad.length, true); },
        readWads: (dst, lens) => { new Uint8Array(mem.buffer, dst, wad.length).set(wad); dv().setInt32(lens, wad.length, true); },
        onGameInit: (w, h) => { canvas.width = w; canvas.height = h; img = ctx.createImageData(w, h); px = new Uint32Array(img.data.buffer); },
      },
      ui: {
        drawFrame: ptr => {
          const src = new Uint32Array(mem.buffer, ptr, px.length);
          for (let i = 0; i < px.length; i++){ const v = src[i]; px[i] = 0xff000000 | ((v & 0xff) << 16) | (v & 0xff00) | ((v >> 16) & 0xff); }
          ctx.putImageData(img, 0, 0);
        },
      },
      runtimeControl: {timeInMilliseconds: () => BigInt(Math.trunc(performance.now()))},
      console: {onInfoMessage: () => {}, onErrorMessage: (p, n) => errors.push(text(p, n).trim())},
      gameSaving: {
        sizeOfSaveGame: id => { const s = localStorage.getItem(SAVE(id)); return s ? atob(s).length : 0; },
        readSaveGame: (id, dst) => {
          const s = atob(localStorage.getItem(SAVE(id)) || ""), a = new Uint8Array(mem.buffer, dst, s.length);
          for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
          return s.length;
        },
        writeSaveGame: (id, p, n) => {
          const a = new Uint8Array(mem.buffer, p, n); let s = "";
          for (let i = 0; i < n; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192));
          try { localStorage.setItem(SAVE(id), btoa(s)); return n; } catch (e){ return 0; }
        },
      },
    };
    const {instance} = await WebAssembly.instantiate(await loadData("doom/doom.wasm"), imports);
    const x = instance.exports;
    mem = x.memory;
    const K = new Map([
      ["ArrowLeft", x.KEY_LEFTARROW], ["ArrowRight", x.KEY_RIGHTARROW], ["ArrowUp", x.KEY_UPARROW], ["ArrowDown", x.KEY_DOWNARROW],
      [",", x.KEY_STRAFE_L], [".", x.KEY_STRAFE_R], ["Control", x.KEY_FIRE], [" ", x.KEY_USE], ["Shift", x.KEY_SHIFT],
      ["Tab", x.KEY_TAB], ["Escape", x.KEY_ESCAPE], ["Enter", x.KEY_ENTER], ["Backspace", x.KEY_BACKSPACE], ["Alt", x.KEY_ALT],
    ].map(([k, v]) => [k, v && typeof v === "object" ? v.value : v]));
    keys = e => {
      if (e.key === "End"){ e.preventDefault(); return quit(); }
      const k = K.has(e.key) ? K.get(e.key) : e.key.length === 1 ? e.key.toLowerCase().charCodeAt(0) : null;
      if (k == null) return;
      e.preventDefault(); e.stopPropagation();
      try { e.type === "keydown" ? x.reportKeyDown(k) : x.reportKeyUp(k); } catch (err){ quit(); }
    };
    print("ARROWS move   CTRL fire   SPACE open   SHIFT run   , . strafe   1-7 weapons   ESC menu   END or double-click: back to RA-DOS");
    x.initGame();
    canvas.addEventListener("dblclick", dbl);
    content.after(canvas);                                  // under the scan lines, mask and glass
    document.body.classList.add("doom");
    addEventListener("keydown", keys, true); addEventListener("keyup", keys, true);
    game = {end: () => quit()};
    timer = setInterval(() => {
      try { x.tickGame(); }
      catch (err){ quit(errors.length ? "DOOM: " + errors[errors.length - 1] : "Back in RA-DOS."); }
    }, 1000 / 35);
  } catch (e){
    quit("DOOM.EXE failed to start: " + (errors[errors.length - 1] || e.message));
  }
}

// =====================================================================================================
// Boot
// =====================================================================================================
let skip = false;
const say = text => { boot.textContent += text; };
function ready(){
  document.body.classList.remove("booting"); document.body.classList.add("ready");
  setPrompt();
  if (!touch) setTimeout(() => cmd.focus({preventScroll: true}), 1000);
}
async function startUp(){
  // The boot text runs for everyone; the switch-on zoom is left out if the computer asks for less movement.
  if (!calm){ screen.classList.add("on"); await sleep(520); }
  const lines = [
    ["RA-BIOS (C) 1998 R. Ainsbury   Version 2.47", 70],
    ["CPU : 486DX2-66   Cache 256K", 60],
    ["", 0],
  ];
  for (const [t, wait] of lines){ if (skip) break; say(t + "\n"); await sleep(wait); }
  if (!skip){
    say("Memory Test : ");
    const start = boot.textContent;
    for (let k = 0; k <= 16384 && !skip; k += 1024){ boot.textContent = start + String(k).padStart(5, " ") + "K"; await sleep(22); }
    boot.textContent = start + "16384K OK\n\n";
  }
  const more = [
    ["Detecting IDE Primary Master ... C: 540MB", 160],
    ["Detecting IDE Primary Slave  ... None", 110],
    ["", 0],
    ["Starting RA-DOS...", 260],
  ];
  for (const [t, wait] of more){ if (skip) break; say(t + "\n"); await sleep(wait); }
  if (!skip) await sleep(200);
  ready();
}
const skipBoot = () => { if (document.body.classList.contains("booting")) skip = true; };
addEventListener("keydown", skipBoot, {capture: true});
addEventListener("pointerdown", skipBoot, {capture: true});
startUp();

// ---------- glitches: every few seconds, at random ----------
function glitch(){
  if (document.hidden || content.classList.contains("degauss") || screen.classList.contains("off")) return;
  screen.style.setProperty("--tear", Math.round(10 + Math.random() * 75) + "%");
  content.classList.add("glitch"); screen.classList.add("tear");
  setTimeout(() => { content.classList.remove("glitch"); screen.classList.remove("tear"); }, 340);
}
function nextGlitch(){ setTimeout(() => { glitch(); nextGlitch(); }, 5000 + Math.random() * 9000); }
if (!calm) nextGlitch();

// ---------- clock on the status line ----------
const tick = () => $("clock").textContent = new Date().toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit"});
tick(); setInterval(tick, 15000);

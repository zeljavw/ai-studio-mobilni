import { markdown, cleanMath, titleFrom, SYSTEM_PROMPT } from "../lib.js";
import { askSteady, listModels, pickLatestFlash, MAX_INLINE } from "./api.js";

const APP_VERSION = "4";
const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const icon = name => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", "#i-" + name); s.appendChild(u); return s; };
const iconBtn = (name, label, onclick) => { const b = el("button", "icon"); b.type = "button"; b.setAttribute("aria-label", label); b.appendChild(icon(name)); b.onclick = onclick; return b; };
const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { toast("Telefon ne dopušta spremanje postavki."); } },
};
let toastTimer;
function toast(text) { const t = $("#toast"); t.textContent = text; t.style.display = "block"; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.style.display = "none"), 5000); }

/* ---------- razgovori (IndexedDB, jer privici ne stanu u localStorage) ---------- */
const db = new Promise((ok, no) => { const r = indexedDB.open("ai-studio-v2", 1); r.onupgradeneeded = () => r.result.createObjectStore("chats", { keyPath: "id" }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const idb = async (mode, run) => { const d = await db; return new Promise((ok, no) => { const tx = d.transaction("chats", mode), req = run(tx.objectStore("chats")); tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => no(tx.error); }); };
let chats = [];
const newChat = () => ({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), title: "", time: Date.now(), messages: [] });
let chat = newChat();
async function saveChat(c) {
  c.time = Date.now();
  if (!chats.includes(c)) chats.push(c);
  chats.sort((a, b) => b.time - a.time);
  try { await idb("readwrite", s => s.put(c)); } catch { toast("Razgovor nije spremljen (nema prostora)."); }
}

/* ---------- usluge i modeli ---------- */
let cfg = store.get("v2", null);
if (!cfg) {
  // prvi put: preuzmi ključeve iz prve verzije (ista adresa stranice, pa su dostupni)
  const old = store.get("onlines", null)?.list || {}, other = old.custom || old.groq || old.openrouter;
  cfg = { active: "gemini", gemini: { key: old.gemini?.key || "", model: "auto" }, other: { name: "", base: "", key: "", model: "" }, theme: "auto", extra: "", search: false };
  if (other?.key) cfg.other = { name: old.custom ? "Druga usluga" : old.groq ? "Groq" : "OpenRouter", base: other.base, key: other.key, model: other.model === "auto" ? "" : other.model };
  if (!cfg.gemini.key && cfg.other.key) cfg.active = "other";
  store.set("v2", cfg);
}
const save = () => store.set("v2", cfg);
const ready = id => id === "gemini" ? !!cfg.gemini.key : !!(cfg.other.key && cfg.other.base);
const service = () => cfg.active === "gemini" ? { type: "gemini", name: "Gemini", ...cfg.gemini } : { type: "openai", ...cfg.other, name: cfg.other.name || "Druga usluga" };
const cache = {};   // popisi modela u ovoj sesiji
async function models(id) {
  const s = id === "gemini" ? { type: "gemini", key: cfg.gemini.key } : { type: "openai", base: cfg.other.base, key: cfg.other.key };
  const k = id + s.base + s.key;
  return cache[k] || (cache[k] = await listModels(s));
}
async function resolveModel(s) {
  if (s.type !== "gemini") { if (!s.model) throw new Error("Odaberite model (dodirnite naziv na vrhu)."); return s.model; }
  if (s.model !== "auto") return s.model;
  try { return pickLatestFlash(await models("gemini")) || "gemini-flash-latest"; }
  catch (e) { if ([400, 401, 403].includes(e.status)) throw e; return "gemini-flash-latest"; }
}

// samo kod automatskog odabira: najviše dva druga Flash modela
async function otherFlash(current) {
  return (await models("gemini")).filter(i => i !== current && /^gemini-[\d.]+-flash(-lite)?$/i.test(i)).sort((a, b) => b.localeCompare(a, "en", { numeric: true })).slice(0, 2);
}

function refreshUi() {
  if (!ready(cfg.active)) { const o = cfg.active === "gemini" ? "other" : "gemini"; if (ready(o)) { cfg.active = o; save(); } }
  const s = service();
  $("#modelName").textContent = !ready(cfg.active) ? "Postavite ključ" : s.type === "gemini" ? (s.model === "auto" ? "Gemini" : s.model) : s.model || "Odaberite model";
  const canSearch = s.type === "gemini";
  $("#searchBtn").setAttribute("aria-pressed", String(canSearch && cfg.search));
  $("#searchBtn").style.opacity = canSearch ? "" : ".4";
  const any = ready("gemini") || ready("other");
  $("#setup").hidden = any; $("#chips").hidden = !any;
  const dark = cfg.theme === "dark" || (cfg.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $('meta[name="theme-color"]').content = dark ? "#111214" : "#ffffff";
  for (const b of $("#themeSeg").children) b.classList.toggle("on", b.dataset.theme === cfg.theme);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refreshUi);

/* ---------- ploče (ladica, listovi, postavke); gumb "natrag" na Androidu ih zatvara ---------- */
let openPanel = null;
function show(id) {
  const was = openPanel; hidePanel();
  openPanel = $(id); openPanel.classList.add("open"); $("#shade").hidden = false;
  if (!was) history.pushState({ panel: 1 }, "");
}
function hidePanel() { openPanel?.classList.remove("open"); openPanel = null; $("#shade").hidden = true; }
function close() { if (openPanel) { hidePanel(); history.back(); } }
addEventListener("popstate", hidePanel);
$("#shade").onclick = close;
document.querySelectorAll("[data-close]").forEach(b => (b.onclick = close));

/* ---------- prikaz ---------- */
const scroller = $("#scroll");
const atEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
const toEnd = () => { scroller.scrollTop = scroller.scrollHeight; };
function fileChip(f) {
  const c = el("div", "file");
  if (f.data && f.mime.startsWith("image/")) { const i = el("img"); i.src = `data:${f.mime};base64,${f.data}`; i.alt = f.name; c.appendChild(i); }
  else c.append(icon("file"), el("span", null, f.name));
  return c;
}
function messageNode(m, index) {
  const box = el("div", "msg " + (m.role === "user" ? "user" : "bot"));
  if (m.role === "user") {
    if (m.files?.length) { const f = el("div", "files"); m.files.forEach(x => f.appendChild(fileChip(x))); box.appendChild(f); }
    if (m.text) box.appendChild(el("div", "text", m.text));
    return box;
  }
  const body = el("div", "body"); body.innerHTML = markdown(cleanMath(m.text)); box.appendChild(body);
  for (const [n, image] of (m.images || []).entries()) {
    const figure = el("figure", "made"), img = el("img"), link = el("a", null, "Spremi sliku");
    img.src = link.href = `data:${image.mime};base64,${image.data}`; img.alt = "Napravljena slika";
    img.onload = () => { if (index === chat.messages.length - 1) toEnd(); };
    link.download = `ai-studio-${Date.now()}-${n + 1}.${image.mime.split("/")[1].replace("jpeg", "jpg")}`;
    figure.append(img, link); box.appendChild(figure);
  }
  if (m.note) box.appendChild(el("p", "note", m.note));
  if (m.error) box.appendChild(el("div", "err", m.error));
  if (m.sources?.length) {
    const s = el("div", "sources");
    for (const src of m.sources) { const a = el("a", null, src.title); a.href = src.url; a.target = "_blank"; a.rel = "noopener noreferrer"; s.appendChild(a); }
    box.appendChild(s);
  }
  if (m.suggestions) {   // Googleovi prijedlozi pretrage (uvjet korištenja pretrage), izolirani bez skripti
    const f = el("iframe", "suggest"); f.setAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox"); f.title = "Prijedlozi Google pretrage"; f.srcdoc = '<base target="_blank">' + m.suggestions; box.appendChild(f);
  }
  const tools = el("div", "tools");
  if (m.text) tools.append(
    iconBtn("copy", "Kopiraj", () => navigator.clipboard.writeText(m.text).then(() => toast("Kopirano."), () => toast("Kopiranje nije uspjelo."))),
    iconBtn("speak", "Pročitaj naglas", () => speak(body.innerText)));
  if (index === chat.messages.length - 1) tools.appendChild(iconBtn("redo", "Ponovi odgovor", regenerate));
  if (m.model) tools.appendChild(el("small", null, m.model));
  box.appendChild(tools);
  return box;
}
function render() {
  $("#messages").replaceChildren(...chat.messages.map(messageNode));
  $("#empty").hidden = chat.messages.length > 0;
  toEnd();
}

/* ---------- slanje ---------- */
let running = null;   // { abort }
function setBusy(on) {
  $("#sendBtn").setAttribute("aria-label", on ? "Zaustavi" : "Pošalji");
  $("#sendBtn use").setAttribute("href", on ? "#i-stop" : "#i-send");
}
async function answer() {
  const target = chat, s = service(), abort = new AbortController();
  running = { abort }; setBusy(true); stopSpeaking();
  const box = el("div", "msg bot"), body = el("div", "body"); body.appendChild(el("span", "dots")); box.appendChild(body); $("#messages").appendChild(box); toEnd();
  const reply = { role: "assistant", text: "" };
  try {
    reply.model = await resolveModel(s);
    const system = SYSTEM_PROMPT + " Današnji datum: " + new Date().toLocaleDateString("hr-HR") + (cfg.extra ? "\n" + cfg.extra : "");
    const first = reply.model;
    const out = await askSteady({ service: s, model: first, messages: target.messages.filter(m => m.text || m.files?.length || m.images?.length), system, search: s.type === "gemini" && cfg.search, signal: abort.signal,
      onText: t => { reply.text = t; const follow = atEnd(); body.innerHTML = markdown(cleanMath(t)); if (follow) toEnd(); } },
      async () => s.type === "gemini" && s.model === "auto" ? otherFlash(first) : [],
      () => { body.replaceChildren(el("span", "dots"), el("span", "note", " Model je zauzet, pokušavam ponovno…")); });
    Object.assign(reply, out);
    if (out.model !== first) reply.note = [`Model ${first} bio je preopterećen, pa je odgovorio ${out.model}.`, out.note].filter(Boolean).join(" ");
  } catch (e) {
    if (e.name === "AbortError") reply.note = "Zaustavljeno.";
    else reply.error = e.message || String(e);
  }
  target.messages.push(reply);
  running = null; setBusy(false);
  await saveChat(target);
  if (chat === target) { const follow = atEnd(), top = scroller.scrollTop; render(); if (!follow) scroller.scrollTop = top; }
}
function regenerate() {
  if (running) return;
  if (chat.messages.at(-1)?.role === "assistant") chat.messages.pop();
  render(); answer();
}
async function send() {
  if (running) { running.abort.abort(); return; }
  const text = $("#input").value.trim();
  if (reading) { toast("Pričekajte da se privitak učita."); return; }
  if (!text && !pending.length) return;
  if (!ready(cfg.active)) { openSettings(); toast("Prvo dodajte API ključ."); return; }
  stopListening();
  if (!chat.messages.length) chat.title = titleFrom(text || pending[0].name);
  chat.messages.push({ role: "user", text, files: pending });
  pending = []; drawPending(); $("#input").value = ""; grow();
  render();
  await saveChat(chat);
  answer();
}
$("#sendBtn").onclick = send;
const grow = () => { const i = $("#input"); i.style.height = "auto"; i.style.height = i.scrollHeight + "px"; };
$("#input").oninput = grow;

/* ---------- privitci ---------- */
let pending = [], reading = 0;
const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function shrink(file) {
  const img = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = el("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return { name: file.name || "slika.jpg", kind: "image", mime: "image/jpeg", data: c.toDataURL("image/jpeg", 0.85).split(",")[1] };
}
async function pdfText(file) {
  const pdfjs = await import("./vendor/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.mjs", import.meta.url).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }), doc = await task.promise;
  let out = "";
  for (let n = 1; n <= doc.numPages && out.length < 150000; n++) out += (await (await doc.getPage(n)).getTextContent()).items.map(i => i.str + (i.hasEOL ? "\n" : "")).join("") + "\n";
  await task.destroy();
  return out.trim();
}
async function readFile(file) {
  if (file.type.startsWith("image/")) return shrink(file);
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    if (file.size > 10 * 1024 * 1024) throw new Error("PDF je veći od 10 MB.");
    const f = { name: file.name, kind: "pdf", mime: "application/pdf", data: await b64(file) };
    try { f.text = (await pdfText(file)).slice(0, 150000); } catch { f.text = ""; }   // tekst treba uslugama koje ne primaju PDF
    if (!f.text && cfg.active !== "gemini") throw new Error("Iz ovog PDF-a ne mogu izvući tekst. Odaberite Gemini.");
    return f;
  }
  if (file.size > 500 * 1024) throw new Error("Dokument je prevelik (najviše 500 KB teksta).");
  const text = await file.text();
  if (text.includes("\u0000")) throw new Error("Ova vrsta datoteke nije podržana.");
  return { name: file.name, kind: "text", text };
}
async function addFiles(list) {
  for (const file of list) {
    reading++;
    try {
      const f = await readFile(file);
      if (pending.reduce((a, x) => a + (x.data?.length || 0), f.data?.length || 0) > MAX_INLINE) throw new Error("Privici su zajedno preveliki.");
      pending.push(f); drawPending();
    } catch (e) { toast(`${file.name}: ${e.message || "ne mogu pročitati datoteku."}`); }
    reading--;
  }
}
function drawPending() {
  $("#pending").replaceChildren(...pending.map((f, i) => {
    const c = fileChip(f), x = el("button"); x.type = "button"; x.setAttribute("aria-label", "Ukloni " + f.name); x.appendChild(icon("x"));
    x.onclick = () => { pending.splice(i, 1); drawPending(); };
    c.appendChild(x); return c;
  }));
}
$("#attachBtn").onclick = () => show("#attachSheet");
document.querySelectorAll("[data-pick]").forEach(b => (b.onclick = () => { $("#" + b.dataset.pick).click(); close(); }));
for (const id of ["#fCamera", "#fImage", "#fDoc"]) $(id).onchange = e => { const files = [...e.target.files]; e.target.value = ""; addFiles(files); };

$("#searchBtn").onclick = () => {
  if (cfg.active !== "gemini") { toast("Pretraživanje interneta radi samo s Google Geminijem."); return; }
  cfg.search = !cfg.search; save(); refreshUi();
  if (cfg.search) toast("Gemini će po potrebi pretražiti internet.");
};

/* ---------- glas ---------- */
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let listening = null;
function stopListening() { if (listening) { listening.onresult = null; listening.abort(); listening = null; $("#micBtn").classList.remove("on"); } }
$("#micBtn").onclick = () => {
  if (listening) { listening.stop(); return; }
  if (!Recognition) { toast("Ovaj preglednik ne podržava govorni unos."); return; }
  const r = new Recognition(), before = $("#input").value.trim();
  r.lang = "hr-HR"; r.interimResults = true; r.continuous = false;
  r.onresult = e => { $("#input").value = [before, [...e.results].map(x => x[0].transcript).join("")].filter(Boolean).join(" "); grow(); };
  r.onerror = e => { if (e.error !== "aborted") toast(e.error === "not-allowed" ? "Dopustite mikrofon za ovu aplikaciju." : e.error === "no-speech" ? "Nisam ništa čuo." : "Govorni unos nije uspio (" + e.error + ")."); };
  r.onend = () => { listening = null; $("#micBtn").classList.remove("on"); };
  listening = r; $("#micBtn").classList.add("on"); r.start();
};
function stopSpeaking() { window.speechSynthesis?.cancel(); }
function speak(text) {
  const tts = window.speechSynthesis;
  if (!tts) { toast("Čitanje naglas nije dostupno."); return; }
  if (tts.speaking) { tts.cancel(); return; }
  const voice = tts.getVoices().find(v => v.lang.toLowerCase().startsWith("hr"));
  // duge tekstove Chrome prekida, pa se čita po rečenicama
  for (const part of text.match(/[^.!?\n]{1,200}(?:[.!?]+|\n|$)|[^.!?\n]{1,200}/g) || []) {
    if (!part.trim()) continue;
    const u = new SpeechSynthesisUtterance(part.trim()); u.lang = "hr-HR"; if (voice) u.voice = voice; tts.speak(u);
  }
}

/* ---------- ladica s razgovorima ---------- */
function drawChats() {
  const q = $("#find").value.trim().toLowerCase();
  const list = chats.filter(c => !q || c.title.toLowerCase().includes(q) || c.messages.some(m => m.text.toLowerCase().includes(q)));
  $("#chats").replaceChildren(...list.map(c => {
    const row = el("div", "chat" + (c === chat ? " current" : "")), open = el("button", "row", c.title || "Razgovor");
    open.onclick = () => { chat = c; close(); render(); };
    row.append(open, iconBtn("trash", "Obriši razgovor", async () => {
      if (!confirm(`Obrisati razgovor „${c.title}“?`)) return;
      chats.splice(chats.indexOf(c), 1); await idb("readwrite", s => s.delete(c.id));
      if (c === chat) { running?.abort.abort(); chat = newChat(); render(); }
      drawChats();
    }));
    return row;
  }));
  if (!list.length) $("#chats").appendChild(el("p", "chats-empty", q ? "Nema rezultata." : "Još nema razgovora."));
}
$("#menuBtn").onclick = () => { $("#find").value = ""; drawChats(); show("#drawer"); };
$("#find").oninput = drawChats;
$("#newBtn").onclick = () => { if (running) { toast("Pričekajte odgovor ili ga zaustavite."); return; } chat = newChat(); render(); $("#input").focus(); };

/* ---------- odabir modela ---------- */
let sheetService = "gemini", sheetIds = [];
function drawModels() {
  const q = $("#modelFind").value.trim(), current = cfg.active === sheetService ? cfg[sheetService].model : null;
  const ids = sheetIds.filter(i => i.toLowerCase().includes(q.toLowerCase()));
  const extra = sheetService === "gemini" && !q ? ["auto"] : q && !sheetIds.includes(q) ? [q] : [];
  $("#modelList").replaceChildren(...[...extra, ...ids.slice(0, 200)].map(id => {
    const b = el("button", "row" + (id === current ? " current" : ""), id === "auto" ? "Automatski (najnoviji Flash)" : id === q && !sheetIds.includes(q) ? `Koristi „${q}“` : id);
    b.dataset.id = id;
    b.onclick = () => { cfg.active = sheetService; cfg[sheetService].model = id; save(); refreshUi(); close(); };
    return b;
  }));
}
async function loadSheet(id) {
  sheetService = id; sheetIds = [];
  for (const b of $("#serviceSeg").children) b.classList.toggle("on", b.dataset.id === id);
  $("#modelFind").value = ""; drawModels();
  const wait = el("p", "chats-empty", "Dohvaćam popis modela…"); $("#modelList").appendChild(wait);
  try { const ids = await models(id); if (sheetService !== id) return; sheetIds = ids; drawModels(); }
  catch (e) { if (sheetService === id) wait.textContent = e.message; }
}
$("#modelBtn").onclick = () => {
  if (!ready("gemini") && !ready("other")) { openSettings(); return; }
  const both = ["gemini", "other"].filter(ready);
  $("#serviceSeg").replaceChildren(...(both.length > 1 ? both : []).map(id => { const b = el("button", null, id === "gemini" ? "Gemini" : cfg.other.name || "Druga usluga"); b.dataset.id = id; b.onclick = () => loadSheet(id); return b; }));
  show("#modelSheet"); loadSheet(cfg.active);
};
$("#modelFind").oninput = drawModels;

/* ---------- postavke ---------- */
function openSettings() {
  $("#gKey").value = ""; $("#oKey").value = "";
  $("#gKey").placeholder = cfg.gemini.key ? "Spremljen (ostavite prazno)" : "Zalijepite ključ";
  $("#oKey").placeholder = cfg.other.key ? "Spremljen (ostavite prazno)" : "Zalijepite ključ";
  $("#oName").value = cfg.other.name; $("#oBase").value = cfg.other.base; $("#extra").value = cfg.extra;
  $("#version").textContent = "AI Studio, verzija " + APP_VERSION;
  show("#settings");
}
$("#settingsBtn").onclick = openSettings; $("#setupBtn").onclick = openSettings;
document.querySelectorAll(".presets button").forEach(b => (b.onclick = () => { $("#oName").value = b.dataset.name; $("#oBase").value = b.dataset.base; }));
$("#saveBtn").onclick = () => {
  const base = $("#oBase").value.trim().replace(/\/+$/, "");
  if (base && !/^https:\/\//.test(base)) { toast("Adresa mora početi s https://"); return; }
  const moved = base !== cfg.other.base;
  // ključ jedne usluge ne smije otići na adresu druge
  if (moved && cfg.other.key && !$("#oKey").value.trim() && base) { toast("Za novu adresu upišite i njezin ključ."); return; }
  cfg.gemini.key = $("#gKey").value.trim() || cfg.gemini.key;
  cfg.other = { name: $("#oName").value.trim(), base, key: base ? $("#oKey").value.trim() || cfg.other.key : "", model: moved ? "" : cfg.other.model };
  cfg.extra = $("#extra").value.trim();
  save(); refreshUi(); close(); toast("Spremljeno.");
};
$("#forgetBtn").onclick = () => {
  if (!confirm("Obrisati oba API ključa iz ove aplikacije?")) return;
  cfg.gemini.key = ""; cfg.other.key = ""; save(); refreshUi(); close(); toast("Ključevi su obrisani.");
};
for (const b of $("#themeSeg").children) b.onclick = () => { cfg.theme = b.dataset.theme; save(); refreshUi(); };

for (const [label, start] of [["Prevedi tekst", "Prevedi na engleski: "], ["Napiši e-mail", "Napiši kratak poslovni e-mail: "], ["Objasni jednostavno", "Objasni jednostavnim riječima: "], ["Sažmi dokument", "Sažmi priloženi dokument."]]) {
  const b = el("button", null, label); b.type = "button";
  b.onclick = () => { $("#input").value = start; grow(); $("#input").focus(); if (label === "Sažmi dokument") $("#fDoc").click(); };
  $("#chips").appendChild(b);
}

/* ---------- pokretanje i osvježavanje ---------- */
refreshUi(); render();
idb("readonly", s => s.getAll()).then(all => { chats = all.sort((a, b) => b.time - a.time).concat(chats.filter(c => !all.some(a => a.id === c.id))); }, () => toast("Spremljeni razgovori nisu dostupni."));
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => { /* radi i bez toga */ });
// Android aplikacija nastavlja već učitanu stranicu, pa pri povratku provjeri postoji li nova verzija.
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || running || pending.length || $("#input").value) return;
  try {
    const html = await (await fetch("index.html?check=" + Date.now(), { cache: "no-store" })).text();
    const v = html.match(/name="app-version" content="([^"]+)"/)?.[1];
    if (v && v !== APP_VERSION && sessionStorage.getItem("updated") !== v) { sessionStorage.setItem("updated", v); location.reload(); }
  } catch { /* bez mreže */ }
});

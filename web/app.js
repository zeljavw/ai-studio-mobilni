import "./gpu-diag.js?v=11";
import { SYSTEM_PROMPT, TOOLS, cleanMath, repeatedTail, withoutThinking, buildMessages, titleFrom, markdown, esc } from "./lib.js?v=11";

const APP_VERSION = "16";
const CHROME = (/Chrome\/([\d.]+)/.exec(navigator.userAgent) || [])[1] || "?", ANDROID = (/Android ([\d.]+)/.exec(navigator.userAgent) || [])[1] || "?";
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  del(key) { try { localStorage.removeItem(key); } catch { /* ništa */ } },
};
let toastTimer;
function toast(text, good) {
  const t = $("#toast"); t.textContent = text; t.classList.toggle("good", !!good); t.style.display = "block";
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.style.display = "none", 6500);
}

/* ---------------- teme i skinovi (isto kao na računalu) ---------------- */
const themes = [
  ["dark", "Tamna", "Zadani izgled."], ["light", "Svijetla", "Zadani izgled na svijetlom."],
  ["neon", "Neon", "Ljubičasta noć, gumbi sa sjajem."], ["forest", "Šuma", "Zelena, zaobljeni gumbi."],
  ["sunset", "Zalazak", "Narančasta i ružičasta."], ["terminal", "Terminal", "Retro zeleni zaslon."],
  ["paper", "Papir", "Krem podloga, tvrda sjena."],
];
const skins = [
  ["ocean", "More", "Plava i tirkizna."], ["lavender", "Lavanda", "Ljubičasta i ružičasta."],
  ["rose", "Ruža", "Ružičastocrvena i narančasta."], ["mint", "Metvica", "Zelena i nebesko plava."],
  ["amber", "Jantar", "Jantarna i crvena."], ["slate", "Škriljevac", "Sivoplava i indigo."],
  ["coral", "Koralj", "Koraljna i tirkizna."], ["graphite", "Grafit", "Siva i limeta."],
  ["aurora", "Aurora", "Zelena i ljubičasta."], ["sand", "Pijesak", "Bakrena i žalfija."],
];
const modeOf = id => id === "light" || id === "paper" || id.endsWith("-light") ? "light" : "dark";
const skinOf = id => { const m = /^([a-z]+)-(?:dark|light)$/.exec(id); return m && skins.some(k => k[0] === m[1]) ? m[1] : ""; };
function applyTheme(id) {
  const skin = skinOf(id), found = skin ? null : (themes.find(t => t[0] === id) || themes[0]);
  const real = skin ? id : found[0], mode = modeOf(real);
  document.documentElement.dataset.theme = real;
  $$("#themeList .theme").forEach(b => b.setAttribute("aria-pressed", b.dataset.theme === real));
  $$("#skinList .theme").forEach(b => {
    b.dataset.theme = b.dataset.skin + "-" + mode;
    b.setAttribute("aria-pressed", b.dataset.skin === skin);
  });
  $$("#modeSwitch .btn").forEach(b => b.setAttribute("aria-pressed", b.dataset.mode === mode));
  $("#themeColor").content = getComputedStyle(document.body).backgroundColor;
  store.set("theme", real);
}
const chooseMode = mode => { const skin = skinOf(document.documentElement.dataset.theme); applyTheme(skin ? skin + "-" + mode : mode); };
function themeCard(list, id, name, about, skin) {
  const b = document.createElement("button"); b.className = "theme"; b.type = "button"; b.dataset.theme = id; if (skin) b.dataset.skin = skin;
  b.innerHTML = '<b><span></span></b><span class="sample"><span class="btn primary">Gumb</span><span class="btn">Gumb</span></span><small></small>';
  b.querySelector("b span").textContent = name; b.querySelector("small").textContent = about;
  b.onclick = () => applyTheme(b.dataset.theme);
  list.appendChild(b);
}
themes.forEach(([id, name, about]) => themeCard($("#themeList"), id, name, about, ""));
skins.forEach(([id, name, about]) => themeCard($("#skinList"), id + "-dark", name, about, id));
$$("#modeSwitch .btn").forEach(b => b.onclick = () => chooseMode(b.dataset.mode));
applyTheme(store.get("theme", "dark"));

/* ---------------- prikazi ---------------- */
const titles = { chat: "Razgovor", saved: "Spremljeno", tools: "Alati za tekst", settings: "Postavke" };
function show(view) {
  $$(".tab").forEach(b => b.classList.toggle("on", b.dataset.view === view));
  $$(".view").forEach(v => v.classList.toggle("on", v.id === "v-" + view));
  $("#title").textContent = view === "chat" && chat.title ? chat.title : titles[view];
  $("#newChat").hidden = view !== "chat";
  hidePop();
  if (view === "saved") loadChats();
  if (view === "settings") refreshSettings();
}
$$(".tab").forEach(b => b.onclick = () => show(b.dataset.view));
$("#modelChip").onclick = () => show("settings");

/* ---------------- model (WebLLM u pregledniku, WebGPU) ---------------- */
let webllm = null, engine = null, loadedId = "", gpu = { ok: false, f16: false, reason: "Provjeravam…" }, busy = false, loading = false;
const FAMILIES = [/^gemma-2-2b-it/, /^Qwen3\.5-(2B|4B)/, /^Qwen3-(1\.7B|4B)/, /^Llama-3\.2-(1B|3B)-Instruct/, /^Phi-4-mini/, /^SmolLM3/, /^Qwen2\.5-(1\.5B|3B)-Instruct/];
const THINKERS = /^(Qwen3|MiniCPM5)/;
const CPU_MODELS = [
  { id: "cpu-gemma3-4b", label: "Gemma 3 4B (procesor)", mb: 2490, url: "https://huggingface.co/ggml-org/gemma-3-4b-it-GGUF/resolve/main/gemma-3-4b-it-Q4_K_M.gguf", note: "Veći i pametniji; najbolji izbor za hrvatski. Sporiji (oko dvostruko od Gemme 2).", noSystem: true },
  { id: "cpu-qwen3-4b", label: "Qwen3 4B (procesor)", mb: 2500, url: "https://huggingface.co/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf", note: "Veći i pametniji; jak u činjenicama i računanju, hrvatski je malo slabiji od Gemme 3." },
  { id: "cpu-llama-1b", label: "Llama 3.2 1B (procesor)", mb: 808, url: "https://huggingface.co/lmstudio-community/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf", note: "Najmanji i najbrži, ali na hrvatskom često piše gluposti." },
  { id: "cpu-qwen-1.5b", label: "Qwen2.5 1.5B (procesor)", mb: 1120, url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf", note: "Srednje brz; hrvatski je slabiji od Gemme." },
  { id: "cpu-gemma-2b", label: "Gemma 2 2B (procesor)", mb: 1710, url: "https://huggingface.co/bartowski/gemma-2-2b-it-GGUF/resolve/main/gemma-2-2b-it-Q4_K_M.gguf", note: "Najbolji hrvatski, ali najsporiji.", noSystem: true },
];
const CPU_BY_ID = Object.fromEntries(CPU_MODELS.map(m => [m.id, m]));
const CPU = () => store.get("backend", "gpu") === "cpu";
const ready = () => CPU() || gpu.ok;                  // može li se model uopće pokrenuti u odabranom načinu
const notReady = () => CPU() ? "" : gpu.reason;
const BUDGET_CHARS = 6500;                       // koliko znakova razgovora šaljemo modelu (kontekst 4096 tokena)

async function checkGpu() {
  if (!navigator.gpu) return gpu = { ok: false, f16: false, reason: "Ovaj preglednik nema WebGPU. Treba Chrome 121 ili noviji na Androidu 12 ili novijem (ažurirajte Chrome)." };
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return gpu = { ok: false, f16: false, reason: "Telefon ne daje pristup grafičkom procesoru (WebGPU). Ažurirajte Chrome i Android." };
    let info = {};
    try { info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : {}) || {}; } catch { /* nije bitno */ }
    const name = [info.vendor, info.architecture, info.device || info.description].filter(Boolean).join(" ");
    const driver = [info.description, info.device].filter(Boolean).join(" / ");
    return gpu = { ok: true, f16: adapter.features.has("shader-f16") && !store.get("compat", false), hasF16: adapter.features.has("shader-f16"), reason: "", limit: adapter.limits?.maxBufferSize || 0, storage: adapter.limits?.maxStorageBufferBindingSize || 0, name, driver, subgroups: adapter.features.has("subgroups") };
  } catch (e) { return gpu = { ok: false, f16: false, reason: "WebGPU nije dostupan: " + (e.message || e) }; }
}
let wllamaLib = null, cpuInfo = "";
async function getWllama() {
  if (!wllamaLib) wllamaLib = await import("./wllama/index.js");
  return wllamaLib;
}
function newWllama(lib) { return new lib.Wllama({ default: "./wllama/wllama.wasm" }); }
async function cpuModelCached(m) {
  try { const lib = await getWllama(); return (await newWllama(lib).modelManager.getModels()).some(x => x.url === m.url); } catch { return false; }
}
/** Omot oko wllame s istim sučeljem kao WebLLM (chat.completions.create, unload, interruptGenerate), da ostatak aplikacije ne mora znati koji je pogon. */
function cpuEngine(wllama, m) {
  let abort = null;
  return {
    async unload() { try { await wllama.exit(); } catch { /* ništa */ } },
    interruptGenerate() { try { abort && abort.abort(); } catch { /* ništa */ } },
    chat: { completions: { async create(body) {
      abort = new AbortController();
      let messages = body.messages;
      if (m.noSystem && messages[0] && messages[0].role === "system") {   // Gemma 2 nema sistemsku ulogu: uputa ide u prvu poruku korisnika
        const [sys, ...rest] = messages;
        const i = rest.findIndex(x => x.role === "user");
        messages = rest.map((x, k) => k === i ? { ...x, content: sys.content + "\n\n" + x.content } : x);
      }
      const it = await wllama.createChatCompletion({ messages, stream: true, temperature: Math.max(body.temperature || 0, 0.4), top_k: 40, top_p: 0.9, penalty_repeat: 1.15, penalty_last_n: 128, max_tokens: body.max_tokens, abortSignal: abort.signal });   // mali modeli bez ovoga upadaju u petlje
      return (async function* () {
        try { for await (const chunk of it) yield chunk; }
        catch (e) { if (!abort.signal.aborted) throw e; }
      })();
    } } },
  };
}
async function createCpuEngine(m, onProgress) {
  const lib = await getWllama();
  const wllama = newWllama(lib);
  const hc = navigator.hardwareConcurrency || 4;
  await wllama.loadModelFromUrl(m.url, {
    n_ctx: 4096, n_gpu_layers: 0, n_threads: Math.max(1, Math.min(6, hc - 2)),
    progressCallback: ({ loaded, total }) => onProgress({ progress: total ? loaded / total : 0, text: "Preuzimam model… " + Math.round(loaded / 1048576) + " od " + Math.round(total / 1048576) + " MB" }),
  });
  cpuInfo = (wllama.isMultithread() ? "više niti (" + wllama.getNumThreads() + ")" : "jedna nit (sporo)") + (self.crossOriginIsolated ? "" : ", stranica nije izolirana");
  return cpuEngine(wllama, m);
}
async function getWebllm() {
  if (!webllm) webllm = await import("./web-llm.js");
  return webllm;
}
const baseId = id => id.replace(/-1k$/, "");
const label = id => CPU_BY_ID[id]?.label || baseId(id).replace(/-q\d+f\d+(_\d)?-MLC$/, "").replace(/-Instruct$/, "").replace(/-it$/, "");
function candidates(lib) {
  const want = gpu.f16 ? /q4f16_1/ : /q4f32_1/;
  const out = new Map();
  for (const m of lib.prebuiltAppConfig.model_list) {
    const id = m.model_id;
    if (!FAMILIES.some(r => r.test(id)) || !want.test(id)) continue;
    if (!gpu.f16 && (m.required_features || []).includes("shader-f16")) continue;
    const key = baseId(id), entry = out.get(key) || {};
    entry[id.endsWith("-1k") ? "short" : "full"] = m;
    out.set(key, entry);
  }
  return [...out.entries()].filter(([, e]) => e.full || e.short).map(([key, e]) => ({ key, ...e })).sort((a, b) => ((a.full || a.short).vram_required_MB || 0) - ((b.full || b.short).vram_required_MB || 0));
}
const gb = mb => (mb / 1024).toFixed(1).replace(".", ",") + " GB";
let list = [];
function chosen() {
  const entry = list.find(e => e.key === $("#modelSel").value) || list[0];
  if (!entry) return null;
  return $("#saveMem").checked && entry.short ? entry.short : (entry.full || entry.short);
}
function applyBackendUI() {
  $("#backend").value = CPU() ? "cpu" : "gpu";
  $$(".gpuOnly").forEach(l => { l.hidden = CPU() || (l.querySelector("#compat") && !gpu.hasF16); });
}
async function fillModels() {
  await checkGpu();
  applyBackendUI();
  if (CPU()) {
    list = CPU_MODELS.map(m => ({ key: m.id, full: { model_id: m.id, vram_required_MB: m.mb * 1.4, cpu: true, url: m.url, note: m.note, noSystem: m.noSystem } }));
    const saved = store.get("cpumodel", {}), sel = $("#modelSel");
    sel.replaceChildren(...list.map(e => { const o = document.createElement("option"); o.value = e.key; o.textContent = label(e.key) + " · " + gb(CPU_BY_ID[e.key].mb); return o; }));
    sel.value = (list.find(e => e.key === saved.key) || list[0]).key;
    showModelInfo(); return;
  }
  if (!gpu.ok) return;
  try { list = candidates(await getWebllm()); } catch (e) { gpu = { ok: false, reason: "Ne mogu učitati biblioteku za model: " + (e.message || e) }; return; }
  const saved = store.get("model", {}), sel = $("#modelSel");
  sel.replaceChildren(...list.map(e => { const o = document.createElement("option"); o.value = e.key; o.textContent = label(e.key) + " · " + gb((e.full || e.short).vram_required_MB); return o; }));
  const preferred = list.find(e => e.key === saved.key) || list.find(e => /^gemma-2-2b-it/.test(e.key)) || list[0];
  if (preferred) sel.value = preferred.key;
  $("#saveMem").checked = !!saved.save;
  $("#compat").checked = !!store.get("compat", false);
  $("#mainThread").checked = !!store.get("mainthread", false);
  $("#compat").hidden = $("#compat").parentElement.hidden = !gpu.hasF16;
  showModelInfo();
}
function showModelInfo() {
  const m = chosen(); if (!m) { $("#modelInfo").textContent = ""; return; }
  if (m.cpu) { $("#modelInfo").textContent = `Preuzimanje od oko ${gb(CPU_BY_ID[m.model_id].mb)} (jednom; preporučuje se Wi-Fi). Računa se na procesoru, pa je odgovor sporiji nego na grafici: nekoliko riječi u sekundi. ${m.note}`; return; }
  const mem = (navigator.deviceMemory || 0) * 1024, need = m.vram_required_MB || 0;
  let text = `Treba oko ${gb(need)} memorije za rad i preuzimanje od oko ${gb(need * 0.85)} (jednom; preporučuje se Wi-Fi).`;
  if (mem && need > mem * 0.55) text += " Ovaj model je vjerojatno pretežak za vaš telefon; probajte manji ili uključite štednju memorije.";
  if (/^Qwen/.test(m.model_id)) text += " Napomena: Qwen je slabiji u hrvatskom od Gemme.";
  $("#modelInfo").textContent = text;
}
$("#mainThread").onchange = async () => {
  if (busy || loading) { $("#mainThread").checked = !$("#mainThread").checked; toast("Pričekajte da završi rad modela."); return; }
  store.set("mainthread", $("#mainThread").checked);
  await unloadModel(); showBanner(); refreshSettings();
  toast("Način rada promijenjen. Učitajte model ponovno.", true);
};
$("#compat").onchange = async () => {
  if (busy || loading) { $("#compat").checked = !$("#compat").checked; toast("Pričekajte da završi rad modela."); return; }
  store.set("compat", $("#compat").checked);
  await unloadModel(); await fillModels(); showModelInfo(); refreshChip(); showBanner(); refreshSettings();
  toast($("#compat").checked ? "Kompatibilni način uključen. Preuzmite model u ovom obliku." : "Kompatibilni način isključen.", true);
};
$("#modelSel").onchange = $("#saveMem").onchange = () => { showModelInfo(); store.set(CPU() ? "cpumodel" : "model", { key: $("#modelSel").value, save: $("#saveMem").checked }); refreshSettings(); };
$("#backend").onchange = async () => {
  if (busy || loading) { $("#backend").value = CPU() ? "cpu" : "gpu"; toast("Pričekajte da završi rad modela."); return; }
  store.set("backend", $("#backend").value);
  await unloadModel(); await fillModels(); refreshChip(); showBanner(); refreshSettings();
  toast(CPU() ? "Model će se računati na procesoru. Preuzmite ga i učitajte." : "Model će se računati na grafičkom procesoru.", true);
};

function setChip(kind, text) {
  const chip = $("#modelChip"); chip.className = "status " + kind; $("#modelChipText").textContent = text;
}
function setProgress(fraction, text) {
  const pct = Math.max(0, Math.min(1, fraction || 0)) * 100;
  for (const bar of ["#modelBar", "#bannerBar"]) { $(bar).hidden = false; $(bar + " i").style.width = pct + "%"; }
  $("#modelProgress").textContent = text || "";
  $("#bannerText").textContent = "Učitavam model… " + Math.round(pct) + " %";
}
function hideProgress() { for (const bar of ["#modelBar", "#bannerBar"]) $(bar).hidden = true; $("#modelProgress").textContent = ""; }

async function cached(m) { if (m && m.cpu) return cpuModelCached(m); try { return !!m && await (await getWebllm()).hasModelInCache(m.model_id); } catch { return false; } }
let worker = null, loadedModel = null;
const gpuLog = [];   // što je grafika javila (prvi zapis je pravi uzrok, ostalo su posljedice)
try { new BroadcastChannel("ai-studio-gpu").onmessage = e => { if (gpuLog.length < 6) gpuLog.push(e.data.kind + ": " + e.data.text); }; } catch { /* nije bitno */ }
const deviceLost = () => gpuLog.some(x => /^lost/.test(x));
/** Stvara novu radnju i učitava model (težine dolaze iz memorije preglednika). Stara radnja se gasi da se oslobodi grafički procesor. */
async function createEngine(m, onProgress) {
  gpuLog.length = 0;
  if (m.cpu) {
    if (engine) { try { await engine.unload(); } catch { /* ništa */ } }
    if (worker) { try { worker.terminate(); } catch { /* ništa */ } }
    engine = null; loadedId = ""; worker = null;
    engine = await createCpuEngine(m, onProgress);
    loadedId = m.model_id; loadedModel = m;
    return;
  }
  const lib = await getWebllm();
  if (engine) { try { await engine.unload(); } catch { /* ništa */ } }
  if (worker) { try { worker.terminate(); } catch { /* ništa */ } }
  engine = null; loadedId = ""; worker = null;
  if (store.get("mainthread", false)) {
    // bez radnika: model radi u glavnoj niti (sučelje je tijekom odgovora malo manje glatko, ali neki telefoni tako ne padaju)
    engine = await lib.CreateMLCEngine(m.model_id, { initProgressCallback: onProgress });
  } else {
    worker = new Worker(new URL("./llm-worker.js?v=11", import.meta.url), { type: "module" });
    engine = await lib.CreateWebWorkerMLCEngine(worker, m.model_id, { initProgressCallback: onProgress });
  }
  loadedId = m.model_id; loadedModel = m;
}
async function loadModel() {
  if (loading || busy) return false;
  if (!ready()) { toast(notReady()); return false; }
  const m = chosen(); if (!m) { toast("Nema modela za ovaj uređaj."); return false; }
  loading = true; lock(); setChip("load", "Učitavam…");
  try {
    try { await navigator.storage?.persist?.(); } catch { /* nije bitno */ }
    setProgress(0, "Pripremam…"); showBanner();
    await createEngine(m, r => { setProgress(r.progress, r.text); if (m.cpu && r.progress >= 1) { $("#modelProgress").textContent = "Učitavam model u memoriju… (može potrajati pola minute)"; } });
    store.set(CPU() ? "cpumodel" : "model", { key: $("#modelSel").value, save: $("#saveMem").checked });
    toast("Model je spreman.", true);
    return true;
  } catch (e) {
    engine = null; loadedId = "";
    const text = String(e && e.message || e);
    toast(m.cpu ? "Model se nije učitao: " + text.slice(0, 220) : /memory|OOM|device|lost|alloc/i.test(text) ? "Telefonu je ponestalo memorije. Odaberite manji model ili uključite štednju memorije." : "Model se nije učitao: " + text.slice(0, 220));
    return false;
  } finally { loading = false; hideProgress(); lock(); refreshChip(); showBanner(); refreshSettings(); }
}
async function unloadModel() {
  if (busy || loading || !engine) return;
  try { await engine.unload(); } catch { /* ništa */ }
  engine = null; loadedId = ""; refreshChip(); showBanner(); refreshSettings();
}
async function deleteModel() {
  const m = chosen(); if (!m || busy) return;
  if (loading) { toast("Pričekajte da završi učitavanje modela."); return; }
  if (!confirm("Obrisati preuzeti model s telefona? Za ponovno korištenje treba ga opet preuzeti.")) return;
  await unloadModel();
  try {
    if (m.cpu) { const models = await newWllama(await getWllama()).modelManager.getModels(); for (const x of models) if (x.url === m.url) await x.remove(); }
    else await (await getWebllm()).deleteModelAllInfoInCache(m.model_id);
    toast("Model je obrisan.", true);
  } catch (e) { toast("Brisanje nije uspjelo: " + (e.message || e)); }
  refreshSettings(); showBanner();
}
function refreshChip() {
  if (loading) return setChip("load", "Učitavam…");
  if (engine) return setChip("on", label(loadedId));
  setChip(ready() ? "" : "bad", ready() ? "Model nije učitan" : "Nema WebGPU");
}
async function refreshSettings() {
  const m = chosen(), isCached = await cached(m);
  $("#loadModel").textContent = engine && m && loadedId === m.model_id ? "Model je učitan" : (isCached ? "Učitaj model" : "Preuzmi i učitaj");
  $("#loadModel").disabled = loading || busy || !ready() || (engine && m && loadedId === m.model_id);
  $("#unloadModel").hidden = !engine; $("#deleteModel").hidden = !isCached;
  $("#unloadModel").disabled = $("#deleteModel").disabled = loading || busy;
  $("#modelStatus").textContent = !ready() ? notReady() : engine ? "Učitan: " + label(loadedId) + ". Sve se računa na telefonu." : isCached ? "Model je već preuzet i radi bez interneta." : "Model još nije preuzet.";
  let info = `WebGPU: ${gpu.ok ? "da" + (gpu.f16 ? " (f16)" : " (bez f16)") : "ne"}\n${gpu.name ? "Grafika: " + gpu.name + "\n" : ""}${gpu.limit ? "Najveći međuspremnik: " + gb(gpu.limit / 1048576) + "\n" : ""}Memorija uređaja: ${navigator.deviceMemory ? "oko " + navigator.deviceMemory + " GB" : "nepoznato"}\n`;
  try { const e = await navigator.storage.estimate(); info += `Prostor preglednika: ${gb(e.usage / 1048576)} od ${gb(e.quota / 1048576)}\n`; } catch { /* ništa */ }
  info += `Chrome ${CHROME}, Android ${ANDROID}\n${gpu.driver ? "Upravljački program: " + gpu.driver + "\n" : ""}`;
  info += `Verzija aplikacije: ${APP_VERSION} (stranica ${new URLSearchParams(location.search).get("v") || "-"})\nNačin rada modela: ${CPU() ? "procesor" + (cpuInfo ? ", " + cpuInfo : "") : store.get("mainthread", false) ? "glavna nit" : "radnik"}\nStranica izolirana (niti): ${self.crossOriginIsolated ? "da" : "ne"}\nInstalirano kao aplikacija: ${matchMedia("(display-mode: standalone)").matches ? "da" : "ne"}\nNa mreži: ${navigator.onLine ? "da" : "ne"}`;
  $("#deviceInfo").textContent = info;
}
/* ---------------- osvježavanje i provjera grafike ---------------- */
async function refreshApp() {
  try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* ništa */ }
  try { for (const k of await caches.keys()) if (k.startsWith("ai-studio-mobilni-")) await caches.delete(k); } catch { /* ništa */ }
  location.replace(location.pathname + "?v=" + Date.now());
}
$("#refreshApp").onclick = () => { toast("Osvježavam aplikaciju…", true); refreshApp(); };
async function checkUpdate() {
  try {
    const r = await fetch("index.html?check=1", { cache: "no-store" });
    const m = /name="app-version" content="([^"]+)"/.exec(await r.text());
    if (!m || m[1] === APP_VERSION) return;
    if (sessionStorage.getItem("updated-" + m[1])) return;   // jedan pokušaj po verziji, da nema petlje
    sessionStorage.setItem("updated-" + m[1], "1");
    if (busy || loading) toast("Dostupna je nova verzija. Postavke → „Osvježi aplikaciju“.");
    else refreshApp();
  } catch { /* bez mreže */ }
}
const WGSL = t => `${t === "f16" ? "enable f16;\n" : ""}
@group(0) @binding(0) var<storage, read_write> out: array<f32>;
var<workgroup> tile: array<${t}, 256>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) g: vec3<u32>, @builtin(local_invocation_id) l: vec3<u32>) {
  var acc: ${t} = ${t}(0.0);
  for (var k = 0u; k < 64u; k++) {
    tile[l.x] = ${t}(f32((g.x + k) % 7u));
    workgroupBarrier();
    acc += tile[(l.x + 1u) % 256u] * ${t}(0.5);
    workgroupBarrier();
  }
  out[g.x] = f32(acc);
}`;
const LONG = `@group(0) @binding(0) var<storage, read_write> out: array<f32>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  var a = f32(g.x % 13u) * 0.01; var b = 1.0001;
  for (var k = 0u; k < 6000u; k++) { a = a * b + 0.0001; b = b * 0.99999 + 0.00001; }
  out[g.x] = a;
}`;
async function gpuSelfTest(write) {
  // svaki pokus traži novi adapter (stari se "potroši" prvim uređajem)
  const run = async (name, features, body) => {
    const t0 = performance.now();
    let device;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error("nema grafičkog adaptera");
      if (features.some(f => !adapter.features.has(f))) { write(name + ": telefon to ne podržava (u redu)"); return; }
      device = await adapter.requestDevice(features.length ? { requiredFeatures: features } : {});
      let lost = "";
      device.lost.then(i => { lost = (i.reason || "") + ": " + (i.message || ""); });
      const res = await body(device);
      await new Promise(r => setTimeout(r, 200));
      write(lost ? name + ": GREŠKA, grafika se ugasila (" + lost.slice(0, 160) + ")" : res ? name + ": GREŠKA, " + res : name + ": u redu (" + Math.round(performance.now() - t0) + " ms)");
    } catch (e) { write(name + ": GREŠKA, " + String(e && e.message || e).slice(0, 200)); }
    try { device && device.destroy(); } catch { /* ništa */ }
  };
  const groups = 1024, n = groups * 256;
  const shared = t => async device => {
    const buf = device.createBuffer({ size: n * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const rd = device.createBuffer({ size: n * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const pipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: WGSL(t) }), entryPoint: "main" } });
    const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: buf } }] });
    const enc = device.createCommandEncoder();
    for (let i = 0; i < 20; i++) { const pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(groups); pass.end(); }
    enc.copyBufferToBuffer(buf, 0, rd, 0, n * 4);
    device.queue.submit([enc.finish()]);
    await rd.mapAsync(GPUMapMode.READ);
    const got = new Float32Array(rd.getMappedRange().slice(0)); rd.unmap();
    let bad = 0;
    for (let i = 0; i < n; i += 97) {
      const nb = Math.floor(i / 256) * 256 + ((i % 256) + 1) % 256;
      let exp = 0; for (let k = 0; k < 64; k++) exp += ((nb + k) % 7) * 0.5;
      if (Math.abs(got[i] - exp) > 0.01) bad++;
    }
    return bad ? "krivi rezultati (" + bad + ")" : "";
  };
  await run("f32", [], shared("f32"));
  await run("f16", ["shader-f16"], shared("f16"));
  await run("memorija 1,5 GB", [], async device => {
    const lim = device.limits.maxBufferSize;
    const parts = []; for (let i = 0; i < 3; i++) parts.push(device.createBuffer({ size: Math.min(512 * 1048576, lim), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }));
    const enc = device.createCommandEncoder(); parts.forEach(b => enc.clearBuffer(b)); device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone(); parts.forEach(b => b.destroy()); return "";
  });
  await run("dugo računanje", [], async device => {
    const m = 4096 * 256;
    const buf = device.createBuffer({ size: m * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const rd = device.createBuffer({ size: 4096, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const pipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: LONG }), entryPoint: "main" } });
    const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: buf } }] });
    const enc = device.createCommandEncoder();
    for (let i = 0; i < 6; i++) { const pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(4096); pass.end(); }
    enc.copyBufferToBuffer(buf, 0, rd, 0, 4096);
    device.queue.submit([enc.finish()]);
    await rd.mapAsync(GPUMapMode.READ); rd.unmap(); return "";
  });
}
$("#gpuTest").onclick = async () => {
  if (busy || loading) { toast("Pričekajte da model završi."); return; }
  const out = $("#gpuTestOut"); out.hidden = false; out.textContent = "Provjeravam grafiku…\n";
  if (engine) { try { await engine.unload(); } catch { /* ništa */ } engine = null; loadedId = ""; refreshChip(); showBanner(); }
  try { await gpuSelfTest(line => { out.textContent += line + "\n"; }); out.textContent += "Gotovo."; }
  catch (e) { out.textContent += "GREŠKA: " + String(e && e.message || e); }
  refreshSettings();
};
$("#loadModel").onclick = loadModel; $("#unloadModel").onclick = unloadModel; $("#deleteModel").onclick = deleteModel;

/* traka u razgovoru: što korisnik treba napraviti da bi model radio */
let bannerMode = "";
async function showBanner() {
  const banner = $("#banner");
  if (engine && !loading) { banner.hidden = true; return; }
  banner.hidden = false;
  if (loading) { $("#bannerBtn").hidden = true; return; }
  $("#bannerBtn").hidden = false;
  if (!ready()) { $("#bannerText").textContent = notReady(); bannerMode = "settings"; $("#bannerBtn").textContent = "Pojedinosti"; return; }
  const m = chosen();
  if (await cached(m)) { $("#bannerText").textContent = "Model je preuzet. Učitajte ga da možete razgovarati."; bannerMode = "load"; $("#bannerBtn").textContent = "Učitaj model"; }
  else { $("#bannerText").textContent = "Prvo treba jednom preuzeti model (oko " + gb((m?.vram_required_MB || 2000) * 0.85) + ", bolje preko Wi-Fi-ja). Poslije radi bez interneta."; bannerMode = "settings"; $("#bannerBtn").textContent = "Odaberi i preuzmi model"; }
}
$("#bannerBtn").onclick = () => bannerMode === "load" ? loadModel() : show("settings");

/* ---------------- razgovor ---------------- */
let chat = newChatObject();
function newChatObject() { return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: "", messages: [], updated: Date.now() }; }
function saveChat() {
  if (!chat.messages.length) return;
  chat.updated = Date.now();
  const ok = store.set("chat:" + chat.id, chat);
  const index = store.get("chats", []).filter(c => c.id !== chat.id);
  index.unshift({ id: chat.id, title: chat.title, updated: chat.updated, count: chat.messages.length });
  if (!ok || !store.set("chats", index)) toast("Razgovor se nije mogao spremiti (nema mjesta u pregledniku).");
}
function userMessage(text) {
  $("#hero").hidden = true;
  const m = document.createElement("div"); m.className = "msg user";
  const b = document.createElement("div"); b.className = "bubble"; b.textContent = text;
  m.appendChild(b); $("#messages").appendChild(m); return m;
}
function botBox() {
  const box = document.createElement("div"); box.className = "msg bot";
  box.innerHTML = '<div class="bubble md"></div><div class="meta"></div>';
  $("#messages").appendChild(box); return box;
}
const atEnd = () => { const s = $("#chatScroll"); return s.scrollHeight - s.scrollTop - s.clientHeight < 90; };
const toEnd = () => { const s = $("#chatScroll"); s.scrollTop = s.scrollHeight; };
function addActions(box, text, onOnline) {
  const meta = box.querySelector(".meta"); meta.replaceChildren();
  const copyBtn = document.createElement("button"); copyBtn.type = "button"; copyBtn.textContent = "Kopiraj";
  copyBtn.onclick = () => copyText(text); meta.appendChild(copyBtn);
  if (onOnline) { const b = document.createElement("button"); b.type = "button"; b.textContent = "Pitaj online AI"; b.onclick = onOnline; meta.appendChild(b); }
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("Kopirano.", true); }
  catch { const a = document.createElement("textarea"); a.value = text; a.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(a); a.select(); try { document.execCommand("copy"); toast("Kopirano.", true); } catch { toast("Kopiranje nije uspjelo."); } a.remove(); }
}

/** Šalje poruke modelu, vraća završni tekst. onText dobiva čist (već očišćen) tekst do sada. */
let genStage = "";
async function generate(messages, onText, modelId) {
  const body = { messages, stream: true, temperature: 0.2, max_tokens: 1024 };
  if (THINKERS.test(modelId)) body.extra_body = { enable_thinking: false };
  const stream = await engine.chat.completions.create(body);
  let raw = "", looped = false;
  genStage = "upit poslan, ništa još nije stiglo";
  for await (const chunk of stream) {
    genStage = "nakon " + raw.length + " znakova odgovora";
    const piece = chunk.choices?.[0]?.delta?.content || "";
    if (!piece) continue;
    raw += piece;
    const cut = repeatedTail(raw);
    if (cut) { raw = raw.slice(0, -cut); looped = true; onText(cleanMath(withoutThinking(raw))); try { engine.interruptGenerate(); } catch { /* ništa */ } break; }
    onText(cleanMath(withoutThinking(raw)));
  }
  return { text: cleanMath(withoutThinking(raw)).trim(), looped };
}

// Greške kad grafički procesor prekine rad usred odgovora (npr. "mapAsync ... unmapped"): model se ponovno pokrene i upit ponovi jednom.
const GPU_ERR = /mapAsync|unmapped|AbortError|GPUDevice|device (?:was )?lost|destroyed|context lost|ModelNotLoaded|DeviceLost/i;
const errText = e => String(e && (e.name ? e.name + ": " : "") + (e && e.message || e));
async function generateSafe(messages, onText, onStatus) {
  try { return await generate(messages, onText, loadedId); }
  catch (e) {
    if (!GPU_ERR.test(errText(e)) || !loadedModel || loadedModel.cpu) throw e;
    await new Promise(r => setTimeout(r, 400));   // da stigne javljanje o gubitku uređaja
    if (deviceLost()) { engine = null; loadedId = ""; refreshChip(); showBanner(); throw e; }   // pad upravljačkog programa: ponavljanje ne pomaže
    // drugi pokušaj: model se ponovno pokrene, ali u drugom načinu (radnik <-> glavna nit); ako ni to ne uspije, vraća se stari način
    const before = store.get("mainthread", false);
    store.set("mainthread", !before); $("#mainThread").checked = !before;
    onStatus("Grafički procesor je prekinuo rad. Ponovno pokrećem model " + (before ? "u radniku" : "u glavnoj niti") + "…");
    try { await createEngine(loadedModel, r => onStatus("Ponovno učitavam model… " + Math.round((r.progress || 0) * 100) + " %")); }
    catch (e2) { store.set("mainthread", before); $("#mainThread").checked = before; engine = null; loadedId = ""; refreshChip(); showBanner(); throw e2; }
    refreshChip(); onStatus("");
    try { return await generate(messages, onText, loadedId); }
    catch (e3) { store.set("mainthread", before); $("#mainThread").checked = before; engine = null; loadedId = ""; refreshChip(); showBanner(); throw e3; }
  }
}
const friendlyError = e => {
  const t = errText(e);
  if (GPU_ERR.test(t)) return "Grafički procesor telefona prekida rad čim model počne odgovarati. Probajte: Postavke → „Provjera grafike“, zatim drugi model ili „Kompatibilni način“. Pošaljite mi ovaj tekst.\n\nTehnički podatak (v" + APP_VERSION + (store.get("mainthread", false) ? ", glavna nit" : ", radnik") + "): " + t.slice(0, 200) + (gpuLog.length ? "\nGrafika javlja: " + gpuLog.join(" | ").slice(0, 420) : "") + (gpu.name ? "\nGrafika: " + gpu.name : "") + "\nChrome " + CHROME + ", Android " + ANDROID + (gpu.driver ? "\nUpravljački program: " + gpu.driver : "") + "\nPad: " + (genStage || "nepoznato");
  if (/memory|OOM|alloc/i.test(t)) return "Telefonu je ponestalo memorije. Učitajte manji model u Postavkama.\n\nTehnički podatak: " + t.slice(0, 200);
  return t;
};

function setBusy(value) {
  busy = value; lock();
  $("#send").classList.toggle("stop", value);
  $("#send").setAttribute("aria-label", value ? "Zaustavi" : "Pošalji");
  $("#send use").setAttribute("href", value ? "#i-stop" : "#i-send");
}
function lock() { $("#loadModel").disabled = loading || busy || !ready(); $("#toolRun").disabled = busy || loading; }


/* ---------------- online AI (po želji; uvijek tek nakon pitanja "Poslati ovo online AI-ju?") ---------------- */
const PROVIDERS = {
  groq: { name: "Groq", base: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  gemini: { name: "Google Gemini", base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "auto" },
  openrouter: { name: "OpenRouter", base: "https://openrouter.ai/api/v1", model: "meta-llama/llama-3.3-70b-instruct" },
  custom: { name: "Druga usluga", base: "", model: "" },
};
const ONLINE_BUDGET = 24000;   // online modeli imaju velik kontekst, pa šaljemo više razgovora nego lokalnom
let onlineAbort = null;
/* više usluga: store "onlines" = { active, list: { groq: {prov, base, model, key, limit?}, gemini: {...}, ... } }; "onusage" = brojači po usluzi/danu/modelu */
const ONL = "onlines";
function onlState() {
  let st = store.get(ONL, null);
  if (!st) { const old = store.get("online", null); if (old && old.prov) { st = { active: old.prov, list: { [old.prov]: old } }; store.set(ONL, st); store.del("online"); } }
  return st && st.list ? st : { active: "", list: {} };
}
function onlSave(st) { if (Object.keys(st.list).length) store.set(ONL, st); else { store.del(ONL); store.del("onmode"); } }
const profOk = c => !!(c && c.key && c.base && c.model);
const onlineCfg = () => { const st = onlState(), c = st.list[st.active]; return profOk(c) ? c : null; };
const onlineList = () => { const st = onlState(); return Object.keys(PROVIDERS).filter(k => profOk(st.list[k])); };
const provName = c => (PROVIDERS[c.prov] || PROVIDERS.custom).name;
const dayKey = (d = new Date()) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const estTok = n => Math.ceil(n / 3.5);
const todayReq = (prov, model) => { const d = (store.get("onusage", {})[prov] || {})[dayKey()] || {}; return model === "auto" ? Object.values(d).reduce((a, m) => a + (m.r || 0), 0) : (d[model] || {}).r || 0; };
/** Bilježi jedan poziv usluzi (samo brojke na ovom telefonu; tekst pitanja se ne sprema). */
function trackUse(cfg, o) {
  const u = store.get("onusage", {}), pv = (u[cfg.prov] = u[cfg.prov] || {}), d = (pv[dayKey()] = pv[dayKey()] || {});
  const m = (d[cfg.model] = d[cfg.model] || { r: 0, i: 0, o: 0, f: 0, e: 0 });
  m.r++; m.i += o.i || 0; m.o += o.o || 0; if (o.fail) m.f++; if (o.status === 429) m.e++;
  const cut = dayKey(new Date(Date.now() - 40 * 864e5));
  for (const sv of Object.values(u)) for (const k of Object.keys(sv)) if (k < cut) delete sv[k];
  store.set("onusage", u);
  try { renderUsage(); applyMode(); } catch { /* ništa */ }
}
const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const fmtN = n => Number(n || 0).toLocaleString("hr-HR");
function renderUsage() {
  const body = $("#usageBody"); if (!body) return;
  const st = onlState(), u = store.get("onusage", {});
  const provs = Object.keys(PROVIDERS).filter(k => st.list[k] || u[k]);
  body.replaceChildren();
  if (!provs.length) { body.appendChild(mk("p", "Još nema podataka. Brojači se pojave nakon prvog online pitanja.", "hint")); return; }
  const today = dayKey(), week = Array.from({ length: 7 }, (_, i) => dayKey(new Date(Date.now() - i * 864e5)));
  for (const k of provs) {
    const box = mk("div", null, "uprov"), c = st.list[k];
    box.appendChild(mk("h3", PROVIDERS[k].name + (st.active === k ? " (aktivna)" : "") + (c ? "" : " (ključ obrisan)")));
    const td = (u[k] || {})[today] || {}, models = Object.keys(td);
    if (!models.length) box.appendChild(mk("div", "Danas: još ništa.", "hint"));
    for (const md of models) {
      const m = td[md];
      box.appendChild(mk("div", md + ": " + fmtN(m.r) + " zahtjeva, oko " + fmtN(m.i) + " ulaznih i " + fmtN(m.o) + " izlaznih tokena" + (m.f ? ", grešaka " + m.f + (m.e ? " (429: " + m.e + ")" : "") : ""), "uline"));
    }
    if (c && c.limit) {
      const n = todayReq(k, c.model), pct = Math.min(100, Math.round(n / c.limit * 100));
      box.appendChild(mk("div", "Danas " + fmtN(n) + " od " + fmtN(c.limit) + " zahtjeva za model " + c.model + " (" + pct + " %)", "uline"));
      const bar = mk("div", null, "ubar" + (pct >= 100 ? " bad" : pct >= 90 ? " warn" : "")); const i = document.createElement("i"); i.style.width = pct + "%"; bar.appendChild(i); box.appendChild(bar);
    }
    let r = 0, ti = 0, to = 0; for (const dk of week) for (const m of Object.values((u[k] || {})[dk] || {})) { r += m.r; ti += m.i; to += m.o; }
    box.appendChild(mk("div", "Zadnjih 7 dana: " + fmtN(r) + " zahtjeva, oko " + fmtN(ti + to) + " tokena.", "hint"));
    body.appendChild(box);
  }
}
$("#usageReset").onclick = () => { if (!confirm("Obrisati sve brojače potrošnje na ovom telefonu?")) return; store.del("onusage"); renderUsage(); applyMode(); toast("Brojači su obrisani.", true); };
function fillProfileFields() {
  const prov = $("#onProv").value, c = onlState().list[prov], preset = PROVIDERS[prov];
  $("#onBase").value = (c && c.base) || preset.base; $("#onModel").value = (c && c.model) || preset.model; $("#onKey").value = "";
  $("#onLimit").value = (c && c.limit) || "";
  $("#onKey").placeholder = c && c.key ? "Ključ je spremljen (ostavite prazno da ga zadržite)" : "Zalijepite ključ ovdje";
  $("#onBase").readOnly = prov !== "custom";
}
function fillOnlineForm(keepProv) {
  const st = onlState();
  if (!keepProv && st.active) $("#onProv").value = st.active;
  for (const o of $("#onProv").options) { o.dataset.label = o.dataset.label || o.textContent; const c = st.list[o.value]; o.textContent = o.dataset.label + (profOk(c) ? (o.value === st.active ? " – aktivna" : " – ključ spremljen") : ""); }
  fillProfileFields();
  const cfg = onlineCfg();
  $("#onStatus").textContent = cfg ? "Online AI je postavljen: " + provName(cfg) + " (aktivna usluga, model " + cfg.model + "). Po zadanom se šalje samo kad vi potvrdite; način i uslugu birate iznad polja za poruku u Razgovoru." : "Online AI nije postavljen.";
}
$("#onProv").onchange = () => { fillProfileFields(); };
$("#onSave").onclick = () => {
  const prov = $("#onProv").value, st = onlState(), old = st.list[prov] || {};
  const base = $("#onBase").value.trim().replace(/\/+$/, ""), model = $("#onModel").value.trim(), key = $("#onKey").value.trim() || old.key || "";
  if (!/^https:\/\//.test(base)) { toast("Adresa usluge mora početi s https://"); return; }
  if (!model) { toast("Upišite naziv modela."); return; }
  if (!key) { toast("Zalijepite ključ koji ste dobili od usluge."); return; }
  const limit = Math.max(0, parseInt($("#onLimit").value, 10) || 0);
  st.list[prov] = { prov, base, model, key, ...(limit ? { limit } : {}) }; st.active = prov; onlSave(st);
  fillOnlineForm(true); applyMode(); renderUsage(); toast("Spremljeno. Aktivna usluga: " + PROVIDERS[prov].name + ".", true);
};
$("#onClear").onclick = () => {
  const prov = $("#onProv").value, st = onlState(); delete st.list[prov];
  if (st.active === prov) st.active = Object.keys(PROVIDERS).find(k => profOk(st.list[k])) || "";
  onlSave(st); fillOnlineForm(true); applyMode(); renderUsage(); toast("Ključ za " + PROVIDERS[prov].name + " je obrisan s ovog telefona.", true);
};
/** Popis modela. Za Google Gemini prvo izvorni Googleov popis (samo modeli koji znaju generirati tekst), pa popis iz OpenAI-kompatibilne adrese. Šalje se samo ključ. */
async function listModels(cfg) {
  const tries = [];
  if (cfg.prov === "gemini") tries.push(async () => {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { headers: { "x-goog-api-key": cfg.key } });
    if (!r.ok) throw Object.assign(new Error("greška " + r.status), { status: r.status });
    return ((await r.json()).models || []).filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent")).map(m => String(m.name || "").replace(/^models\//, ""));
  });
  tries.push(async () => {
    const r = await fetch(cfg.base + "/models", { headers: { Authorization: "Bearer " + cfg.key } });
    if (!r.ok) throw Object.assign(new Error("greška " + r.status), { status: r.status });
    return ((await r.json()).data || []).map(m => String(m.id || "").replace(/^models\//, ""));
  });
  let last = new Error("Usluga nije vratila popis modela.");
  for (const t of tries) { try { const ids = [...new Set((await t()).filter(Boolean))]; if (ids.length) return ids; } catch (e) { last = e; } }
  throw last;
}
$("#onModelsBtn").onclick = async () => {
  const c = onlState().list[$("#onProv").value];
  if (!c || !c.key) { toast("Prvo spremite ključ."); return; }
  $("#onStatus").textContent = "Dohvaćam popis modela (šalje se samo ključ)…";
  try {
    const ids = (await listModels(c)).sort();
    $("#onModels").replaceChildren(...ids.map(id => { const o = document.createElement("option"); o.value = id; return o; }));
    $("#onStatus").textContent = ids.length ? "Popis modela dohvaćen (" + ids.length + "). Dodirnite polje „Model“ da odaberete." : "Usluga nije vratila popis modela.";
  } catch (e) { $("#onStatus").textContent = "Popis modela nije dohvaćen: " + (e.message || e); }
};
async function onlineChat(cfg, messages, onText, signal) {
  let res; const inChars = messages.reduce((a, m) => a + String(m.content || "").length, 0);
  try {
    res = await fetch(cfg.base + "/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.key }, body: JSON.stringify({ model: cfg.model, messages, stream: true, temperature: 0.3, max_tokens: 1500 }), signal });
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
    let host = ""; try { host = new URL(cfg.base).host; } catch { /* ništa */ }
    throw new Error("Nema veze s uslugom " + host + " (ili usluga ne dopušta pozive iz preglednika). Tehnički podatak: " + String(e && e.message || e).slice(0, 80));
  }
  if (!res.ok) {
    let t = ""; try { t = (await res.text()).slice(0, 600); } catch { /* ništa */ }
    let detail = t; try { let j = JSON.parse(t); if (Array.isArray(j)) j = j[0]; detail = (j && j.error && j.error.message) || (j && j.message) || t; } catch { /* nije JSON */ }
    detail = String(detail).replace(/\s+/g, " ").slice(0, 260);
    trackUse(cfg, { fail: true, status: res.status });
    throw Object.assign(new Error(res.status === 401 || res.status === 403 ? "Usluga nije prihvatila ključ (" + res.status + "). Provjerite ključ u Postavkama." :
      res.status === 429 ? "Usluga javlja ograničenje zahtjeva ili potrošnje (429). Pokušajte kasnije" + (onlineList().length > 1 ? " ili prebacite uslugu gumbom iznad polja za poruku." : ".") + (detail ? "\n\nPoruka usluge: " + detail : "") :
      res.status === 404 ? "Usluga ne poznaje model ili adresu (404). Provjerite model u Postavkama (gumb za popis modela)." : "Greška usluge " + res.status + ": " + t), { status: res.status });
  }
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "", text = "", usage = null;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return text;
        try {
          const o = JSON.parse(data), piece = o.choices?.[0]?.delta?.content || "", us = o.usage || o.x_groq?.usage;
          if (us && (us.prompt_tokens || us.completion_tokens)) usage = us;
          if (piece) { text += piece; onText(cleanMath(text)); }
        } catch { /* nepotpun redak */ }
      }
    }
    return text;
  } finally {
    trackUse(cfg, { i: usage ? usage.prompt_tokens || 0 : estTok(inChars), o: usage ? usage.completion_tokens || 0 : estTok(text.length) });
  }
}
/** Kartica "Poslati ovo online AI-ju?": pokazuje što bi se poslalo i ne šalje ništa dok korisnik ne pritisne "Da". */
function offerOnline(box, text, history, reason, fresh) {
  const cfg = onlineCfg(); if (!cfg) return;
  box.querySelectorAll(".askcard").forEach(c => c.remove());
  const kept = buildMessages(history, text, ONLINE_BUDGET).length - 2;
  const card = document.createElement("div"); card.className = "askcard";
  const preview = text.length > 300 ? text.slice(0, 299) + "…" : text;
  card.innerHTML = '<b>Poslati ovo online AI-ju?</b>' + (reason ? '<div class="hint"></div>' : "") +
    '<div class="hint">Usluga: <span class="svc"></span></div><div class="hint">Šalje se vaše pitanje:</div><pre class="q"></pre>' +
    '<div class="hint">' + (kept > 0 ? "uz " + kept + " prethodnih poruka iz ovog razgovora i kratku uputu." : "uz kratku uputu.") + ' Ništa drugo se ne šalje.</div>' +
    '<div class="row"><button class="btn primary" type="button" data-a="yes">Da, pošalji</button><button class="btn" type="button" data-a="no">Ne</button></div>';
  if (reason) card.querySelector(".hint").textContent = reason;
  card.querySelector(".svc").textContent = provName(cfg) + ", model " + cfg.model;
  const used = todayReq(cfg.prov, cfg.model);
  if (cfg.limit && used >= cfg.limit * 0.9) { const w = document.createElement("div"); w.className = "hint warnline"; w.textContent = "Pozor: danas ste već poslali " + used + " od " + cfg.limit + " zahtjeva za ovaj model."; card.querySelector(".q").before(w); }
  card.querySelector(".q").textContent = preview;
  card.querySelector('[data-a="no"]').onclick = () => { card.remove(); if (!$("#input").value) $("#input").value = text; toast("Ništa nije poslano."); grow(); };
  card.querySelector('[data-a="yes"]').onclick = () => { card.remove(); runOnline(text, history, fresh); };
  box.appendChild(card); toEnd();
}
/** Automatski odabir: za Google Gemini model "auto" znači najnoviji "flash" s popisa koji usluga trenutno nudi (popis se sprema 12 sati; šalje se samo ključ). */
const verCmp = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] || 0) - (x[i] || 0); if (d) return d; } return 0; };
function pickLatestFlash(ids) {
  const bad = /image|tts|embed|live|audio|vision|preview|exp|thinking|robot|computer|aqa|imagen|veo|gemma|learnlm|lite|native|dialog|customtools/i;
  const c = ids.filter(i => /^gemini-[\d.]+-flash(-\d+)?$/i.test(i) && !bad.test(i));
  c.sort((a, b) => verCmp(a.match(/^gemini-([\d.]+)/)[1], b.match(/^gemini-([\d.]+)/)[1]) || a.length - b.length);
  return c[0] || null;
}
async function resolveModel(cfg) {
  if (cfg.model !== "auto") return cfg.model;
  if (cfg.prov !== "gemini") throw new Error("Automatski odabir modela radi samo za Google Gemini. Upišite naziv modela u Postavkama.");
  const key = cfg.prov + "|" + cfg.base, cache = store.get("onauto", {});
  if (cache[key] && Date.now() - cache[key].t < 12 * 3600e3) return cache[key].id;
  let ids;
  try { ids = await listModels(cfg); }
  catch (e) {
    if (e && (e.status === 400 || e.status === 401 || e.status === 403)) throw new Error("Usluga nije prihvatila ključ (" + e.status + "). Provjerite ključ u Postavkama.");
    return "gemini-flash-latest";   // popis nije dostupan: probaj Googleov alias za najnoviji flash (ne sprema se)
  }
  const id = pickLatestFlash(ids) || "gemini-flash-latest";
  cache[key] = { id, t: Date.now() }; store.set("onauto", cache); return id;
}
const forgetAuto = cfg => { const c = store.get("onauto", {}); delete c[cfg.prov + "|" + cfg.base]; store.set("onauto", c); };
/** Kod 404 (zastarjeli naziv modela): gumb dohvaća popis modela od usluge i nudi nekoliko naziva za dodir. Šalje se samo ključ, ne pitanje. */
function addModelFix(bubble, cfg, fix429) {
  const row = mk("div", null, "fixrow"), b = mk("button", fix429 ? "Odaberi drugi model" : "Pronađi model koji radi", "btn"); b.type = "button";
  b.onclick = async () => {
    b.disabled = true; b.textContent = "Tražim…";
    try {
      const ids = (await listModels(cfg)).sort().reverse();
      const good = ids.filter(i => /flash|lite|mini|instant|versatile/i.test(i) && !/image|tts|embed|live|audio|vision|preview|exp/i.test(i));
      const pick = (good.length ? good : ids).slice(0, 6);
      row.replaceChildren(mk("div", pick.length ? "Dodirnite model koji želite koristiti:" : "Usluga nije vratila popis modela.", "hint"));
      if (cfg.prov === "gemini") pick.unshift("auto");
      for (const id of pick) {
        const label = id === "auto" ? "Automatski (najnoviji)" : id;
        const c = mk("button", label, "chipbtn"); c.type = "button";
        c.onclick = () => { const st = onlState(); if (st.list[cfg.prov]) { st.list[cfg.prov].model = id; onlSave(st); } fillOnlineForm(true); applyMode(); row.replaceChildren(mk("div", "Model je postavljen: " + label + ". Pošaljite pitanje ponovno.", "hint")); };
        row.appendChild(c);
      }
    } catch (e) { row.replaceChildren(mk("div", "Popis modela nije dohvaćen: " + (e.message || e), "hint")); }
  };
  row.appendChild(b); bubble.appendChild(row);
}
async function runOnline(text, history, fresh) {
  const cfg = onlineCfg(); if (!cfg || busy || loading) return;
  const out = botBox(), bubble = out.querySelector(".bubble");
  bubble.innerHTML = '<div class="typing" aria-label="Čekam odgovor"><span></span><span></span><span></span></div>';
  toEnd(); setBusy(true); onlineAbort = new AbortController();
  let answer = "", eff = cfg;
  try {
    eff = { ...cfg, model: await resolveModel(cfg) };
    answer = (await onlineChat(eff, buildMessages(history, text, ONLINE_BUDGET), t => { answer = t; const follow = atEnd(); bubble.innerHTML = markdown(t); if (follow) toEnd(); }, onlineAbort.signal)).trim();
    if (!answer) throw new Error("Usluga nije dala odgovor.");
  } catch (e) {
    if (!(e && e.name === "AbortError" && answer)) {
      bubble.innerHTML = ""; const err = document.createElement("div"); err.className = "err"; err.textContent = String(e && e.message || e); bubble.appendChild(err);
      if (e && e.status === 404 && cfg.model === "auto") forgetAuto(cfg);
      if (e && (e.status === 404 || e.status === 429)) addModelFix(bubble, cfg, e.status === 429);
      setBusy(false); onlineAbort = null; return;
    }
  }
  onlineAbort = null;
  bubble.innerHTML = markdown(answer);
  addActions(out, answer);
  const tag = document.createElement("span"); tag.textContent = "Odgovorio online AI (" + provName(cfg) + (cfg.model === "auto" ? ", " + eff.model : "") + ")"; out.querySelector(".meta").appendChild(tag);
  const last = chat.messages[chat.messages.length - 2];
  if (!fresh && last && last.role === "user" && last.text === text) chat.messages[chat.messages.length - 1] = { role: "assistant", text: answer, online: true };
  else { if (!chat.messages.length) chat.title = titleFrom(text); chat.messages.push({ role: "user", text }, { role: "assistant", text: answer, online: true }); }
  saveChat(); $("#title").textContent = chat.title;
  setBusy(false);
}
fillOnlineForm();

/** Tko odgovara: "phone" (zadano; online samo na gumb ispod odgovora), "ask" (online uz karticu s pitanjem), "auto" (online odmah, bez pitanja). */
const MODES = ["phone", "ask", "auto"];
const MODE_TEXT = { phone: "Odgovara: telefon", ask: "Odgovara: online (pita me)", auto: "Odgovara: online (odmah)" };
const MODE_HINT = { phone: "", ask: "Prije slanja vidite što ide online.", auto: "Pitanje ide online čim ga pošaljete." };
const getMode = () => { const m = store.get("onmode", "phone"); return onlineCfg() && MODES.includes(m) ? m : "phone"; };
function applyMode() {
  const on = !!onlineCfg(), m = getMode();
  $("#modeBar").hidden = !on;
  $("#modeBtn").textContent = MODE_TEXT[m]; $("#modeBtn").dataset.mode = m; $("#modeHint").textContent = MODE_HINT[m];
  const cfg = onlineCfg();
  if (cfg) {
    const n = todayReq(cfg.prov, cfg.model);
    $("#svcBtn").textContent = provName(cfg) + " · danas " + n + (cfg.limit ? "/" + cfg.limit : "");
    $("#svcBtn").classList.toggle("warn", !!(cfg.limit && n >= cfg.limit * 0.9));
  }
}
$("#svcBtn").onclick = () => {
  const list = onlineList(); if (list.length < 2) { show("settings"); return; }
  const st = onlState(); st.active = list[(list.indexOf(st.active) + 1) % list.length]; onlSave(st);
  fillOnlineForm(true); applyMode(); toast("Aktivna usluga: " + PROVIDERS[st.active].name, true);
};
$("#modeBtn").onclick = () => { const m = getMode(); store.set("onmode", MODES[(MODES.indexOf(m) + 1) % MODES.length]); applyMode(); };
applyMode(); renderUsage();

async function send() {
  const text = $("#input").value.trim();
  if (!text || busy || loading) return;
  const mode = getMode();
  if (mode !== "phone") {
    const history = chat.messages.map(m => ({ role: m.role, content: m.text }));
    userMessage(text); $("#input").value = ""; grow();
    if (mode === "auto") runOnline(text, history, true);
    else offerOnline(botBox(), text, history, "", true);
    return;
  }
  if (!engine) {
    const offerNow = reason => { userMessage(text); $("#input").value = ""; grow(); offerOnline(botBox(), text, chat.messages.map(m => ({ role: m.role, content: m.text })), reason, true); };
    if (!ready()) { if (onlineCfg()) return offerNow("Model na telefonu nije dostupan."); toast(notReady()); show("settings"); return; }
    if (await cached(chosen())) { if (!await loadModel()) return; }
    else { if (onlineCfg()) return offerNow("Model na telefonu još nije preuzet."); toast("Prvo preuzmite model u Postavkama."); show("settings"); return; }
  }
  userMessage(text); $("#input").value = ""; grow();
  const box = botBox(), bubble = box.querySelector(".bubble");
  bubble.innerHTML = '<div class="typing" aria-label="Razmišljam"><span></span><span></span><span></span></div>';
  toEnd(); setBusy(true);
  const history = chat.messages.map(m => ({ role: m.role, content: m.text }));
  let answer = "", note = "";
  try {
    const messages = buildMessages(history, text, BUDGET_CHARS);
    const res = await generateSafe(messages, t => { const follow = atEnd(); bubble.innerHTML = markdown(t); if (follow) toEnd(); }, st => { if (st) { bubble.textContent = st; } });
    answer = res.text;
    if (res.looped) note = "Odgovor je prekinut jer se model počeo ponavljati. Pokušajte pitati drukčije.";
    if (!answer) throw new Error("Model nije dao odgovor. Pokušajte ponovno.");
  } catch (e) {
    const msg = String(e && e.message || e);
    bubble.innerHTML = ""; const err = document.createElement("div"); err.className = "err"; err.textContent = friendlyError(e); err.style.whiteSpace = "pre-wrap";
    bubble.appendChild(err);
    if (GPU_ERR.test(msg)) { engine = null; loadedId = ""; refreshChip(); showBanner(); }
    setBusy(false);
    if (onlineCfg()) offerOnline(box, text, history, "Model na telefonu nije uspio odgovoriti.");
    return;
  }
  bubble.innerHTML = markdown(answer);
  addActions(box, answer, onlineCfg() ? () => offerOnline(box, text, history, "") : null);
  if (note) { const n = document.createElement("span"); n.textContent = note; box.querySelector(".meta").appendChild(n); }
  if (!chat.messages.length) chat.title = titleFrom(text);
  chat.messages.push({ role: "user", text }, { role: "assistant", text: answer });
  saveChat();
  $("#title").textContent = chat.title;
  setBusy(false);
}
function stop() { try { engine && engine.interruptGenerate(); } catch { /* ništa */ } try { onlineAbort && onlineAbort.abort(); } catch { /* ništa */ } }
$("#send").onclick = () => busy ? stop() : send();
$("#input").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(hover:hover)").matches) { e.preventDefault(); send(); } };
const grow = () => { const i = $("#input"); i.style.height = "auto"; i.style.height = Math.min(i.scrollHeight, 140) + "px"; };
$("#input").oninput = grow;
$$("#hero .chip").forEach(c => c.onclick = () => { $("#input").value = c.textContent; send(); });

function clearChat() { $$("#messages .msg").forEach(m => m.remove()); $("#hero").hidden = false; }
function newChat() {
  if (busy) { stop(); }
  chat = newChatObject(); clearChat(); $("#title").textContent = "Razgovor"; $("#input").focus();
}
$("#newChat").onclick = newChat;
function renderChat() {
  clearChat();
  for (const m of chat.messages) {
    if (m.role === "user") userMessage(m.text);
    else { const box = botBox(); box.querySelector(".bubble").innerHTML = markdown(cleanMath(m.text)); addActions(box, m.text); }
  }
  $("#title").textContent = chat.title || "Razgovor";
}

/* ---------------- spremljeni razgovori ---------------- */
function loadChats() {
  const q = $("#search").value.trim().toLowerCase();
  const items = store.get("chats", []).filter(c => !q || c.title.toLowerCase().includes(q) || (store.get("chat:" + c.id, { messages: [] }).messages.some(m => m.text.toLowerCase().includes(q))));
  const list = $("#chatList"); list.replaceChildren();
  $("#chatEmpty").hidden = items.length > 0 || !!q;
  for (const c of items) {
    const row = document.createElement("div"); row.className = "item";
    const open = document.createElement("button"); open.className = "open"; open.type = "button";
    open.innerHTML = "<b></b><small></small>"; open.querySelector("b").textContent = c.title || "Razgovor";
    open.querySelector("small").textContent = new Date(c.updated).toLocaleString("hr-HR", { dateStyle: "medium", timeStyle: "short" }) + " · " + Math.ceil(c.count / 2) + " pitanja";
    open.onclick = () => openChat(c.id);
    const del = document.createElement("button"); del.className = "del"; del.type = "button"; del.textContent = "×"; del.setAttribute("aria-label", "Obriši razgovor");
    del.onclick = () => { if (confirm("Obrisati ovaj razgovor?")) { store.del("chat:" + c.id); store.set("chats", store.get("chats", []).filter(x => x.id !== c.id)); if (chat.id === c.id) chat = newChatObject(), clearChat(); loadChats(); } };
    row.append(open, del); list.appendChild(row);
  }
}
$("#search").oninput = loadChats;
function openChat(id) {
  if (busy) { toast("Pričekajte da završi odgovor ili ga zaustavite."); return; }
  const found = store.get("chat:" + id, null);
  if (!found) { toast("Razgovor se ne može otvoriti."); return; }
  chat = found; renderChat(); show("chat"); toEnd();
}
$("#deleteChats").onclick = () => {
  if (busy) { toast("Pričekajte da završi odgovor."); return; }
  if (!confirm("Obrisati sve spremljene razgovore s ovog telefona?")) return;
  for (const c of store.get("chats", [])) store.del("chat:" + c.id);
  store.del("chats"); chat = newChatObject(); clearChat(); toast("Razgovori su obrisani.", true);
};

/* ---------------- alati za tekst ---------------- */
$("#toolSel").replaceChildren(...Object.keys(TOOLS).map(k => { const o = document.createElement("option"); o.textContent = k; return o; }));
let toolText = "";
async function runTool() {
  const text = $("#toolText").value.trim();
  if (!text || busy || loading) { if (!text) toast("Upišite ili zalijepite tekst."); return; }
  if (!engine) {
    if (!ready()) { toast(notReady()); show("settings"); return; }
    if (await cached(chosen())) { if (!await loadModel()) return; } else { toast("Prvo preuzmite model u Postavkama."); show("settings"); return; }
  }
  $("#toolOut").hidden = false; $("#toolOutText").innerHTML = '<div class="typing"><span></span><span></span><span></span></div>';
  setBusy(true); $("#toolStop").hidden = false; $("#toolRun").hidden = true;
  try {
    const messages = buildMessages([], TOOLS[$("#toolSel").value] + "\n\n" + text, BUDGET_CHARS);
    const res = await generateSafe(messages, t => $("#toolOutText").innerHTML = markdown(t), st => { if (st) $("#toolOutText").textContent = st; });
    toolText = res.text; $("#toolOutText").innerHTML = markdown(toolText || "(nema odgovora)");
  } catch (e) { $("#toolOutText").textContent = friendlyError(e); $("#toolOutText").style.whiteSpace = "pre-wrap"; toolText = ""; }
  setBusy(false); $("#toolStop").hidden = true; $("#toolRun").hidden = false;
}
$("#toolRun").onclick = runTool; $("#toolStop").onclick = stop; $("#toolCopy").onclick = () => toolText && copyText(toolText);

/* ---------------- označeni tekst -> "Pitaj AI Studio" ---------------- */
{
  const pop = $("#askSel"), area = $("#messages");
  let picked = "", timer;
  const inside = n => n && area.contains(n.nodeType === 1 ? n : n.parentNode);
  window.hidePop = () => { pop.hidden = true; };
  function showPop() {
    const sel = getSelection();
    if (!$("#v-chat").classList.contains("on") || !sel || sel.isCollapsed || !sel.rangeCount || !inside(sel.anchorNode) || !inside(sel.focusNode)) { pop.hidden = true; return; }
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < 2) { pop.hidden = true; return; }
    picked = text.length > 1500 ? text.slice(0, 1500) + "…" : text;
    const rects = [...sel.getRangeAt(0).getClientRects()].filter(q => q.width > 0 && q.bottom > 0 && q.top < innerHeight);
    const r = rects.length ? rects[rects.length - 1] : sel.getRangeAt(0).getBoundingClientRect();
    pop.hidden = false;
    const w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.top = Math.max(8, Math.min(innerHeight - h - 8, r.bottom + 34)) + "px";   // ispod, da ne zaklanja sustavski izbornik
    pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  }
  document.addEventListener("selectionchange", () => { clearTimeout(timer); timer = setTimeout(showPop, 350); });
  $("#chatScroll").addEventListener("scroll", () => pop.hidden = true);
  pop.onmousedown = pop.ontouchstart = e => e.preventDefault();
  pop.onclick = () => {
    const i = $("#input"), quote = "„" + picked + "”\n\n";
    i.value = i.value.trim() ? i.value.replace(/\s+$/, "") + "\n\n" + quote : quote;
    pop.hidden = true; getSelection().removeAllRanges();
    grow(); i.focus(); i.setSelectionRange(i.value.length, i.value.length); i.scrollTop = i.scrollHeight;
    toast("Upišite pitanje o označenom tekstu i pošaljite.", true);
  };
}
function hidePop() { $("#askSel").hidden = true; }

/* ---------------- instalacija, mreža, pokretanje ---------------- */
let installEvent = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvent = e; $("#install").hidden = false; });
$("#install").onclick = async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice.catch(() => {}); installEvent = null; $("#install").hidden = true; };
addEventListener("appinstalled", () => { $("#install").hidden = true; toast("Aplikacija je instalirana.", true); });
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js").catch(() => { /* aplikacija radi i bez toga */ });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // nova verzija ili prvi put (tada stranica tek nakon ponovnog učitavanja dobiva zaglavlja za višenitni rad)
    if (busy || loading || !(hadController || !self.crossOriginIsolated)) return;
    if (sessionStorage.getItem("sw-reloaded")) return;
    sessionStorage.setItem("sw-reloaded", "1"); location.reload();
  });
}
setTimeout(checkUpdate, 1500);
addEventListener("visibilitychange", () => { if (!document.hidden) checkUpdate(); });

(async function start() {
  await fillModels();
  refreshChip(); await showBanner(); refreshSettings();
  // ako je model već preuzet, učitaj ga u pozadini da je spreman kad korisnik počne pisati
  if (ready() && await cached(chosen()) && store.get("autoload", true)) loadModel();
})();

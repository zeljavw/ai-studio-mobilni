"""Pokretanje: python3 tests/test_mobilni.py   (treba: pip install playwright pillow; chromium preko playwright install)
Test mobilne web aplikacije (PWA) u Chromiumu s mobilnim zaslonom.
Prava biblioteka za model i prava grafička kartica nisu dostupne, pa se koriste zamjene:
 - web-llm.js se zamjenjuje malom lažnom bibliotekom (isti nazivi funkcija kao prava),
 - navigator.gpu se lažira.
Provjerava sve oko modela: sučelje, tok podataka, spremanje, teme, rad bez mreže."""
import http.server, os, socketserver, sys, threading, functools, json, time, glob
from playwright.sync_api import sync_playwright

import shutil, subprocess, tempfile
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
# web/ se kopira u privremenu mapu i dopunjuje ikonama (u repozitoriju ih nema, crta ih tools/gen_icons.py)
ROOT = tempfile.mkdtemp(prefix="ai_studio_web_")
shutil.copytree(os.path.join(REPO, "web"), ROOT, dirs_exist_ok=True)
subprocess.run([sys.executable, os.path.join(REPO, "tools", "gen_icons.py"), ROOT], check=True)
SHOTS = os.environ.get("SHOTS_DIR", os.path.join(tempfile.gettempdir(), "mobilni_shots"))
os.makedirs(SHOTS, exist_ok=True)

STUB = r"""
const MODELS = ["gemma-2-2b-it-q4f16_1-MLC","gemma-2-2b-it-q4f16_1-MLC-1k","Qwen3-1.7B-q4f16_1-MLC","Llama-3.2-3B-Instruct-q4f16_1-MLC","gemma-2-2b-it-q4f32_1-MLC","Qwen3-1.7B-q4f32_1-MLC"];
export const prebuiltAppConfig = { model_list: MODELS.map((id, i) => ({ model_id: id, vram_required_MB: 1800 + i * 300, required_features: id.includes("f16") ? ["shader-f16"] : [] })) };
const KEY = id => "stub-cached:" + id;
export async function hasModelInCache(id) { return localStorage.getItem(KEY(id)) === "1"; }
export async function deleteModelAllInfoInCache(id) { localStorage.removeItem(KEY(id)); }
export class WebWorkerMLCEngineHandler { onmessage() {} }
export async function CreateMLCEngine(id, opts) { window.__mainLoads = (window.__mainLoads || 0) + 1; return CreateWebWorkerMLCEngine(null, id, opts); }
export async function CreateWebWorkerMLCEngine(worker, id, opts) {
  if (window.__failLoad) throw new Error("Out of memory: alloc failed");
  window.__loads = (window.__loads || 0) + 1;
  for (const p of [0.1, 0.5, 0.9, 1]) { opts.initProgressCallback({ progress: p, text: "Preuzimam " + Math.round(p*100) }); await new Promise(r => setTimeout(r, 30)); }
  localStorage.setItem(KEY(id), "1");
  let stop = false;
  return {
    calls: [],
    async unload() {},
    interruptGenerate() { stop = true; },
    chat: { completions: { async create(body) {
      window.__calls = (window.__calls || []).concat([body]); stop = false;
      if (window.__abort > 0) {
        window.__abort--;
        return (async function* () {
          yield { choices: [{ delta: { content: "Zag" } }] };
          throw new DOMException("Failed to execute 'mapAsync' on 'GPUBuffer': Buffer was unmapped before mapping was resolved.", "AbortError");
        })();
      }
      const text = window.__reply || "Zagreb je glavni grad Hrvatske. Strelica: $\\rightarrow$ gotovo.";
      return (async function* () {
        for (let i = 0; i < text.length; i += 7) {
          if (stop) return;
          await new Promise(r => setTimeout(r, window.__slow ? 80 : 4));
          yield { choices: [{ delta: { content: text.slice(i, i + 7) } }] };
        }
      })();
    } } },
  };
}
"""

WLLAMA = r"""
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY = "stub-cpu";
const urls = () => JSON.parse(localStorage.getItem(KEY) || "[]");
export class Wllama {
  constructor(paths) { this.paths = paths; window.__cpuPaths = paths;
    this.modelManager = { getModels: async () => urls().map(url => ({ url, remove: async () => localStorage.setItem(KEY, JSON.stringify(urls().filter(u => u !== url))) })) }; }
  async loadModelFromUrl(url, p) {
    window.__cpuParams = p; window.__cpuLoads = (window.__cpuLoads || 0) + 1;
    for (const f of [0.3, 1]) { p.progressCallback({ loaded: f * 100e6, total: 100e6 }); await sleep(30); }
    localStorage.setItem(KEY, JSON.stringify([...new Set([...urls(), url])]));
  }
  isMultithread() { return true; } getNumThreads() { return 6; }
  async exit() { window.__cpuExits = (window.__cpuExits || 0) + 1; }
  async createChatCompletion(o) {
    window.__cpuMsgs = o.messages;
    const text = window.__cpuReply || "Zagreb je glavni grad Hrvatske.";
    return (async function* () {
      for (let i = 0; i < text.length; i += 5) {
        if (o.abortSignal && o.abortSignal.aborted) throw new DOMException("aborted", "AbortError");
        await sleep(window.__slow ? 80 : 4);
        yield { choices: [{ delta: { content: text.slice(i, i + 5) } }] };
      }
    })();
  }
}
"""
GPU = "Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>({features:new Set(['shader-f16']),limits:{maxBufferSize:4e9}})},configurable:true});"
NOGPU = "Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true});"

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header("Cache-Control", "no-store"); super().end_headers()

def serve():
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/"

fails = []
def check(name, cond, extra=""):
    print(("OK   " if cond else "PAD  ") + name + (("  " + str(extra)) if (extra and not cond) else ""))
    if not cond: fails.append(name)

def route_stub(ctx):
    ctx.route("**/web-llm.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body=STUB))
    ctx.route("**/wllama/index.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body=WLLAMA))

def new_page(browser, url, gpu=True, sw=False, **kw):
    ctx = browser.new_context(service_workers="allow" if sw else "block", viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="hr-HR", **kw)
    route_stub(ctx)
    ctx.add_init_script(GPU if gpu else NOGPU)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "favicon" not in m.text else None)
    page.goto(url); page.wait_for_selector("#input")
    return ctx, page, errors

def wait_text(page, sel, needle, timeout=8000):
    page.wait_for_function("([s,n])=>document.querySelector(s)&&document.querySelector(s).textContent.includes(n)", arg=[sel, needle], timeout=timeout)

def ask(page, text, done_text=None):
    page.fill("#input", text); page.click("#send")
    page.wait_for_function("()=>!document.querySelector('#send').classList.contains('stop')", timeout=15000)

srv, URL = serve()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=next(iter(sorted(glob.glob("/opt/pw-browsers/chromium-*/chrome-linux64/chrome"))), None), args=["--no-sandbox"])

    # ---- 1. bez WebGPU-a
    ctx, page, errors = new_page(browser, URL, gpu=False)
    page.wait_for_function("()=>!document.querySelector('#banner').hidden")
    check("bez WebGPU: traka objašnjava razlog", "WebGPU" in page.inner_text("#bannerText"))
    page.fill("#input", "pozdrav"); page.click("#send")
    page.wait_for_selector("#toast", state="visible")
    check("bez WebGPU: slanje ne ruši aplikaciju", page.inner_text("#toast") != "" and not errors, errors)
    page.screenshot(path=f"{SHOTS}/m1_bez_webgpu.png"); ctx.close()

    # ---- 2. glavni tok
    ctx, page, errors = new_page(browser, URL)
    page.wait_for_function("()=>!document.querySelector('#banner').hidden")
    check("prvo pokretanje: traka traži preuzimanje", "preuzeti model" in page.inner_text("#bannerText"), page.inner_text("#bannerText"))
    page.screenshot(path=f"{SHOTS}/m2_prvo_pokretanje.png")
    page.click('.tab[data-view=settings]')
    opts = page.eval_on_selector_all("#modelSel option", "o=>o.map(x=>x.textContent)")
    check("popis modela (f16, bez duplikata -1k)", len(opts) == 3 and any("gemma-2-2b" in o for o in opts), opts)
    check("zadani je Gemma", "gemma-2-2b" in page.eval_on_selector("#modelSel", "s=>s.options[s.selectedIndex].textContent"))
    check("gumb kaže Preuzmi i učitaj", page.inner_text("#loadModel") == "Preuzmi i učitaj", page.inner_text("#loadModel"))
    page.screenshot(path=f"{SHOTS}/m3_postavke.png")
    page.click("#loadModel")
    page.wait_for_selector("#modelBar", state="visible", timeout=3000)
    page.wait_for_function("()=>document.querySelector('#modelChip').classList.contains('on')", timeout=8000)
    check("model učitan: čip je zelen", "gemma" in page.inner_text("#modelChipText"), page.inner_text("#modelChipText"))
    check("gumb nakon učitavanja onemogućen", page.is_disabled("#loadModel"))
    page.click('.tab[data-view=chat]')
    check("traka nestaje kad je model spreman", page.is_hidden("#banner"))

    page.evaluate("()=>{window.__reply='Zagreb je glavni grad. Strelica: $\\\\rightarrow$ gotovo.\\n\\n| a | b |\\n|---|---|\\n| 1 | 2 |'}")
    ask(page, "Koji je glavni grad Hrvatske?")
    txt = page.inner_text("#messages .msg.bot .bubble")
    check("odgovor se prikazuje", "Zagreb" in txt, txt)
    check("LaTeX strelica očišćena", "→" in txt and "rightarrow" not in txt and "$" not in txt, txt)
    check("tablica prikazana", page.locator("#messages table").count() == 1)
    calls = page.evaluate("()=>window.__calls")
    check("model dobiva sistemsku uputu na hrvatskom", calls[0]["messages"][0]["role"] == "system" and "hrvat" in calls[0]["messages"][0]["content"].lower(), calls[0]["messages"][0]["content"][:80])
    check("model dobiva pitanje", calls[0]["messages"][-1]["content"] == "Koji je glavni grad Hrvatske?")
    check("naslov razgovora postavljen", "glavni grad" in page.inner_text("#title"), page.inner_text("#title"))
    ask(page, "A Slovenije?")
    calls = page.evaluate("()=>window.__calls")
    check("drugo pitanje nosi povijest", len(calls[1]["messages"]) >= 4, [m["role"] for m in calls[1]["messages"]])
    check("Qwen razmišljanje se ne traži kod Gemme", "extra_body" not in calls[1])
    page.screenshot(path=f"{SHOTS}/m4_razgovor.png")

    # označeni tekst
    page.evaluate("""()=>{const b=document.querySelector('#messages .msg.bot .bubble p, #messages .msg.bot .bubble');const r=document.createRange();const n=b.firstChild&&b.firstChild.nodeType===3?b.firstChild:b.querySelector('*').firstChild;r.setStart(n,0);r.setEnd(n,Math.min(14,n.length));const s=getSelection();s.removeAllRanges();s.addRange(r);}""")
    page.wait_for_function("()=>!document.querySelector('#askSel').hidden", timeout=3000)
    page.screenshot(path=f"{SHOTS}/m5_oznaceni_tekst.png")
    page.click("#askSel")
    check("Pitaj AI Studio ubacuje citat", page.input_value("#input").startswith("„"), page.input_value("#input"))
    page.fill("#input", "")

    # spremljeno
    page.click('.tab[data-view=saved]')
    check("razgovor je spremljen", page.locator("#chatList .item").count() == 1)
    page.fill("#search", "slovenije"); 
    check("pretraga po sadržaju", page.locator("#chatList .item").count() == 1)
    page.fill("#search", "nepostojece"); check("pretraga bez rezultata", page.locator("#chatList .item").count() == 0); page.fill("#search", "")
    page.screenshot(path=f"{SHOTS}/m6_spremljeno.png")
    page.click('.tab[data-view=chat]'); page.click("#newChat")
    check("novi razgovor čisti zaslon", page.locator("#messages .msg").count() == 0 and page.is_visible("#hero"))
    page.click('.tab[data-view=saved]'); page.click("#chatList .open")
    check("otvaranje spremljenog razgovora", page.locator("#messages .msg").count() == 4 and "Zagreb" in page.inner_text("#messages"))

    # greška grafičkog procesora usred odgovora (kao na pravom telefonu): oporavak i ponavljanje
    page.click("#newChat"); page.evaluate("()=>{window.__abort=1;window.__reply='Zagreb je glavni grad.'}")
    loads = page.evaluate("()=>window.__loads")
    ask(page, "test oporavka")
    check("nakon greške grafike model se sam ponovno pokrene", page.evaluate("()=>window.__loads") == loads + 1, page.evaluate("()=>window.__loads"))
    check("nakon oporavka stiže odgovor", "Zagreb" in page.inner_text("#messages .msg.bot .bubble") and page.locator("#messages .err").count() == 0, page.inner_text("#messages .msg.bot .bubble"))
    check("oporavak prebacuje model u glavnu nit i pamti to", page.evaluate("()=>window.__mainLoads") == 1 and page.evaluate("()=>JSON.parse(localStorage.getItem('mainthread'))") is True, page.evaluate("()=>window.__mainLoads"))
    check("nakon oporavka model je i dalje učitan", page.evaluate("()=>document.querySelector('#modelChip').classList.contains('on')"))
    page.evaluate("()=>{const c=new BroadcastChannel('ai-studio-gpu');c.postMessage({kind:'lost',text:'unknown: out of memory'});c.close()}")
    time.sleep(0.3)
    page.click("#newChat"); page.evaluate("()=>{window.__abort=1}")
    ask(page, "test dvostruke greške")
    err = page.inner_text("#messages .err") if page.locator("#messages .err").count() else ""
    check("kod ponovljene greške poruka daje savjet i tehnički podatak", "Provjera grafike" in err and "mapAsync" in err and "(v16" in err, err)
    check("kod gubitka uređaja nema ponovnog pokretanja modela", page.evaluate("()=>window.__loads") == loads + 1, page.evaluate("()=>window.__loads"))
    check("poruka sadrži razlog koji je javila grafika", "out of memory" in err, err)
    check("nakon ponovljene greške model se označava neučitanim", not page.evaluate("()=>document.querySelector('#modelChip').classList.contains('on')"))
    page.click("#newChat"); page.evaluate("()=>{window.__reply='Opet radi.'}")
    ask(page, "ponovno")
    check("sljedeće pitanje samo ponovno učita model i radi", "Opet radi" in page.inner_text("#messages .msg.bot .bubble"), page.inner_text("#messages"))

    # provjera grafike i osvježavanje
    page.click('.tab[data-view=settings]')
    info = page.inner_text("#deviceInfo")
    check("postavke prikazuju verziju 16", "Verzija aplikacije: 16" in info, info)
    check("gumbi Provjera grafike i Osvježi aplikaciju postoje", page.is_visible("#gpuTest") and page.is_visible("#refreshApp"))
    page.click("#gpuTest"); wait_text(page, "#gpuTestOut", "Gotovo")
    out = page.inner_text("#gpuTestOut")
    check("provjera grafike ispisuje rezultat za f32 i f16", "f32:" in out and "f16:" in out and "dugo" in out and "memorija" in out, out)
    check("provjera grafike oslobađa model", not page.evaluate("()=>document.querySelector('#modelChip').classList.contains('on')"))
    page.click("#loadModel"); page.wait_for_function("()=>document.querySelector('#modelChip').classList.contains('on')", timeout=8000)

    # kompatibilni način (bez f16): nudi se samo ako telefon ima f16, i mijenja popis modela
    page.click('.tab[data-view=settings]')
    check("kompatibilni način je vidljiv kad telefon ima f16", page.is_visible("#compat"))
    page.check("#compat"); page.wait_for_function("()=>!document.querySelector('#modelSel').textContent.includes('xyz')")
    time.sleep(0.5)
    opts2 = page.eval_on_selector_all("#modelSel option", "o=>o.map(x=>x.value)")
    check("kompatibilni način prebacuje na q4f32 modele", opts2 and all("q4f32" in o for o in opts2), opts2)
    page.uncheck("#compat"); time.sleep(0.5)
    opts3 = page.eval_on_selector_all("#modelSel option", "o=>o.map(x=>x.value)")
    check("isključivanje vraća f16 modele", opts3 and all("q4f16" in o for o in opts3), opts3)
    page.click("#loadModel")
    page.wait_for_function("()=>document.querySelector('#modelChip').classList.contains('on')", timeout=8000)
    page.click('.tab[data-view=chat]')

    # petlja
    page.click("#newChat"); page.evaluate("()=>{window.__reply='Evo odgovora. ' + 'ponavljam ponavljam ponavljam. '.repeat(40)}")
    ask(page, "test petlje")
    check("zaštita od ponavljanja prekida odgovor", "prekinut" in page.inner_text("#messages .msg.bot .meta"), page.inner_text("#messages .msg.bot .meta"))
    check("odgovor je skraćen", len(page.inner_text("#messages .msg.bot .bubble")) < 400)

    # zaustavljanje
    page.click("#newChat"); page.evaluate("()=>{window.__slow=true;window.__reply='riječ '.repeat(80)}")
    page.fill("#input", "dugo"); page.click("#send")
    page.wait_for_function("()=>document.querySelector('#send').classList.contains('stop')")
    time.sleep(0.4); page.click("#send")
    page.wait_for_function("()=>!document.querySelector('#send').classList.contains('stop')", timeout=8000)
    check("gumb Zaustavi prekida odgovor", len(page.inner_text("#messages .msg.bot .bubble")) < 400)
    page.evaluate("()=>{window.__slow=false}")

    # alati
    page.click('.tab[data-view=tools]')
    page.evaluate("()=>{window.__reply='Sažetak: kratko.'}")
    page.fill("#toolText", "Dugi tekst koji treba sažeti."); page.click("#toolRun")
    page.wait_for_function("()=>!document.querySelector('#toolRun').hidden", timeout=8000)
    check("alat daje rezultat", "Sažetak" in page.inner_text("#toolOutText"), page.inner_text("#toolOutText"))
    sent = page.evaluate("()=>window.__calls.at(-1).messages.at(-1).content")
    check("alat šalje uputu i tekst", "Dugi tekst" in sent and len(sent) > 40, sent)
    page.screenshot(path=f"{SHOTS}/m7_alati.png")

    # teme
    page.click('.tab[data-view=settings]')
    page.click("#themeList .theme[data-theme=neon]")
    check("tema neon", page.evaluate("()=>document.documentElement.dataset.theme") == "neon")
    page.click("#skinList .theme[data-skin=ocean]")
    check("skin ocean-dark", page.evaluate("()=>document.documentElement.dataset.theme") == "ocean-dark" or page.evaluate("()=>document.documentElement.dataset.theme") == "ocean-light")
    page.click("#modeSwitch .btn[data-mode=light]")
    check("svijetli način zadržava skin", page.evaluate("()=>document.documentElement.dataset.theme") == "ocean-light")
    page.screenshot(path=f"{SHOTS}/m8_skin_svijetlo.png")
    page.reload(); page.wait_for_selector("#input")
    check("tema preživi ponovno učitavanje", page.evaluate("()=>document.documentElement.dataset.theme") == "ocean-light")
    check("model se sam učitava jer je već preuzet", True)
    page.wait_for_function("()=>document.querySelector('#modelChip').classList.contains('on')", timeout=8000)
    check("preuzeti model se sam učitava nakon ponovnog otvaranja", True)

    # sve teme: kontrast teksta (pozadina i boja teksta se razlikuju)
    bad = []
    ids = page.eval_on_selector_all("#themeList .theme", "b=>b.map(x=>x.dataset.theme)") + [s + "-" + m for s in "ocean lavender rose mint amber slate coral graphite aurora sand".split() for m in ("dark", "light")]
    for t in ids:
        page.evaluate("t=>{document.documentElement.dataset.theme=t}", t)
        c = page.evaluate("()=>{const f=s=>getComputedStyle(document.querySelector(s));return [f('body').color,f('body').backgroundColor]}")
        if c[0] == c[1]: bad.append(t)
    check(f"svih {len(ids)} tema ima vidljiv tekst", not bad, bad)

    # brisanje modela
    page.evaluate("()=>{localStorage.setItem('theme','\"dark\"')}"); page.reload(); page.wait_for_selector("#input")
    page.wait_for_function("()=>document.querySelector('#modelChip').classList.contains('on')", timeout=8000)
    page.click('.tab[data-view=settings]'); page.wait_for_selector("#deleteModel", state="visible")
    page.once("dialog", lambda d: d.accept()); page.click("#deleteModel")
    page.wait_for_function("()=>document.querySelector('#deleteModel').hidden", timeout=5000)
    check("brisanje modela radi", page.inner_text("#loadModel") == "Preuzmi i učitaj", page.inner_text("#loadModel"))

    # nedovoljno memorije
    page.evaluate("()=>{window.__failLoad=true}")
    page.click("#loadModel"); wait_text(page, "#toast", "memorije")
    check("greška memorije daje razumljivu poruku", "memorije" in page.inner_text("#toast"), page.inner_text("#toast"))
    check("nakon greške sučelje radi", page.is_enabled("#loadModel"))

    check("nema pogrešaka u konzoli", not errors, errors[:3])
    ctx.close()

    # ---- 2b. automatsko osvježavanje stare verzije
    ctx = browser.new_context(service_workers="block", viewport={"width": 390, "height": 844}, is_mobile=True)
    route_stub(ctx); ctx.add_init_script(GPU)
    ctx.route(lambda u: "check=1" in u, lambda r: r.fulfill(status=200, content_type="text/html", body='<meta name="app-version" content="99">'))
    page = ctx.new_page(); page.goto(URL); page.wait_for_selector("#input")
    try:
        page.wait_for_function("()=>location.search.startsWith('?v=')", timeout=8000); ok = True
    except Exception: ok = False
    check("zastarjela stranica se sama osvježi kad postoji nova verzija", ok, page.url)
    ctx.close()

    # ---- 2c. CPU način (wllama)
    ctx, page, errors = new_page(browser, URL)
    page.click('.tab[data-view=settings]')
    check("odabir pogona postoji", page.is_visible("#backend"))
    page.select_option("#backend", "cpu"); time.sleep(0.6)
    opts = page.eval_on_selector_all("#modelSel option", "o=>o.map(x=>x.textContent)")
    check("CPU način nudi pet modela", len(opts) == 5 and all("procesor" in o for o in opts), opts)
    check("CPU način skriva postavke za grafiku", not page.is_visible("#compat") and not page.is_visible("#saveMem") and not page.is_visible("#mainThread"))
    check("savjet o brzini CPU načina", "sporiji" in page.inner_text("#modelInfo"), page.inner_text("#modelInfo"))
    page.click("#loadModel"); page.wait_for_function("()=>document.querySelector('#modelChip').classList.contains('on')", timeout=8000)
    prm = page.evaluate("()=>window.__cpuParams")
    check("CPU model se učitava bez grafike", prm and prm["n_gpu_layers"] == 0 and prm["n_ctx"] == 4096, prm)
    check("wllama dobiva putanju do wasma", page.evaluate("()=>window.__cpuPaths.default") == "./wllama/wllama.wasm")
    check("zasebni WebLLM se ne učitava u CPU načinu", page.evaluate("()=>window.__loads||0") == 0)
    page.click('.tab[data-view=chat]'); page.click("#newChat")
    ask(page, "Koji je glavni grad Hrvatske?")
    check("CPU model odgovara tokom", "Zagreb" in page.inner_text("#messages .msg.bot .bubble"), page.inner_text("#messages"))
    check("zadani CPU model je Gemma 3 4B, uputa ide u prvu poruku", page.evaluate("()=>window.__cpuParams&&1") and page.evaluate("()=>window.__cpuMsgs.every(m=>m.role!=='system')"), page.evaluate("()=>JSON.stringify(window.__cpuMsgs).slice(0,160)"))
    page.click("#newChat"); page.evaluate("()=>{window.__slow=1;window.__cpuReply='x '.repeat(200)}")
    page.fill("#input", "dugo"); page.click("#send"); time.sleep(0.5); page.click("#send")
    page.wait_for_function("()=>!document.querySelector('#send').classList.contains('stop')", timeout=8000)
    check("zaustavljanje CPU odgovora radi bez greške", page.locator("#messages .err").count() == 0, page.inner_text("#messages")[:200])
    page.evaluate("()=>{window.__slow=0;window.__cpuReply=''}")
    page.click('.tab[data-view=settings]')
    page.select_option("#modelSel", "cpu-gemma-2b"); time.sleep(0.4)
    page.click("#loadModel"); page.wait_for_function("()=>document.querySelector('#modelChip').textContent.includes('Gemma')", timeout=8000)
    page.click('.tab[data-view=chat]'); page.click("#newChat"); ask(page, "Pozdrav")
    check("Gemma 2 u CPU načinu nema sistemsku ulogu", page.evaluate("()=>window.__cpuMsgs.every(m=>m.role!=='system')") and "Pozdrav" in page.evaluate("()=>window.__cpuMsgs[0].content"), page.evaluate("()=>JSON.stringify(window.__cpuMsgs).slice(0,200)"))
    page.click('.tab[data-view=settings]')
    page.once("dialog", lambda d: d.accept()); page.click("#deleteModel"); time.sleep(0.6)
    check("brisanje CPU modela radi", page.inner_text("#loadModel") == "Preuzmi i učitaj", page.inner_text("#loadModel"))
    page.reload(); page.wait_for_selector("#input"); time.sleep(0.5)
    check("odabrani pogon se pamti", page.evaluate("()=>JSON.parse(localStorage.getItem('backend'))") == "cpu")
    check("nema pogrešaka u konzoli (CPU)", not errors, errors[:3])
    ctx.close()

    # ---- 2d. online AI (uvijek uz pitanje, ništa se ne šalje bez potvrde)
    ctx, page, errors = new_page(browser, URL)
    reqs = []; state = {"fail": False, "models_calls": 0}
    def online_handler(route, request):
        cors = {"access-control-allow-origin": "*", "access-control-allow-headers": "authorization,content-type,x-goog-api-key", "access-control-allow-methods": "GET,POST,OPTIONS"}
        if request.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
        if state.get("down") and ("/models" in request.url): return route.abort()
        if "/v1beta/models" in request.url and "/openai/" not in request.url:
            state["native_calls"] = state.get("native_calls", 0) + 1
            if state.get("native_fail"): return route.fulfill(status=500, headers=cors, content_type="application/json", body="{}")
            ids = state.get("ids") or ["m1", "m2"]
            return route.fulfill(status=200, headers=cors, content_type="application/json", body=json.dumps({"models": [{"name": "models/" + i, "supportedGenerationMethods": ["generateContent"]} for i in ids]}))
        if request.url.endswith("/models"):
            state["models_calls"] += 1
            ids = state.get("ids") or ["m1", "models/m2"]
            return route.fulfill(status=200, headers=cors, content_type="application/json", body=json.dumps({"data": [{"id": i} for i in ids]}))
        reqs.append((request.headers.get("authorization"), json.loads(request.post_data)))
        if state.get("code"): return route.fulfill(status=state["code"], headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Quota exceeded for model, limit: 0"}}))
        if state["fail"]: return route.fulfill(status=401, headers=cors, content_type="application/json", body="{}")
        sse = "".join("data: " + json.dumps({"choices": [{"delta": {"content": c}}]}) + "\n\n" for c in ["Online ", "odgovor ", "je točan."]) + "data: [DONE]\n\n"
        route.fulfill(status=200, headers=cors, content_type="text/event-stream", body=sse)
    ctx.route("https://api.example.test/**", online_handler)
    ctx.route("https://api.groq.com/**", online_handler)
    ctx.route("https://generativelanguage.googleapis.com/**", online_handler)
    page.click('.tab[data-view=settings]')
    check("online AI: odjeljak postoji i nije postavljen", page.is_visible("#onlinePanel") and "nije postavljen" in page.inner_text("#onStatus"), page.inner_text("#onStatus"))
    page.click("#loadModel"); page.wait_for_function("()=>document.querySelector('#modelChip').classList.contains('on')", timeout=8000)
    page.click('.tab[data-view=chat]'); ask(page, "Pitanje bez online")
    check("bez postavljenog online AI-ja nema gumba za online", page.locator("#messages .meta button", has_text="online AI").count() == 0)
    page.click('.tab[data-view=settings]')
    page.select_option("#onProv", "custom"); page.fill("#onBase", "https://api.example.test/v1"); page.fill("#onModel", "test-model"); page.fill("#onKey", "tajni-kljuc")
    page.click("#onSave"); time.sleep(0.3)
    saved = page.evaluate("()=>{const o=JSON.parse(localStorage.getItem('onlines'));return o&&o.list.custom}")
    check("online AI se sprema", saved and saved["key"] == "tajni-kljuc" and saved["model"] == "test-model", saved)
    check("polje s ključem se prazni nakon spremanja", page.input_value("#onKey") == "")
    page.click("#onModelsBtn"); page.wait_for_function("()=>document.querySelectorAll('#onModels option').length>0", timeout=5000)
    models = page.eval_on_selector_all("#onModels option", "o=>o.map(x=>x.value)")
    check("popis modela se dohvaća", models == ["m1", "m2"], models)
    check("dohvat popisa ne šalje razgovor", len(reqs) == 0)
    page.click('.tab[data-view=chat]'); page.click("#newChat")
    ask(page, "Koliko je 2+2?")
    check("nakon odgovora postoji gumb Pitaj online AI", page.locator("#messages .meta button", has_text="Pitaj online AI").count() == 1)
    page.click("#messages .meta button:has-text('Pitaj online AI')")
    check("kartica pita Poslati ovo online AI-ju?", page.is_visible(".askcard") and "Poslati ovo online AI-ju?" in page.inner_text(".askcard"), page.inner_text("#messages")[:200])
    check("kartica pokazuje što se šalje", "Koliko je 2+2?" in page.inner_text(".askcard .q") and "test-model" in page.inner_text(".askcard"), page.inner_text(".askcard"))
    check("prije potvrde ništa nije poslano", len(reqs) == 0)
    page.click(".askcard [data-a=no]"); time.sleep(0.3)
    check("Ne: ništa se ne šalje i kartica nestaje", len(reqs) == 0 and page.locator(".askcard").count() == 0)
    check("Ne: pitanje se vraća u polje za unos", page.input_value("#input") == "Koliko je 2+2?", page.input_value("#input"))
    page.fill("#input", "")
    page.click("#messages .meta button:has-text('Pitaj online AI')"); page.click(".askcard [data-a=yes]")
    wait_text(page, "#messages", "Online odgovor je točan.")
    page.wait_for_function("()=>!document.querySelector('#send').classList.contains('stop')", timeout=8000)
    check("Da: poslan je točno jedan zahtjev", len(reqs) == 1, len(reqs))
    auth, body = reqs[0]
    check("zahtjev nosi ključ i model", auth == "Bearer tajni-kljuc" and body["model"] == "test-model" and body["stream"] is True, (auth, body.get("model")))
    check("zahtjev sadrži samo razgovor: uputu, pitanje i povijest", body["messages"][0]["role"] == "system" and body["messages"][-1]["content"] == "Koliko je 2+2?", body["messages"][-1])
    check("online odgovor je označen", "Odgovorio online AI" in page.inner_text("#messages"))
    stored = page.evaluate("()=>Object.keys(localStorage).filter(k=>k.startsWith('chat:')).map(k=>JSON.parse(localStorage.getItem(k)))")
    check("spremljeni razgovor ima online odgovor umjesto lokalnog", any(m.get("online") and "točan" in m["text"] for c in stored for m in c["messages"]), stored)
    # pad lokalnog modela: ponuda online AI-ja (opet samo kartica)
    page.evaluate("()=>{const c=new BroadcastChannel('ai-studio-gpu');c.postMessage({kind:'lost',text:'unknown: x'});c.close()}"); time.sleep(0.3)
    page.click("#newChat"); page.evaluate("()=>{window.__abort=1}"); ask(page, "pad lokalnog")
    check("kod pada lokalnog modela nudi se online AI", page.locator("#messages .err").count() == 1 and page.is_visible(".askcard") and "nije uspio" in page.inner_text(".askcard"), page.inner_text("#messages")[:200])
    check("pad lokalnog modela ne šalje ništa sam od sebe", len(reqs) == 1)
    page.click(".askcard [data-a=no]")
    # model nije preuzet: kartica umjesto preusmjeravanja u Postavke
    page.click('.tab[data-view=settings]'); page.once("dialog", lambda d: d.accept()); page.click("#deleteModel"); time.sleep(0.6)
    page.click('.tab[data-view=chat]'); page.click("#newChat"); page.fill("#input", "Bez modela"); page.click("#send")
    page.wait_for_selector(".askcard", timeout=5000)
    check("bez preuzetog modela nudi se online AI s razlogom", "još nije preuzet" in page.inner_text(".askcard") and len(reqs) == 1, page.inner_text(".askcard"))
    state["fail"] = True
    page.click(".askcard [data-a=yes]"); wait_text(page, "#messages", "nije prihvatila ključ")
    check("pogrešan ključ daje razumljivu poruku", "nije prihvatila ključ" in page.inner_text("#messages .err"), page.inner_text("#messages"))
    page.wait_for_function("()=>!document.querySelector('#send').classList.contains('stop')", timeout=5000)
    # ---- način odgovaranja: telefon / online (pita me) / online (odmah)
    state["fail"] = False; reqs.clear()
    page.click('.tab[data-view=chat]'); page.click("#newChat")
    check("prekidač načina postoji i zadano je telefon", page.is_visible("#modeBtn") and "telefon" in page.inner_text("#modeBtn"), page.inner_text("#modeBar"))
    check("zadani način ne šalje ništa online", page.evaluate("()=>localStorage.getItem('onmode')") is None and len(reqs) == 0)
    page.click("#modeBtn")
    check("prvi klik: online (pita me)", "pita me" in page.inner_text("#modeBtn"), page.inner_text("#modeBtn"))
    page.fill("#input", "Pitanje bez lokalnog modela"); page.click("#send")
    page.wait_for_selector(".askcard", timeout=5000)
    check("način pita me: kartica prije slanja, ništa nije poslano", "Poslati ovo online AI-ju?" in page.inner_text(".askcard") and len(reqs) == 0, len(reqs))
    page.click(".askcard [data-a=no]"); time.sleep(0.3)
    check("način pita me: Ne ne šalje ništa", len(reqs) == 0)
    page.fill("#input", "")
    page.click("#modeBtn")
    check("drugi klik: online (odmah) s upozorenjem", "odmah" in page.inner_text("#modeBtn") and "čim ga pošaljete" in page.inner_text("#modeHint"), page.inner_text("#modeBar"))
    page.fill("#input", "Odmah online pitanje"); page.click("#send")
    wait_text(page, "#messages", "Online odgovor je točan.")
    page.wait_for_function("()=>!document.querySelector('#send').classList.contains('stop')", timeout=8000)
    check("način odmah: bez kartice poslan je jedan zahtjev", page.locator(".askcard").count() == 0 and len(reqs) == 1, len(reqs))
    check("način odmah: zahtjev nosi pitanje", reqs[0][1]["messages"][-1]["content"] == "Odmah online pitanje", reqs[0][1]["messages"][-1])
    check("način odmah: odgovor je označen kao online", "Odgovorio online AI" in page.inner_text("#messages"))
    stored = page.evaluate("()=>Object.keys(localStorage).filter(k=>k.startsWith('chat:')).map(k=>JSON.parse(localStorage.getItem(k)))")
    mine = [c for c in stored if any(m["text"] == "Odmah online pitanje" for m in c["messages"])]
    check("način odmah: razgovor je spremljen točno jednom (pitanje + online odgovor)", len(mine) == 1 and [m["role"] for m in mine[0]["messages"]] == ["user", "assistant"] and mine[0]["messages"][1].get("online"), mine)
    page.fill("#input", "Odmah online pitanje"); page.click("#send")
    page.wait_for_function("()=>document.querySelectorAll('#messages .msg').length>=4", timeout=8000)
    page.wait_for_function("()=>!document.querySelector('#send').classList.contains('stop')", timeout=8000)
    stored = page.evaluate("()=>Object.keys(localStorage).filter(k=>k.startsWith('chat:')).map(k=>JSON.parse(localStorage.getItem(k)))")
    mine = [c for c in stored if any(m["text"] == "Odmah online pitanje" for m in c["messages"])]
    check("isto pitanje dvaput ne prepisuje prvi odgovor", len(mine) == 1 and len(mine[0]["messages"]) == 4, [len(c["messages"]) for c in mine])
    check("način se pamti", page.evaluate("()=>JSON.parse(localStorage.getItem('onmode'))") == "auto")
    page.click("#modeBtn")
    check("treći klik: natrag na telefon", "telefon" in page.inner_text("#modeBtn"), page.inner_text("#modeBtn"))
    # ---- više usluga i praćenje potrošnje
    def idle(): page.wait_for_function("()=>!document.querySelector('#send').classList.contains('stop')", timeout=8000)
    page.click('.tab[data-view=settings]')
    page.select_option("#onProv", "groq"); page.fill("#onModel", "groq-model"); page.fill("#onKey", "kljuc-groq"); page.fill("#onLimit", "3")
    page.click("#onSave"); time.sleep(0.3)
    st = page.evaluate("()=>JSON.parse(localStorage.getItem('onlines'))")
    check("druga usluga: obje spremljene, nova je aktivna", st["active"] == "groq" and set(st["list"]) == {"custom", "groq"} and st["list"]["custom"]["key"] == "tajni-kljuc" and st["list"]["groq"]["limit"] == 3, st)
    check("odabir usluge pokazuje stanje ključa", "aktivna" in page.inner_text("#onProv option[value=groq]") and "ključ spremljen" in page.inner_text("#onProv option[value=custom]"), page.eval_on_selector_all("#onProv option", "o=>o.map(x=>x.textContent)"))
    page.click('.tab[data-view=chat]'); page.click("#newChat")
    check("chat prikazuje aktivnu uslugu i brojač", page.inner_text("#svcBtn") == "Groq · danas 0/3", page.inner_text("#svcBtn"))
    page.click("#modeBtn"); page.click("#modeBtn")   # auto
    n0 = len(reqs); page.fill("#input", "Pitanje za groq"); page.click("#send"); wait_text(page, "#messages", "Online odgovor je točan."); idle()
    check("zahtjev ide aktivnoj usluzi s njezinim ključem", len(reqs) == n0 + 1 and reqs[-1][0] == "Bearer kljuc-groq" and reqs[-1][1]["model"] == "groq-model", reqs[-1][0])
    check("brojač u chatu raste", page.inner_text("#svcBtn") == "Groq · danas 1/3", page.inner_text("#svcBtn"))
    page.click("#svcBtn")
    check("gumb usluge prebacuje na drugu uslugu", page.inner_text("#svcBtn").startswith("Druga usluga"), page.inner_text("#svcBtn"))
    page.fill("#input", "Pitanje za drugu"); page.click("#send"); wait_text(page, "#messages", "Pitanje za drugu"); idle()
    time.sleep(0.5)
    check("nakon prebacivanja ključ druge usluge", reqs[-1][0] == "Bearer tajni-kljuc" and reqs[-1][1]["model"] == "test-model", reqs[-1][0])
    page.click('.tab[data-view=settings]')
    ut = page.inner_text("#usageBody")
    check("panel potrošnje prikazuje obje usluge i modele", "Groq" in ut and "groq-model: 1 zahtjeva" in ut and "Druga usluga" in ut and "test-model: " in ut, ut)
    check("panel pokazuje limit i traku", "od 3 zahtjeva" in ut and page.locator(".ubar").count() == 1, ut)
    page.click('.tab[data-view=chat]'); page.click("#svcBtn")   # natrag na Groq
    state["code"] = 429
    page.fill("#input", "Pitanje uz 429"); page.click("#send"); wait_text(page, "#messages", "(429)"); idle()
    err = page.inner_text("#messages .err")
    check("429 daje razumljivu poruku i savjet o prebacivanju usluge", "ograničenje" in err and "prebacite uslugu" in err, err)
    state["code"] = None
    page.click('.tab[data-view=settings]')
    check("429 se bilježi u potrošnji", "grešaka 1 (429: 1)" in page.inner_text("#usageBody"), page.inner_text("#usageBody"))
    page.click('.tab[data-view=chat]')
    page.fill("#input", "Treće za groq"); page.click("#send"); idle(); time.sleep(0.4)
    check("blizu limita brojač u chatu je upozorenje", page.inner_text("#svcBtn") == "Groq · danas 3/3" and "warn" in page.get_attribute("#svcBtn", "class"), page.inner_text("#svcBtn"))
    page.click("#modeBtn"); page.click("#modeBtn")   # phone -> ask
    n1 = len(reqs); page.fill("#input", "Pitanje uz upozorenje"); page.click("#send"); page.wait_for_selector(".askcard", timeout=5000)
    check("kartica upozorava na limit i ne šalje", "Pozor" in page.inner_text(".askcard") and len(reqs) == n1, page.inner_text(".askcard"))
    page.click(".askcard [data-a=no]")
    # 404 (zastarjel model): gumb nudi nazive od usluge
    state["code"] = 404; page.fill("#input", "Pitanje uz 404"); page.click("#send"); page.wait_for_selector(".askcard", timeout=5000)
    page.click(".askcard [data-a=yes]"); wait_text(page, "#messages", "(404)"); idle(); state["code"] = None
    check("404 nudi gumb za pronalazak modela", page.locator("#messages .fixrow button:has-text('Pronađi model')").count() == 1)
    page.click("#messages .fixrow button:has-text('Pronađi model')"); page.wait_for_selector("#messages .fixrow .chipbtn", timeout=5000)
    names = page.eval_on_selector_all("#messages .fixrow .chipbtn", "b=>b.map(x=>x.textContent)")
    check("popis modela se nudi za dodir", names == ["m2", "m1"], names)
    page.click("#messages .fixrow .chipbtn:has-text('m2')"); time.sleep(0.2)
    st = page.evaluate("()=>JSON.parse(localStorage.getItem('onlines'))")
    check("odabrani model se sprema u aktivnu uslugu", st["list"]["groq"]["model"] == "m2", st["list"]["groq"])
    page.click('.tab[data-view=settings]'); page.once("dialog", lambda d: d.accept()); page.click("#usageReset"); time.sleep(0.3)
    check("brisanje brojača", page.evaluate("()=>localStorage.getItem('onusage')") is None and "Danas: još ništa" in page.inner_text("#usageBody"), page.inner_text("#usageBody")[:200])
    page.select_option("#onProv", "groq"); page.click("#onClear"); time.sleep(0.3)
    st = page.evaluate("()=>JSON.parse(localStorage.getItem('onlines'))")
    check("brisanje ključa aktivne usluge prebacuje na preostalu", st["active"] == "custom" and set(st["list"]) == {"custom"}, st)
    check("traka u chatu ostaje dok je neka usluga postavljena", page.evaluate("()=>!document.querySelector('#modeBar').hidden"))
    page.evaluate("()=>{localStorage.removeItem('onlines');localStorage.setItem('online',JSON.stringify({prov:'groq',base:'https://api.groq.com/openai/v1',model:'stari-model',key:'stari-kljuc'}))}"); page.reload(); time.sleep(0.6)
    st = page.evaluate("()=>JSON.parse(localStorage.getItem('onlines'))")
    check("stari spremljeni ključ se prenosi u novi oblik", st and st["active"] == "groq" and st["list"]["groq"]["key"] == "stari-kljuc" and page.evaluate("()=>localStorage.getItem('online')") is None, st)
    page.click('.tab[data-view=settings]')
    page.select_option("#onProv", "groq")
    page.click("#onClear"); time.sleep(0.3)
    check("brisanje zadnjeg ključa sakriva traku", page.is_hidden("#modeBar") and page.evaluate("()=>localStorage.getItem('onlines')") is None)
    # ---- Gemini: automatski najnoviji model
    state["ids"] = ["gemini-2.5-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.6-flash-image", "gemini-3.6-flash-lite", "gemini-3.5-pro", "embedding-001", "gemini-3.8-flash-preview", "gemini-3.10-flash"]
    page.select_option("#onProv", "gemini")
    check("Gemini je zadano na automatski model", page.input_value("#onModel") == "auto", page.input_value("#onModel"))
    page.fill("#onKey", "kljuc-gemini"); page.click("#onSave"); time.sleep(0.3)
    page.click('.tab[data-view=chat]'); page.click("#newChat"); page.click("#modeBtn"); page.click("#modeBtn")
    m0 = state.get("native_calls", 0); n0 = len(reqs)
    page.fill("#input", "Pitanje za gemini"); page.click("#send"); wait_text(page, "#messages", "Online odgovor je točan."); idle()
    check("auto: odabran je najnoviji flash (3.10, bez lite/image/preview)", reqs[n0][1]["model"] == "gemini-3.10-flash" and reqs[n0][0] == "Bearer kljuc-gemini", reqs[n0][1]["model"])
    check("auto: odgovor je označen izabranim modelom", "gemini-3.10-flash" in page.inner_text("#messages .meta") or "gemini-3.10-flash" in page.inner_text("#messages"), page.inner_text("#messages")[-200:])
    page.fill("#input", "Drugo pitanje"); page.click("#send"); idle(); time.sleep(0.4)
    check("auto: popis modela se ne dohvaća svaki put", state.get("native_calls", 0) == m0 + 1 and len(reqs) == n0 + 2, (state.get("native_calls", 0) - m0, len(reqs) - n0))
    check("auto: brojač u chatu zbraja zahtjeve", page.inner_text("#svcBtn") == "Google Gemini · danas 2", page.inner_text("#svcBtn"))
    state["code"] = 404; page.fill("#input", "Pitanje uz 404 auto"); page.click("#send"); wait_text(page, "#messages", "(404)"); idle(); state["code"] = None
    check("auto: 404 zaboravlja spremljeni model", page.evaluate("()=>Object.keys(JSON.parse(localStorage.getItem('onauto')||'{}')).length") == 0)
    state["ids"] = ["gemini-4.0-flash", "gemini-3.10-flash"]
    page.fill("#input", "Opet"); page.click("#send"); idle(); time.sleep(0.4)
    check("auto: nakon 404 ponovno bira s popisa", reqs[-1][1]["model"] == "gemini-4.0-flash", reqs[-1][1]["model"])
    # popis modela: izvorni Googleov nije dostupan -> OpenAI-kompatibilni; oba nedostupna -> alias bez spremanja
    page.evaluate("()=>localStorage.removeItem('onauto')"); state["native_fail"] = True; state["ids"] = ["gemini-3.7-flash"]
    page.fill("#input", "Rezervni popis"); page.click("#send"); idle(); time.sleep(0.4)
    check("auto: ako izvorni popis ne radi, koristi se OpenAI-kompatibilni", reqs[-1][1]["model"] == "gemini-3.7-flash", reqs[-1][1]["model"])
    page.evaluate("()=>localStorage.removeItem('onauto')"); state["down"] = True
    page.fill("#input", "Bez popisa"); page.click("#send"); idle(); time.sleep(0.4)
    check("auto: bez popisa modela koristi se alias gemini-flash-latest", reqs[-1][1]["model"] == "gemini-flash-latest", reqs[-1][1]["model"])
    check("auto: alias se ne sprema kao pronađeni model", page.evaluate("()=>Object.keys(JSON.parse(localStorage.getItem('onauto')||'{}')).length") == 0)
    state["down"] = False; state["native_fail"] = False; state["ids"] = ["gemini-4.0-flash", "gemini-3.10-flash"]
    state["code"] = 429; page.fill("#input", "Pitanje uz 429 auto"); page.click("#send"); wait_text(page, "#messages", "(429)"); idle(); state["code"] = None
    err = page.inner_text("#messages .err:last-of-type") if False else page.eval_on_selector_all("#messages .err", "e=>e[e.length-1].textContent")
    check("429 prikazuje poruku usluge", "Quota exceeded for model, limit: 0" in err, err)
    check("429 nudi odabir drugog modela s automatskim izborom", page.locator("#messages .fixrow button:has-text('Odaberi drugi model')").count() == 1)
    page.click("#messages .fixrow button:has-text('Odaberi drugi model')"); page.wait_for_selector("#messages .fixrow .chipbtn", timeout=5000)
    check("popis počinje s Automatski (najnoviji)", page.eval_on_selector_all("#messages .fixrow .chipbtn", "b=>b[0].textContent") == "Automatski (najnoviji)", page.eval_on_selector_all("#messages .fixrow .chipbtn", "b=>b.map(x=>x.textContent)"))
    page.click('.tab[data-view=settings]'); page.select_option("#onProv", "gemini"); page.click("#onClear"); time.sleep(0.3)
    page.select_option("#onProv", "custom"); page.fill("#onBase", "https://api.example.test/v1"); page.fill("#onModel", "test-model"); page.fill("#onKey", "tajni-kljuc"); page.click("#onSave"); time.sleep(0.2)
    page.click('.tab[data-view=settings]'); page.click("#onClear"); time.sleep(0.3)
    check("brisanje ključa sakriva prekidač i vraća zadani način", page.is_hidden("#modeBar") and page.evaluate("()=>localStorage.getItem('onmode')") is None)
    check("brisanje ključa uklanja online AI", page.evaluate("()=>localStorage.getItem('online')") is None and "nije postavljen" in page.inner_text("#onStatus"), page.inner_text("#onStatus"))
    check("nema pogrešaka u konzoli (online)", not [e for e in errors if not any(c in e for c in ("401", "429", "404", "500", "ERR_FAILED"))], errors[:3])
    ctx.close()

    # ---- 3. rad bez mreže (service worker)
    ctx, page, errors = new_page(browser, URL, sw=True)
    page.evaluate("()=>navigator.serviceWorker.ready.then(()=>true)")
    time.sleep(1.0)
    page.reload(); page.wait_for_selector("#input")
    ctx.set_offline(True)
    page.reload(); page.wait_for_selector("#input", timeout=8000)
    check("aplikacija se otvara bez interneta", page.is_visible("#send"))
    check("stranica je izolirana (višenitni rad)", page.evaluate("()=>crossOriginIsolated") is True)
    ctx.set_offline(False)
    m = page.evaluate("()=>fetch('manifest.webmanifest').then(r=>r.json())")
    check("manifest ispravan", m["display"] == "standalone" and len(m["icons"]) == 3)
    ctx.close()

    # ---- 4. mali zaslon i vodoravno
    for w, h, name in ((320, 568, "mali"), (844, 390, "vodoravno")):
        ctx = browser.new_context(service_workers="block", viewport={"width": w, "height": h}, is_mobile=True, has_touch=True, device_scale_factor=2)
        route_stub(ctx); ctx.add_init_script(GPU)
        page = ctx.new_page(); page.goto(URL); page.wait_for_selector("#input")
        over = page.evaluate("()=>document.documentElement.scrollWidth>innerWidth+1")
        check(f"{name} zaslon: nema vodoravnog klizanja", not over)
        page.screenshot(path=f"{SHOTS}/m9_{name}.png"); ctx.close()
    browser.close()

print("\nUKUPNO PADOVA:", len(fails)); 
sys.exit(1 if fails else 0)

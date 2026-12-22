"""Pokretanje: python3 tests/test_v2.py  (playwright, pillow, chromium, npm za pdf.js)
Test aplikacije V2 s lažnim uslugama (Gemini i OpenAI-kompatibilna); ništa ne ide na internet."""
import base64, functools, glob, http.server, json, os, shutil, socketserver, subprocess, sys, tarfile, tempfile, threading, time
from playwright.sync_api import sync_playwright

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ROOT = tempfile.mkdtemp(prefix="v2_web_")
shutil.copytree(os.path.join(REPO, "web"), ROOT, dirs_exist_ok=True)
subprocess.run([sys.executable, os.path.join(REPO, "tools", "gen_icons.py"), os.path.join(ROOT, "v2"), "--v2"], check=True)
pk = tempfile.mkdtemp()
subprocess.run(["npm", "pack", "pdfjs-dist@4.10.38"], cwd=pk, check=True, capture_output=True)
os.makedirs(os.path.join(ROOT, "v2", "vendor"), exist_ok=True)
with tarfile.open(glob.glob(pk + "/*.tgz")[0]) as t:
    for n in ("pdf.min.mjs", "pdf.worker.min.mjs"):
        open(os.path.join(ROOT, "v2", "vendor", n), "wb").write(t.extractfile("package/build/" + n).read())
SHOTS = os.environ.get("SHOTS_DIR", os.path.join(tempfile.gettempdir(), "v2_shots")); os.makedirs(SHOTS, exist_ok=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".js": "text/javascript"}
    def log_message(self, *a): pass
socketserver.ThreadingTCPServer.daemon_threads = True
srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/v2/index.html"

fails, reqs, state = [], [], {"code": None, "quota": True, "busy": 0}
def check(name, ok, info=""):
    print(("OK   " if ok else "PAD  ") + name + ("" if ok else f"  -> {info}"))
    if not ok: fails.append(name)

ANSWER = "**Zagreb** je glavni grad Hrvatske.\n\n- Ima oko 770 tisuća stanovnika.\n- Leži na Savi."
def api(route):
    r = route.request
    cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
    if r.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
    body = r.post_data_json if r.method == "POST" else None
    reqs.append((r.url, body, r.headers))
    if state["code"]: return route.fulfill(status=state["code"], headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Quota exceeded"}}))
    if "/models?" in r.url:
        return route.fulfill(headers=cors, content_type="application/json", body=json.dumps({"models": [{"name": "models/gemini-3.8-flash"}, {"name": "models/gemini-3.10-flash"}, {"name": "models/gemini-3.10-flash-lite"}]}))
    if r.url.endswith("/models"):
        return route.fulfill(headers=cors, content_type="application/json", body=json.dumps({"data": [{"id": "model-a"}, {"id": "model-b"}]}))
    if "streamGenerateContent" in r.url and state["busy"]:
        state["busy"] -= 1
        return route.fulfill(status=503, headers=cors, content_type="application/json", body=json.dumps({"error": {"code": 503, "message": "This model is currently experiencing high demand."}}))
    if "streamGenerateContent" in r.url and "banana" in r.url:
        if state["quota"]:
            return route.fulfill(status=429, headers=cors, content_type="application/json", body=json.dumps({"error": {"code": 429, "message": "You exceeded your current quota. For more information on this error, head to: https://x.test", "details": ["x" * 4000]}}, indent=2))
        px = base64.b64encode(PNG).decode()
        chunks = [{"candidates": [{"content": {"parts": [{"inlineData": {"mimeType": "image/png", "data": px}}]}, "finishReason": "STOP"}]}]
    elif "streamGenerateContent" in r.url:
        chunks = [{"candidates": [{"content": {"parts": [{"text": "skriveno", "thought": True}, {"text": ANSWER[:30]}]}}]}, {"candidates": [{"content": {"parts": [{"text": ANSWER[30:]}]}, "finishReason": "STOP",
                  **({"groundingMetadata": {"groundingChunks": [{"web": {"uri": "https://example.test/a", "title": "example.test"}}, {"web": {"uri": "javascript:alert(1)", "title": "loše"}}], "searchEntryPoint": {"renderedContent": "<b>Zagreb stanovnici</b>"}}} if body.get("tools") else {})}]}]
    else:
        chunks = [{"choices": [{"delta": {"content": ANSWER}}]}]
    route.fulfill(headers=cors, content_type="text/event-stream", body="".join("data: " + json.dumps(c) + "\r\n\r\n" for c in chunks) + "data: [DONE]\n\n")

def pdf_bytes(text):
    objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
            None, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    s = f"BT /F1 14 Tf 20 200 Td ({text}) Tj ET"; objs[3] = f"<</Length {len(s)}>>stream\n{s}\nendstream"
    out, off = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1): off.append(len(out)); out += f"{i} 0 obj{o}endobj\n"
    x = len(out)
    out += f"xref\n0 {len(objs)+1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in off) + f"trailer<</Size {len(objs)+1}/Root 1 0 R>>\nstartxref\n{x}\n%%EOF"
    return out.encode()

from PIL import Image
import io
buf = io.BytesIO(); Image.new("RGB", (2400, 1200), (40, 120, 200)).save(buf, "PNG"); PNG = buf.getvalue()

with sync_playwright() as p:
    exe = glob.glob("/opt/pw-browsers/chromium-*/chrome-linux/chrome")
    browser = p.chromium.launch(**({"executable_path": exe[0]} if exe else {}))
    def new_page(sw=False, scheme="light", w=390, h=800, init=None):
        ctx = browser.new_context(service_workers="allow" if sw else "block", viewport={"width": w, "height": h}, is_mobile=True, has_touch=True, device_scale_factor=2, color_scheme=scheme, locale="hr-HR")
        ctx.route(lambda u: u.startswith("https://"), api)
        if init: ctx.add_init_script(init)
        page = ctx.new_page(); errors = []
        page.on("pageerror", lambda e: errors.append(str(e))); page.on("dialog", lambda d: d.accept())
        page.goto(URL); page.wait_for_selector("#input")
        return ctx, page, errors
    def idle(page): time.sleep(0.15); page.wait_for_function("()=>document.querySelector('#sendBtn').getAttribute('aria-label')==='Pošalji'"); time.sleep(0.25)
    def settle(): time.sleep(0.35)
    def say(page, t): page.fill("#input", t); page.click("#sendBtn"); idle(page)
    last = lambda: reqs[-1]

    ctx, page, errors = new_page()
    check("bez ključa nudi dodavanje ključa", page.is_visible("#setupBtn"))
    page.click("#setupBtn"); settle(); page.screenshot(path=f"{SHOTS}/1_postavke.png")
    page.fill("#gKey", "g-tajni"); page.click("#saveBtn"); settle()
    check("nakon spremanja ključa nudi prijedloge", page.is_visible("#chips") and page.is_hidden("#setup"))
    page.screenshot(path=f"{SHOTS}/2_pocetak.png")
    say(page, "Koji je glavni grad?")
    url, body, head = last()
    check("auto bira najnoviji flash", "models/gemini-3.10-flash:streamGenerateContent" in url, url)
    check("ključ ide u zaglavlju, ne u adresi", head.get("x-goog-api-key") == "g-tajni" and "g-tajni" not in url)
    check("bez pretrage nema alata", "tools" not in body)
    t = page.inner_text("#messages")
    check("odgovor prikazan, razmišljanje skriveno", "Leži na Savi" in t and "skriveno" not in t, t)
    page.click("#searchBtn"); say(page, "A koliko stanovnika?")
    url, body, _ = last()
    check("pretraga šalje google_search", body["tools"] == [{"google_search": {}}])
    check("povijest se šalje s ulogama", [c["role"] for c in body["contents"]] == ["user", "model", "user"])
    check("izvori: samo http poveznice", page.locator(".sources a").count() == 1)
    check("Googleovi prijedlozi pretrage prikazani", page.locator("iframe.suggest").count() == 1)
    page.screenshot(path=f"{SHOTS}/3_razgovor.png")
    page.click("#searchBtn")
    page.set_input_files("#fImage", {"name": "slika.png", "mimeType": "image/png", "buffer": PNG})
    page.set_input_files("#fDoc", {"name": "ugovor.pdf", "mimeType": "application/pdf", "buffer": pdf_bytes("Tajna rijec je kruska")})
    page.wait_for_function("()=>document.querySelectorAll('#pending .file').length===2")
    page.screenshot(path=f"{SHOTS}/4_privici.png")
    say(page, "Što je na slici i u dokumentu?")
    parts = last()[1]["contents"][-1]["parts"]
    check("Gemini prima sliku i PDF", [x.get("inlineData", {}).get("mimeType") for x in parts[:2]] == ["image/jpeg", "application/pdf"], str(parts)[:300])
    import base64
    w = Image.open(io.BytesIO(base64.b64decode(parts[0]["inlineData"]["data"]))).size
    check("slika je smanjena na 1600 px", w == (1600, 800), w)
    page.click("#messages .msg.bot:last-child button[aria-label='Ponovi odgovor']"); idle(page)
    check("ponavljanje ne udvostručuje poruke", page.locator("#messages .msg").count() == 6)
    state["code"] = 429; say(page, "greška"); state["code"] = None
    check("429 prikazuje poruku usluge", "429" in page.inner_text(".err") and "Quota exceeded" in page.inner_text(".err"))
    page.click("#modelBtn"); page.wait_for_selector("#modelList .row[data-id='gemini-3.8-flash']"); settle()
    page.screenshot(path=f"{SHOTS}/5_modeli.png")
    page.click("#modelList .row[data-id='gemini-3.8-flash']"); settle()
    check("odabrani model se vidi na vrhu", page.inner_text("#modelName") == "gemini-3.8-flash")
    page.click("#menuBtn"); settle(); page.screenshot(path=f"{SHOTS}/6_ladica.png")
    check("razgovor je u povijesti", page.locator("#chats .chat").count() == 1)
    page.go_back(); settle()
    check("gumb natrag zatvara ploču", page.locator(".panel.open").count() == 0 and "/v2/" in page.url)
    page.reload(); page.wait_for_selector("#input"); settle()
    page.click("#menuBtn"); settle(); page.click("#chats .chat .row"); settle()
    check("razgovor i privici prežive ponovno otvaranje", page.locator("#messages .msg").count() == 8 and page.locator("#messages .msg.user img").count() == 1)
    page.click("#newBtn")

    # druga usluga
    page.click("#menuBtn"); settle(); page.click("#settingsBtn"); settle()
    page.click(".presets button[data-name=Groq]"); page.fill("#oKey", "o-tajni"); page.click("#saveBtn"); settle()
    page.click("#modelBtn"); settle(); page.click("#serviceSeg button[data-id=other]"); page.wait_for_selector("#modelList .row[data-id=model-a]")
    page.click("#modelList .row[data-id=model-a]"); settle()
    page.set_input_files("#fImage", {"name": "slika.png", "mimeType": "image/png", "buffer": PNG})
    page.set_input_files("#fDoc", {"name": "ugovor.pdf", "mimeType": "application/pdf", "buffer": pdf_bytes("Tajna rijec je kruska")})
    page.wait_for_function("()=>document.querySelectorAll('#pending .file').length===2")
    say(page, "Pročitaj")
    url, body, head = last()
    content = body["messages"][-1]["content"]
    check("druga usluga: adresa i ključ", url == "https://api.groq.com/openai/v1/chat/completions" and head.get("authorization") == "Bearer o-tajni", url)
    check("druga usluga: tekst PDF-a i slika", "kruska" in content[0]["text"] and content[1]["image_url"]["url"].startswith("data:image/jpeg;base64,"), str(content)[:200])
    page.click("#searchBtn"); settle()
    check("pretraga nije dostupna bez Geminija", "samo s Google Geminijem" in page.inner_text("#toast"))
    page.click("#menuBtn"); settle(); page.click("#settingsBtn"); settle()
    page.click(".presets button[data-name=OpenRouter]"); page.click("#saveBtn")
    check("stari ključ ne ide na novu adresu", page.evaluate("()=>JSON.parse(localStorage.v2).other.base") == "https://api.groq.com/openai/v1")
    page.click("#themeSeg button[data-theme=dark]")
    check("tamna tema", page.evaluate("()=>document.documentElement.dataset.theme") == "dark")
    page.go_back(); settle(); page.screenshot(path=f"{SHOTS}/7_tamna.png")
    errors = [e for e in errors if "context is sandboxed" not in e]   # Playwright blokada SW-a u izoliranom okviru
    check("nema pogrešaka u konzoli", not errors, errors); ctx.close()

    # model za slike
    ctx, page, errors = new_page()
    page.click("#setupBtn"); settle(); page.fill("#gKey", "g-tajni"); page.click("#saveBtn"); settle()
    page.click("#searchBtn")
    page.click("#modelBtn"); settle(); page.fill("#modelFind", "gemini-nano-banana-3"); page.click("#modelList .row[data-id='gemini-nano-banana-3']"); settle()
    say(page, "Napravi sliku jezera")
    e = page.inner_text(".err")
    check("kvota za slike: razumljiva poruka bez sirovog JSON-a", "nemaju besplatnu kvotu" in e and "{" not in e and "exceeded" not in e, e)
    state["quota"] = False
    say(page, "Probaj ponovno")
    check("napravljena slika se prikazuje i može spremiti", page.locator(".made img").count() == 1 and page.locator(".made a[download]").count() == 1)
    say(page, "Neka bude noć")
    body = last()[1]
    check("zadnja slika ide uz novu poruku na doradu", "inlineData" in body["contents"][-1]["parts"][0] and all("inlineData" not in x for c in body["contents"] if c["role"] == "model" for x in c["parts"]))
    check("model za slike ne dobiva pretragu", "tools" not in body)
    page.screenshot(path=f"{SHOTS}/9_slika.png")
    page.reload(); page.wait_for_selector("#input"); settle()
    page.click("#menuBtn"); settle(); page.click("#chats .chat .row"); settle()
    check("slika preživi ponovno otvaranje", page.locator(".made img").count() == 2); ctx.close()

    # preopterećen model (503)
    ctx, page, errors = new_page()
    page.click("#setupBtn"); settle(); page.fill("#gKey", "g-tajni"); page.click("#saveBtn"); settle()
    def busy(n, text):
        state["busy"] = n; before = len(reqs); page.fill("#input", text); page.click("#sendBtn")
        time.sleep(0.3); page.wait_for_function("()=>document.querySelector('#sendBtn').getAttribute('aria-label')==='Pošalji'", timeout=20000); time.sleep(0.3)
        state["busy"] = 0
        return [u.split("models/")[1].split(":")[0] for u, *_ in reqs[before:] if "streamGenerate" in u]
    used = busy(1, "jedan")
    check("503: isti model se pokuša ponovno", used == ["gemini-3.10-flash"] * 2 and page.locator(".err").count() == 0 and page.locator(".msg.bot .note").count() == 0, used)
    used = busy(2, "dva")
    check("503: zatim zamjenski model, uz napomenu", used[-1] == "gemini-3.10-flash-lite" and "preopterećen" in page.inner_text(".msg.bot:last-child .note"), used)
    used = busy(9, "tri")
    check("503: ako ništa ne radi, poruka na hrvatskom", len(used) == 4 and "preopterećen (503)" in page.inner_text(".err") and "demand" not in page.inner_text(".err"), used)
    state["busy"] = 9; page.fill("#input", "stop"); page.click("#sendBtn"); time.sleep(0.6); page.click("#sendBtn"); time.sleep(0.5); state["busy"] = 0
    check("503: čekanje se može zaustaviti", page.inner_text(".msg.bot:last-child .note") == "Zaustavljeno."); ctx.close()

    # uvoz ključeva iz prve verzije
    old = {"active": "gemini", "list": {"gemini": {"prov": "gemini", "key": "stari-g", "base": "x", "model": "auto"}}}
    ctx, page, errors = new_page(init=f"localStorage.getItem('onlines')||localStorage.setItem('onlines', JSON.stringify({json.dumps(old)}))", w=320, h=600, scheme="dark")
    check("ključ iz V1 je preuzet", page.is_hidden("#setup") and page.inner_text("#modelName") == "Gemini")
    check("mali zaslon bez vodoravnog klizanja", not page.evaluate("()=>document.documentElement.scrollWidth>innerWidth+1"))
    page.screenshot(path=f"{SHOTS}/8_mali_tamni.png"); ctx.close()

    ctx, page, errors = new_page(sw=True)
    page.evaluate("()=>navigator.serviceWorker.ready.then(()=>true)"); time.sleep(1); page.reload(); page.wait_for_selector("#input")
    ctx.set_offline(True); page.reload(); page.wait_for_selector("#input", timeout=8000); settle()
    check("otvara se bez interneta", page.is_visible("#sendBtn") and not errors, errors); ctx.close()
    browser.close()
print("\nUKUPNO PADOVA:", len(fails))
sys.exit(1 if fails else 0)

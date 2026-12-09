# Bilješke: AI Studio za Android (APK) i telefon

Korisnik piše hrvatski; odgovaraj jednostavnim hrvatskim. Povezano: računalna aplikacija AI Studio (Python + pywebview + Ollama) je zasebna, na korisnikovom računalu
(`D:\Chrome downloads\Nova mapa\qwen2.5_vl_3b_opt_ara_python_win_demo_r2.1\ARA2_Studio\`, bilješke `razvoj\BILJESKE.md`). Ovdje je samo mobilna verzija.

## Što je što
- `web/` – PWA koja pokreće model u Chromeu na telefonu (WebLLM 0.2.89, WebGPU, Web Worker). Razgovori i postavke u localStorage. Nema interneta/online AI/slika/dokumenata.
  - `lib.js` čista logika (cleanMath, repeatedTail, markdown, buildMessages), `app.js` sučelje i model, `llm-worker.js`, `sw.js` (VERSION povećati pri izmjeni), `themes.css` + `style.css`, `index.html`, `manifest.webmanifest`.
  - `web-llm.js`, `LICENSE-web-llm.txt` i ikone NISU u repozitoriju: izgradnja ih preuzima iz npm-a (`npm pack @mlc-ai/web-llm@0.2.89`, `package/lib/index.js`) i crta (`tools/gen_icons.py`).
- `android/` – Gradle projekt: Trusted Web Activity (androidbrowserhelper 2.5.0) koji otvara https://zeljavw.github.io/ai-studio-mobilni/ . AGP 8.5.2, Gradle 8.9, JDK 17, compileSdk 34, paket `hr.aistudio.mobilni`.
- `.github/workflows/build.yml` – na svaki push na `main`: posao `stranica` (GitHub Pages, izvor "GitHub Actions") i posao `apk` (assembleDebug → izdanje `apk-najnoviji` s `AI_Studio.apk`).
- `tests/test_mobilni.py` – Playwright test s lažnom bibliotekom i lažnim WebGPU-om (36 provjera); snimke zaslona u `$SHOTS_DIR` ili /tmp/mobilni_shots.

## Važno za izmjene
- Većina izmjena je samo u `web/` i ne traži novi APK: APK samo otvara stranicu, pa se aplikacija osvježi nakon izgradnje stranice (korisnik zatvori i ponovno otvori aplikaciju).
- Novi APK treba samo ako se mijenja `android/` (naziv, ikona, adresa). Probni (debug) ključ je svaki put nov, pa se stari APK mora deinstalirati prije instalacije novog. Razgovori i model su u Chromeu i ostaju.
- APK je potpisan probnim ključem (ne za Google Play). Digital Asset Links nisu postavljeni, pa Chrome može prikazati traku s adresom.
- Izdanje `apk-najnoviji` briše se i ponovno stvara pri svakoj izgradnji.

## Kako raditi (alati i ograničenja)
- GitHub MCP alati (`mcp__github__*`) imaju samo čitanje: svaki upis daje 403. Upis ide ovako: `add_repo` (owner zeljavw, repo ai-studio-mobilni, access push), `find . -maxdepth 1 -name '*:*'`, `git clone --depth 1`, izmjena, `git push origin HEAD:main`, pa `register_repo_root`.
- Zapisi izgradnje (Actions) nisu dostupni iz radnog prostora. Uspjeh APK-a se vidi po oznaci: `git ls-remote --tags origin` mora pokazati `refs/tags/apk-najnoviji` na SHA zadnjeg commita (izgradnja traje oko 1 do 3 minute). Ako ne, zamoli korisnika: github.com/zeljavw/ai-studio-mobilni/actions → zadnje pokretanje → posao koji je crven → korak s križićem → snimka zaslona.
- APK se može preuzeti za provjeru: `curl -L https://github.com/zeljavw/ai-studio-mobilni/releases/download/apk-najnoviji/AI_Studio.apk` (radi iz radnog prostora). Stranica zeljavw.github.io nije dostupna iz radnog prostora (proxy).
- Nikad ne gurati web-llm.js (6,8 MB) niti ikone ručno; to radi izgradnja.
- Test lokalno: `pip install playwright pillow`, pa `python3 tests/test_mobilni.py` (u radnom prostoru je Chromium u /opt/pw-browsers).

## Povijest odluka
- Model na telefonu bez računala (korisnikov izbor). APK se nije mogao graditi u radnom prostoru (Android SDK/Maven blokirani), pa se gradi na GitHub Actions.
- setup-android@v3 je padao ("Failed to find package 'tools'"): zamijenjen ručnim sdkmanager korakom na runneru.

## Pronađeno na pravom telefonu (prvi pokušaj korisnika)
- APK se instalira i otvara, model gemma-2-2b se učita (zelena točka), ali prvi odgovor pada s: `AbortError: Failed to execute 'mapAsync' on 'GPUBuffer': Buffer was unmapped before mapping was resolved.`
- Uzrok nije utvrđen (sumnja: grafički procesor/radnja prekinuta ili nedostatak GPU memorije). Dodano: samooporavak (nova radnja + ponovno učitavanje iz predmemorije, upit se ponavlja jednom), razumljiva poruka s tehničkim podatkom, podaci o grafici u Postavkama (Grafika, najveći međuspremnik). Test: `generateSafe` u `tests/test_mobilni.py`.
- Drugi pokušaj istog telefona: nakon pada slijedi `ModelNotLoadedError` (model nestao iz GPU memorije dok je chip bio zelen). Dodano: ModelNotLoaded/DeviceLost tretiraju se kao GPU greška (oporavak), `llm-worker.js` hvata `device.lost` i `uncapturederror` i šalje razlog kanalom `BroadcastChannel("ai-studio-gpu")` (prikazuje se kao "Grafika javlja: ..."), te "Kompatibilni način" u Postavkama (prisilno q4f32 varijante umjesto q4f16; drugi oblik modela, posebno preuzimanje).
- Treći pokušaj (Samsung Galaxy S26 Ultra, dakle nije slab telefon): greška `AbortError ... mapAsync ... A valid external Instance reference no longer exists`, a na ekranu sirova poruka bez savjeta iz nove verzije = telefon je vrlo vjerojatno pokretao STARU verziju iz predmemorije. GitHub Pages šalje max-age=600, a sw.js je dohvaćao s HTTP predmemorijom. Popravak: sw.js koristi `cache:"reload"` pri instalaciji i `cache:"no-cache"` pri dohvatu; Postavke prikazuju "Verzija aplikacije" (APP_VERSION u app.js; POVEĆAJ je uz VERSION u sw.js pri svakoj izmjeni da se vidi što radi). Nova stara-verzija se zamjenjuje tek pri sljedećem otvaranju (otvori, pričekaj, zatvori, otvori).
- Dodan način rada "glavna nit" (`CreateMLCEngine` umjesto `CreateWebWorkerMLCEngine`), jer greška "external Instance" upućuje na probleme WebGPU-a u radniku. Oporavak od GPU greške automatski prebacuje radnik <-> glavna nit i pamti ('mainthread' u localStorage); ako ne uspije, vraća stari način. `gpu-diag.js` dijele stranica i radnik.
- Pravi uzrok (v4 na Samsung Galaxy S26 Ultra): `lost: unknown: vkQueueSubmit failed with VK_ERROR_DEVICE_LOST (dawn/native/vulkan)`, Grafika: `qualcomm adreno-8xx`. Dakle upravljački program/GPU se SRUŠIO tijekom prvog računanja (nije memorija, nije radnik/predmemorija). Sumnja: f16 shaderi na Adreno 8xx ili specifičnost Gemme 2 (soft-capping/sliding window). Pokusi (redom): (1) drugi model (Llama 3.2 1B, Qwen3 1.7B) s f16: ako radi, problem je samo Gemma; (2) "Kompatibilni način" = q4f32 varijante (posebno preuzimanje). Napomena: `prefill_chunk_size` NIJE moguće mijenjati iz aplikacije (WebLLM 0.2.89 čita ga iz metapodataka prevedene biblioteke), pa ne obećavati "male blokove".
- Verzija 5 (APP_VERSION "5", sw VERSION `ai-studio-mobilni-5`, `?v=5` na app.js/style.css/themes.css/lib.js/gpu-diag.js/llm-worker.js; kod svake izmjene POVEĆAJ sve zajedno i `<meta name="app-version">` u index.html): (a) telefon je i dalje vrtio staru stranicu jer TWA nastavlja već učitanu stranicu bez ponovnog učitavanja; sada app.js pri pokretanju i povratku u prvi plan dohvaća `index.html?check=1` (no-store), usporedi meta app-version i sam se osvježi (`refreshApp`: odjavi service worker, obriše samo predmemorije `ai-studio-mobilni-*`, `location.replace(?v=vrijeme)`; razgovori i model ostaju); jedan pokušaj po verziji (sessionStorage), a ne osvježava dok model radi. Postavke imaju gumb "Osvježi aplikaciju". (b) Gumb "Provjera grafike": računski shader f32 i f16 bez modela (zajednička memorija, 20 poziva, provjera rezultata); pokazuje je li pad u grafici telefona ili u modelu. (c) `gpuLog` čuva prvih 6 javljanja grafike (prvi je pravi uzrok); kod `lost` se NE radi automatsko ponavljanje (pad upravljačkog programa), model se označi neučitanim. Prvi put korisnik mora potpuno zatvoriti aplikaciju i otvoriti je ponovno (ili otvoriti https://zeljavw.github.io/ai-studio-mobilni/?v=5 u Chromeu) jer stara verzija nema ovaj mehanizam.
- Nalaz s v5 (S26 Ultra, Kompatibilni način UKLJUČEN = f32): "Provjera grafike" f32 u redu (238 ms), ali Gemma-2-2b (f32) i dalje pada s VK_ERROR_DEVICE_LOST pri prvom odgovoru. Dakle problem NIJE f16; običan računski shader radi, a pada tek model (veliki/dugi pozivi, memorija ili jezgre specifične za Gemmu 2). f16 test u v5 bio je pogrešan (adapter se potroši prvim requestDevice) pa je u v6 svaki pokus s novim adapterom, plus testovi "memorija 1,5 GB" i "dugo računanje" (6 x 4096 grupa, sumnja na watchdog/dugi poziv). Sljedeće: Llama 3.2 1B i Qwen3 1.7B (f16 i f32), pa ovisno o ishodu drugi put/izbor modela.
- Ako se greška ponavlja: pitati korisnika za model telefona, točan tekst greške i "Grafika" iz Postavki; isprobati "Štedi memoriju" (-1k varijanta, manji kontekst) i manje modele (Qwen3 1.7B, Llama 3.2 1B).

## Nije provjereno
- Pokretanje APK-a i stvarno učitavanje/brzina modela na pravom telefonu (WebGPU, memorija), instalacija na početni zaslon.
- Prijenos razgovora s računala nije moguć (nema sinkronizacije).

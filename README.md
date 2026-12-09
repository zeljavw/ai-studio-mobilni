# AI Studio za telefon

Lokalni AI koji radi na samom telefonu (Chrome, WebGPU, WebLLM). Razgovori ostaju na uređaju.

- `web/` – web aplikacija (PWA). Objavljuje se na GitHub Pages: https://zeljavw.github.io/ai-studio-mobilni/
- `android/` – omotač (Trusted Web Activity) koji otvara tu stranicu kao Android aplikaciju.
- `tools/gen_icons.py` – crta ikone tijekom izgradnje.
- `.github/workflows/build.yml` – objavljuje stranicu i sastavlja APK.

APK se nalazi u odjeljku **Releases** (objava `apk-najnoviji`).

Biblioteka za model (WebLLM, Apache 2.0) preuzima se iz npm paketa tijekom izgradnje.

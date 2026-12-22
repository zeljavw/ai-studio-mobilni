// Pozivi vanjskim uslugama (bez DOM-a): Google Gemini (izvorni API) i bilo koja OpenAI-kompatibilna usluga.
export const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
export const MAX_INLINE = 15 * 1024 * 1024;   // ukupno base64 znakova privitaka po zahtjevu
const HISTORY_CHARS = 200000;

/** Od najnovije poruke unatrag: tekst i privici dok stanu u ograničenja. Prva poruka je uvijek korisnikova. */
export function trimHistory(messages) {
  let chars = 0, bytes = 0; const out = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    chars += m.text.length + (m.files || []).reduce((a, f) => a + (f.text || "").length, 0);
    if (out.length && chars > HISTORY_CHARS) break;
    const files = (m.files || []).map(f => {
      if (!f.data) return f;
      bytes += f.data.length;
      return bytes > MAX_INLINE && out.length ? { name: f.name, kind: "text", text: "(privitak više nije priložen)" } : f;
    });
    out.unshift({ ...m, files });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}
export const isImageModel = id => /image|banana/i.test(id);
const docText = f => `Sadržaj dokumenta „${f.name}“:\n${f.text}`;

export function geminiBody(messages, system, search, images) {
  const history = trimHistory(messages);
  // Zadnju napravljenu sliku šaljemo uz novu poruku (kao korisnikov privitak), da je model može doraditi.
  const last = history.at(-1), before = history.at(-2);
  if (images && last && before?.images?.length) history[history.length - 1] = { ...last, files: [...before.images.map(i => ({ mime: i.mime, data: i.data })), ...(last.files || [])] };
  const contents = history.map(m => ({
    role: m.role === "user" ? "user" : "model",
    parts: [
      ...(m.files || []).map(f => f.data ? { inlineData: { mimeType: f.mime, data: f.data } } : { text: docText(f) }),
      ...(m.text ? [{ text: m.text }] : m.images?.length ? [{ text: "(napravljena slika)" }] : []),
    ],
  }));
  return { systemInstruction: { parts: [{ text: system }] }, contents, ...(search ? { tools: [{ google_search: {} }] } : {}) };
}

export function openaiMessages(messages, system) {
  return [{ role: "system", content: system }, ...trimHistory(messages).map(m => {
    if (m.role !== "user") return { role: "assistant", content: m.text };
    const files = m.files || [];
    const text = [...files.filter(f => !(f.data && f.mime.startsWith("image/"))).map(f => docText({ name: f.name, text: f.text || "(sadržaj nije dostupan ovoj usluzi)" })), m.text].filter(Boolean).join("\n\n");
    const images = files.filter(f => f.data && f.mime.startsWith("image/"));
    if (!images.length) return { role: "user", content: text };
    return { role: "user", content: [{ type: "text", text: text || "Opiši sliku." }, ...images.map(f => ({ type: "image_url", image_url: { url: `data:${f.mime};base64,${f.data}` } }))] };
  })];
}

export class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }

async function fail(res, model = "") {
  let t = ""; try { t = await res.text(); } catch { /* ništa */ }
  let detail = t; try { let j = JSON.parse(t); if (Array.isArray(j)) j = j[0]; detail = j?.error?.message || j?.message || t; } catch { /* nije JSON */ }
  detail = String(detail).split("For more information")[0].replace(/\s+/g, " ").trim().slice(0, 260);
  const s = res.status;
  if (s === 429 && isImageModel(model)) return new ApiError("Model za slike nije dostupan s vašim ključem (429). Modeli za slike nemaju besplatnu kvotu: za njih treba uključiti naplatu u Google AI Studiju. Besplatno slike možete raditi u aplikaciji Gemini. Za običan razgovor dodirnite naziv modela na vrhu i odaberite „Automatski“.", s);
  const head = s === 401 || s === 403 ? "Usluga nije prihvatila ključ" : s === 404 ? "Usluga ne poznaje model ili adresu" : s === 429 ? "Dosegnuto je ograničenje zahtjeva ili potrošnje" : s === 413 ? "Privitak je prevelik" : "Usluga javlja grešku";
  if (s === 503) return new ApiError("Model je trenutačno preopterećen (503). To obično brzo prođe: pokušajte ponovno za minutu ili odaberite drugi model.", s);
  return new ApiError(`${head} (${s}).${detail ? " " + detail : ""}`, s);
}
async function call(url, init) {
  try { return await fetch(url, init); }
  catch (e) {
    if (e?.name === "AbortError") throw e;
    let host = url; try { host = new URL(url).host; } catch { /* ništa */ }
    throw new ApiError(`Nema veze s uslugom ${host} (ili usluga ne dopušta pozive iz preglednika). ${String(e?.message || e).slice(0, 80)}`, 0);
  }
}
async function* sse(res) {
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    buf += done ? "\n" : dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try { yield JSON.parse(data); } catch { /* nepotpun redak */ }
    }
    if (done) return;
  }
}

/** Vraća {text, sources:[{title,url}], suggestions: HTML Googleovih prijedloga pretrage, note}. onText dobiva sav dosadašnji tekst. */
export async function ask({ service, model, messages, system, search, signal, onText }) {
  const out = { text: "", images: [], sources: [], suggestions: "", note: "" };
  if (service.type === "gemini") {
    const res = await call(`${GEMINI}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, { method: "POST", signal, headers: { "Content-Type": "application/json", "x-goog-api-key": service.key }, body: JSON.stringify(geminiBody(messages, system, search && !isImageModel(model), isImageModel(model))) });
    if (!res.ok) throw await fail(res, model);
    let reason = "";
    for await (const o of sse(res)) {
      if (o.error) throw new ApiError(o.error.message || "Greška usluge.", o.error.code);
      if (o.promptFeedback?.blockReason) reason = o.promptFeedback.blockReason;
      const c = o.candidates?.[0]; if (!c) continue;
      const parts = (c.content?.parts || []).filter(p => !p.thought);
      for (const p of parts) if (p.inlineData?.mimeType?.startsWith("image/")) out.images.push({ mime: p.inlineData.mimeType, data: p.inlineData.data });
      const piece = parts.map(p => p.text || "").join("");
      if (piece) { out.text += piece; onText(out.text); }
      if (c.finishReason && c.finishReason !== "STOP") reason = c.finishReason;
      const g = c.groundingMetadata;
      if (g) {
        for (const ch of g.groundingChunks || []) if (/^https?:\/\//.test(ch.web?.uri || "") && !out.sources.some(s => s.url === ch.web.uri)) out.sources.push({ url: ch.web.uri, title: ch.web.title || ch.web.uri });
        if (g.searchEntryPoint?.renderedContent) out.suggestions = g.searchEntryPoint.renderedContent;
      }
    }
    if (!out.text && !out.images.length) throw new ApiError("Usluga nije dala odgovor" + (reason ? ` (razlog: ${reason}).` : "."));
    if (reason === "MAX_TOKENS") out.note = "Odgovor je prekinut jer je dosegnuta najveća duljina.";
  } else {
    const res = await call(`${service.base}/chat/completions`, { method: "POST", signal, headers: { "Content-Type": "application/json", Authorization: "Bearer " + service.key }, body: JSON.stringify({ model, messages: openaiMessages(messages, system), stream: true }) });
    if (!res.ok) throw await fail(res);
    for await (const o of sse(res)) {
      if (o.error) throw new ApiError(o.error.message || "Greška usluge.", o.error.code);
      const piece = o.choices?.[0]?.delta?.content || "";
      if (piece) { out.text += piece; onText(out.text); }
    }
    if (!out.text) throw new ApiError("Usluga nije dala odgovor.");
  }
  return out;
}

const pause = (ms, signal) => new Promise((ok, no) => {
  const stop = () => { clearTimeout(timer); no(new DOMException("Zaustavljeno", "AbortError")); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); ok(); }, ms);
  if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
});
/** Kao ask, ali kod preopterećene usluge (5xx) pokuša isti model još jednom, pa zamjenske modele iz fallbacks(). Vraća i model koji je odgovorio. */
export async function askSteady(options, fallbacks, onRetry) {
  const queue = [options.model, options.model];
  let busy;
  for (let i = 0; i < queue.length; i++) {
    if (i) { onRetry(queue[i]); await pause(1500, options.signal); }
    let started = false;
    try { return { ...(await ask({ ...options, model: queue[i], onText: t => { started = true; options.onText(t); } })), model: queue[i] }; }
    catch (e) {
      const overloaded = [500, 502, 503, 504].includes(e.status);
      // zamjenski model bez kvote ili ukinut ne smije sakriti pravi razlog
      if (started || !(overloaded || (i > 1 && [404, 429].includes(e.status)))) throw e;
      if (overloaded) busy = e;
    }
    if (i === 1) queue.push(...await fallbacks().catch(() => []));
  }
  throw busy;
}

export async function listModels(service) {
  const g = service.type === "gemini";
  const res = await call(g ? `${GEMINI}/models?pageSize=1000` : `${service.base}/models`, { headers: g ? { "x-goog-api-key": service.key } : { Authorization: "Bearer " + service.key } });
  if (!res.ok) throw await fail(res);
  const j = await res.json();
  const ids = g ? (j.models || []).filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent")).map(m => m.name) : (j.data || []).map(m => m.id);
  return [...new Set(ids.map(i => String(i || "").replace(/^models\//, "")).filter(Boolean))].sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
}

const ver = id => id.match(/^gemini-([\d.]+)/)[1].split(".").map(Number);
export function pickLatestFlash(ids) {
  return ids.filter(i => /^gemini-[\d.]+-flash(-\d+)?$/i.test(i)).sort((a, b) => {
    const x = ver(a), y = ver(b);
    return (y[0] - x[0]) || ((y[1] || 0) - (x[1] || 0)) || a.length - b.length;
  })[0] || null;
}

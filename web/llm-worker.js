// Radnik koji pokreće model, da sučelje ostane glatko dok model računa.
import { WebWorkerMLCEngineHandler } from "./web-llm.js";

// Dijagnostika: ako grafički procesor prekine rad, razlog se šalje stranici (zasebni kanal, ne miješa se s porukama WebLLM-a).
try {
  const channel = new BroadcastChannel("ai-studio-gpu");
  const report = (kind, text) => { try { channel.postMessage({ kind, text: String(text || "").slice(0, 300) }); } catch { /* ništa */ } };
  const gpu = self.navigator && self.navigator.gpu;
  if (gpu && gpu.requestAdapter) {
    const requestAdapter = gpu.requestAdapter.bind(gpu);
    gpu.requestAdapter = async (...args) => {
      const adapter = await requestAdapter(...args);
      if (adapter && adapter.requestDevice) {
        const requestDevice = adapter.requestDevice.bind(adapter);
        adapter.requestDevice = async (...rest) => {
          const device = await requestDevice(...rest);
          device.lost.then(info => report("lost", (info.reason || "") + ": " + (info.message || "")));
          device.addEventListener("uncapturederror", e => report("error", e.error && e.error.message));
          return device;
        };
      }
      return adapter;
    };
  }
} catch { /* dijagnostika nije bitna za rad */ }

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = msg => handler.onmessage(msg);

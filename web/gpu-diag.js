// Dijagnostika: ako grafički procesor prekine rad, razlog se šalje kanalom "ai-studio-gpu" (ne miješa se s porukama WebLLM-a).
// Učitava se i u radniku i u stranici, prije biblioteke za model.
try {
  const channel = new BroadcastChannel("ai-studio-gpu");
  const report = (kind, text) => { try { channel.postMessage({ kind, text: String(text || "").slice(0, 300) }); } catch { /* ništa */ } };
  const gpu = self.navigator && self.navigator.gpu;
  if (gpu && gpu.requestAdapter && !gpu.__aiStudioPatched) {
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
    try { gpu.__aiStudioPatched = true; } catch { /* ništa */ }
  }
} catch { /* dijagnostika nije bitna za rad */ }
export {};

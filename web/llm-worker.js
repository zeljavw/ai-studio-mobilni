// Radnik koji pokreće model, da sučelje ostane glatko dok model računa.
import "./gpu-diag.js?v=14";
import { WebWorkerMLCEngineHandler } from "./web-llm.js";
const handler = new WebWorkerMLCEngineHandler();
self.onmessage = msg => handler.onmessage(msg);

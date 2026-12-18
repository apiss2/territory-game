import { WasmEngine } from "./engine.js";
import { attachWorker, type WorkerPort } from "./worker-handler.js";

attachWorker(globalThis as unknown as WorkerPort, () =>
  WasmEngine.load(new URL("../pkg/tg_wasm.wasm", import.meta.url).href),
);

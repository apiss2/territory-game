import { WasmEngine } from "./engine.js";
import { attachWorker, type WorkerPort } from "./worker-handler.js";

const wasmUrl = new URL("../pkg/tg_wasm.wasm", import.meta.url).href;
attachWorker(globalThis as unknown as WorkerPort, WasmEngine.load(wasmUrl));

import type { Engine } from "./engine.js";
import { errorMessage } from "./errors.js";
import type { State } from "./state.js";

export type EngineCall = { [M in keyof Engine]: { method: M; args: Parameters<Engine[M]> } }[keyof Engine];
export type WorkerRequest = EngineCall & { id: number };
export type WorkerResponse = { id: number; state: State } | { id: number; error: string };

export interface WorkerPort {
  addEventListener(type: "message", listener: (ev: MessageEvent<WorkerRequest>) => void): void;
  postMessage(msg: WorkerResponse): void;
}

export function attachWorker(port: WorkerPort, loading: Promise<Engine>): void {
  port.addEventListener("message", async ({ data: { id, method, args } }) => {
    try {
      const engine = await loading;
      const state = await (engine[method] as (...args: unknown[]) => Promise<State>).apply(engine, args);
      port.postMessage({ id, state });
    } catch (e) {
      port.postMessage({ id, error: errorMessage(e) });
    }
  });
}

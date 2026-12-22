import type { Engine } from "./engine.js";
import type { State } from "./state.js";

export type WorkerPayload =
  | { op: "newGame"; seed: bigint | number; first: 0 | 1 }
  | { op: "state" }
  | { op: "play"; moveId: number }
  | { op: "cpu"; level: 0 | 1 | 2 };

export type WorkerRequest = WorkerPayload & { id: number };

export type WorkerResponse = { id: number; state: State } | { id: number; error: string };

export interface WorkerPort {
  addEventListener(type: "message", listener: (ev: MessageEvent<WorkerRequest>) => void): void;
  postMessage(msg: WorkerResponse): void;
}

function dispatch(engine: Engine, req: WorkerRequest): Promise<State> {
  switch (req.op) {
    case "newGame":
      return engine.newGame(req.seed, req.first);
    case "state":
      return engine.state();
    case "play":
      return engine.play(req.moveId);
    case "cpu":
      return engine.cpu(req.level);
  }
}

export function attachWorker(port: WorkerPort, loader: () => Promise<Engine>): void {
  const ready = loader();
  port.addEventListener("message", (ev) => {
    const req = ev.data;
    ready
      .then((engine) => dispatch(engine, req))
      .then(
        (state) => port.postMessage({ id: req.id, state }),
        (err) => port.postMessage({ id: req.id, error: err instanceof Error ? err.message : String(err) }),
      );
  });
}

declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}

declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    MATCH: DurableObjectNamespace<import("./match.js").MatchDO>;
    MATCHMAKER: DurableObjectNamespace<import("./matchmaker.js").MatchmakerDO>;
    REGISTRATION_LIMIT: RateLimit;
    TURN_LIMIT_MS: string;
    DISCONNECT_GRACE_MS: string;
  }
}

type Env = Cloudflare.Env;

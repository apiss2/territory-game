import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

const cargoBin = path.join(os.homedir(), ".cargo", "bin");
const env = { ...process.env, PATH: `${cargoBin}${path.delimiter}${process.env.PATH ?? ""}` };

try {
  execFileSync("cargo", ["fmt", "--all", "--", "--check"], { stdio: "inherit", env });
} catch {
  process.exit(1);
}

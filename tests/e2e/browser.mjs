import { createRequire } from "node:module";

const { chromium } = createRequire(new URL("../../server/package.json", import.meta.url))("playwright");
const BROWSER_CLOSE_LIMIT_MS = 3_000;

export async function runInBrowser(check, { cleanUp, describeFailure = () => "" }) {
  const browser = await chromium.launch();
  let exitCode = 0;
  try {
    await check(browser);
  } catch (e) {
    exitCode = 1;
    console.error("FAIL", e, describeFailure());
  } finally {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, BROWSER_CLOSE_LIMIT_MS))]);
    await cleanUp();
  }
  process.exit(exitCode);
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountApp } from "../src/app.js";
import type { Engine } from "../src/engine.js";
import { svgToPng } from "../src/png.js";
import { boardStateOf } from "../src/pvp-view.js";
import { sharePost } from "../src/share-view.js";
import { deviceSharer, type Sharer } from "../src/share.js";
import type { BoardState, State, Winner } from "../src/state.js";
import { CPU_MATCH, Perspective } from "../src/view-model.js";
import { choose, idlePvp, makeRoot, matchState } from "./fixtures.js";

const finalState = (winner: Winner): BoardState => ({
  ...boardStateOf(matchState({ seat: 0 })),
  over: true,
  winner,
  scores: [8, 2.5],
});
const URL_TEXT = "https://game.example";
const PNG = new Blob(["png"], { type: "image/png" });

let images: HTMLImageElement[];
let drawn: unknown[][];
let rendered: Blob | null;

beforeEach(() => {
  [images, drawn, rendered] = [[], [], PNG];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      decode = async () => void images.push(this as unknown as HTMLImageElement);
    },
  );
  const context = { drawImage: (...args: unknown[]) => drawn.push(args) };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(rendered));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.replaceChildren();
  for (const name of ["share", "canShare", "clipboard"]) Reflect.deleteProperty(navigator, name);
});

function setNavigator(props: Record<string, unknown>) {
  for (const [name, value] of Object.entries(props))
    Object.defineProperty(navigator, name, { value, configurable: true });
}

function useDevice({ coarse, canShare }: { coarse: boolean; canShare: boolean }) {
  const share = vi.fn(async (_data: ShareData) => {});
  setNavigator({ share, canShare: () => canShare });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" && coarse }));
  return share;
}

describe("share post", () => {
  it.each([
    [0, CPU_MATCH, "plain", "（数強モード）\nCPU に勝ちました\n8 対 2.5"],
    [1, CPU_MATCH, "plain", "（数強モード）\nCPU に負けました\n8 対 2.5"],
    [-1, CPU_MATCH, "assisted", "（数弱モード）\nCPU と引き分けました\n8 対 2.5"],
    [1, new Perspective(1, "相手"), "plain", "（数強モード）\n相手に勝ちました\n2.5 対 8"],
    [-1, new Perspective(0, "相手"), "plain", "（数強モード）\n相手と引き分けました\n8 対 2.5"],
  ] as const)("describes winner %d from the player's side", (winner, view, division, text) => {
    const post = sharePost(finalState(winner), view, division, URL_TEXT);
    expect(post.text).toBe(`1次関数陣取りゲーム${text}\n${URL_TEXT}`);
  });

  it("draws the final board beside the result", () => {
    const { image } = sharePost(finalState(1), CPU_MATCH, "plain", URL_TEXT);
    expect([image.getAttribute("width"), image.getAttribute("height")]).toEqual(["1600", "900"]);
    expect(image.getAttribute("viewBox")).toBe("0 0 1200 675");
    expect(image.querySelectorAll("#board-svg .segments line")).toHaveLength(1);
    expect(image.querySelector("#board-svg")!.getAttribute("width")).toBe("627");
    expect([...image.querySelectorAll(":scope > text, :scope > g > text")].map((t) => t.textContent)).toEqual([
      "1次関数陣取りゲーム",
      "数強モード",
      "Lose",
      "自分",
      "8",
      "2.00%",
      "CPU",
      "2.5",
      "0.63%",
    ]);
    expect(image.querySelector(".share-heading")!.classList.contains("lose")).toBe(true);
  });
});

describe("png", () => {
  const svg = () => sharePost(finalState(0), CPU_MATCH, "plain", URL_TEXT).image;

  it("renders a self-contained image at the size of the drawing", async () => {
    document.head.innerHTML = "<style>.share-sheet { fill: red; }</style>";
    const source = svg();
    expect(await svgToPng(source)).toBe(PNG);
    const [prefix, body] = images[0].src.split(/,(.*)/s);
    expect(prefix).toBe("data:image/svg+xml;charset=utf-8");
    const parsed = new DOMParser().parseFromString(decodeURIComponent(body), "image/svg+xml").documentElement;
    expect(parsed.firstElementChild!.textContent).toContain(".share-sheet {fill: red;}");
    expect(source.querySelector("style")).toBeNull();
    expect(drawn).toEqual([[images[0], 0, 0, 1600, 900]]);
  });

  it("fails when the browser cannot encode the image", async () => {
    rendered = null;
    await expect(svgToPng(svg())).rejects.toThrow("画像を作成できません");
  });
});

describe("device sharer", () => {
  const post = () => sharePost(finalState(0), CPU_MATCH, "plain", URL_TEXT);

  it.each([
    [true, true, "結果を共有"],
    [true, false, "ツイートする"],
    [false, true, "ツイートする"],
  ])("with coarse pointer %s and file sharing %s offers %s", (coarse, canShare, label) => {
    useDevice({ coarse, canShare });
    expect(deviceSharer().label).toBe(label);
  });

  it("posts to Twitter on a browser without a share sheet", () => {
    expect(deviceSharer().label).toBe("ツイートする");
  });

  it("hands the text and the image to the share sheet", async () => {
    const share = useDevice({ coarse: true, canShare: true });
    const { text, image } = post();
    await deviceSharer().send({ text, image });
    const [{ files, ...rest }] = share.mock.calls[0];
    expect(rest).toEqual({ text });
    expect(files!.map(({ name, type, size }) => [name, type, size])).toEqual([["result.png", "image/png", PNG.size]]);
  });

  it("treats closing the share sheet as normal but reports other failures", async () => {
    const share = useDevice({ coarse: true, canShare: true });
    share.mockRejectedValueOnce(new DOMException("closed", "AbortError"));
    await expect(deviceSharer().send(post())).resolves.toBeUndefined();
    share.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    await expect(deviceSharer().send(post())).rejects.toThrow("denied");
    share.mockRejectedValueOnce(new Error("broken"));
    await expect(deviceSharer().send(post())).rejects.toThrow("broken");
  });

  it("copies the image before opening the Twitter composer", async () => {
    const steps: string[] = [];
    const items: Record<string, Promise<Blob>>[] = [];
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(data: Record<string, Promise<Blob>>) {
          items.push(data);
        }
      },
    );
    const write = async () => {
      expect(await items[0]["image/png"]).toBe(PNG);
      steps.push("copy");
    };
    setNavigator({ clipboard: { write } });
    const open = vi.spyOn(window, "open").mockImplementation(() => {
      steps.push("open");
      return null;
    });
    await deviceSharer().send(post());
    expect(steps).toEqual(["copy", "open"]);
    const [url, target, features] = open.mock.calls[0];
    expect([target, features]).toEqual(["_blank", "noopener"]);
    const { origin, pathname, searchParams } = new URL(String(url));
    expect([origin + pathname, searchParams.get("text")]).toEqual(["https://x.com/intent/post", post().text]);
  });

  it("does not open the Twitter composer when copying fails", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    vi.stubGlobal("ClipboardItem", class {});
    setNavigator({ clipboard: { write: () => Promise.reject(new Error("denied")) } });
    await expect(deviceSharer().send(post())).rejects.toThrow("denied");
    expect(open).not.toHaveBeenCalled();
  });
});

describe("share button", () => {
  it("shows guidance, progress, and failure, and resets for the next result", async () => {
    const attempts: { resolve: () => void; reject: (e: unknown) => void }[] = [];
    const send = vi.fn<Sharer["send"]>(() => new Promise((resolve, reject) => attempts.push({ resolve, reject })));
    const sharer: Sharer = { label: "共有", guide: "案内", send };
    const newGame = async () => finalState(0) as State;
    const root = makeRoot();
    mountApp(root, { newGame } as Engine, idlePvp(), { sharer });
    const button = () => root.querySelector<HTMLButtonElement>("#share")!;
    const look = () => [button().textContent, button().disabled, root.querySelector("#share-note")!.textContent];
    const flush = () => new Promise((r) => setTimeout(r, 0));

    choose(root, "division-assisted", "start");
    await flush();
    expect(look()).toEqual(["共有", false, "案内"]);
    choose(root, "share", "share");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].text).toBe(
      `1次関数陣取りゲーム（数弱モード）\nCPU に勝ちました\n8 対 2.5\n${window.location.origin}`,
    );
    expect(look()).toEqual(["共有", true, "案内"]);
    attempts[0].reject(new Error("x"));
    await flush();
    expect(look()).toEqual(["共有", false, "共有できませんでした"]);
    choose(root, "share");
    attempts[1].resolve();
    await flush();
    expect(look()).toEqual(["共有", false, "案内"]);
    choose(root, "view-board", "show-result");
    expect(look()).toEqual(["共有", false, "案内"]);
  });
});

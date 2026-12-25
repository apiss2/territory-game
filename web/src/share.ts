import { svgToPng } from "./png.js";

const PNG = "image/png";

export interface SharePost {
  text: string;
  image: SVGSVGElement;
}

export interface Sharer {
  label: string;
  guide: string;
  send: (post: SharePost) => Promise<void>;
}

const pngFile = (parts: BlobPart[]) => new File(parts, "result.png", { type: PNG });

const isCancel = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

const sheetSharer: Sharer = {
  label: "結果を共有",
  guide: "",
  async send({ text, image }) {
    const files = [pngFile([await svgToPng(image)])];
    await navigator.share({ text, files }).catch((e: unknown) => {
      if (!isCancel(e)) throw e;
    });
  },
};

const twitterSharer: Sharer = {
  label: "ツイートする",
  guide: "画像をコピーして投稿画面を開きます",
  async send({ text, image }) {
    await navigator.clipboard.write([new ClipboardItem({ [PNG]: svgToPng(image) })]);
    window.open(`https://x.com/intent/post?${new URLSearchParams({ text })}`, "_blank", "noopener");
  },
};

export function deviceSharer(): Sharer {
  const hasSheet =
    "canShare" in navigator &&
    window.matchMedia("(pointer: coarse)").matches &&
    navigator.canShare({ files: [pngFile([])] });
  return hasSheet ? sheetSharer : twitterSharer;
}

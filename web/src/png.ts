const NAMESPACE = "http://www.w3.org/2000/svg";

function pageCss(): string {
  return Array.from(document.styleSheets)
    .flatMap(({ cssRules }) => Array.from(cssRules))
    .map(({ cssText }) => cssText)
    .join("\n");
}

function standaloneUrl(svg: SVGSVGElement): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const style = document.createElementNS(NAMESPACE, "style");
  style.textContent = pageCss();
  copy.prepend(style);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
}

export async function svgToPng(svg: SVGSVGElement): Promise<Blob> {
  const image = new Image();
  image.src = standaloneUrl(svg);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Number(svg.getAttribute("width"));
  canvas.height = Number(svg.getAttribute("height"));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("画像を作成できません"))), "image/png"),
  );
}

import { s } from "./dom.js";
import type { BoardState, LegalMove, Seat, Stroke } from "./state.js";
import type { Perspective } from "./view-model.js";

const R = 10;
const MARGIN = { left: 1.3, top: 1, right: 1, bottom: 1.3 };
const VIEW_BOX = [
  -R - MARGIN.left,
  -R - MARGIN.top,
  2 * R + MARGIN.left + MARGIN.right,
  2 * R + MARGIN.top + MARGIN.bottom,
].join(" ");
const HATCH = { size: 0.4, angle: 45, opacity: 0.16 };
const STROKE_WIDTH = { normal: 0.1, last: 0.18 };
const TICKS = Array.from({ length: 2 * R + 1 }, (_, k) => k - R);

type LineAttrs = Record<string, string | number>;

function line({ x1, y1, x2, y2 }: Omit<Stroke, "label">, attrs: LineAttrs, ...children: Node[]): SVGLineElement {
  return s("line", { x1, y1: -y1, x2, y2: -y2, ...attrs }, ...children);
}

const vertical = (x: number, cls: string) => line({ x1: x, y1: R, x2: x, y2: -R }, { class: cls });
const horizontal = (y: number, cls: string) => line({ x1: -R, y1: y, x2: R, y2: y }, { class: cls });

function text(x: number, y: number, cls: string, anchor: string, label: string): SVGTextElement {
  return s("text", { x, y, class: cls, "text-anchor": anchor }, label);
}

function hatch(owner: Seat, view: Perspective): SVGPatternElement {
  const { size, angle, opacity } = HATCH;
  const color = view.color(owner);
  return s(
    "pattern",
    {
      id: `hatch-${owner}`,
      width: size,
      height: size,
      patternUnits: "userSpaceOnUse",
      patternTransform: `rotate(${owner === view.seat ? angle : -angle})`,
    },
    s("rect", { width: size, height: size, fill: color, "fill-opacity": opacity }),
    s("line", { x1: 0, y1: 0, x2: 0, y2: size, stroke: color, class: "hatch" }),
  );
}

function ringPath(ring: [number, number][]): string {
  return ring.map(([x, y], k) => `${k === 0 ? "M" : "L"}${x} ${-y}`).join(" ") + " Z";
}

export function boardSvg(st: BoardState, preview: LegalMove | null, view: Perspective): SVGSVGElement {
  const grid = TICKS.flatMap((k) => {
    const cls = k % 5 === 0 ? "major" : "minor";
    return [vertical(k, cls), horizontal(-k, cls)];
  });
  const labels = TICKS.filter((k) => k % 2 === 0).flatMap((k) => {
    const label = String(k).replace("-", "−");
    return [text(k, R + 0.8, "tick", "middle", label), text(-R - 0.3, -k + 0.17, "tick", "end", label)];
  });
  const claims = st.claims.map(({ owner, rings }) =>
    s("path", {
      d: rings.map(ringPath).join(" "),
      "fill-rule": "evenodd",
      fill: `url(#hatch-${owner})`,
      stroke: "none",
    }),
  );
  const segments = st.segments.map((sg, k) =>
    line(
      sg,
      {
        stroke: view.color(sg.owner),
        "stroke-width": k === st.segments.length - 1 ? STROKE_WIDTH.last : STROKE_WIDTH.normal,
      },
      s("title", {}, `${view.name(sg.owner)}: ${sg.label}`),
    ),
  );
  return s(
    "svg",
    { viewBox: VIEW_BOX, role: "img", "aria-label": "盤面", id: "board-svg" },
    s("rect", { x: -R, y: -R, width: 2 * R, height: 2 * R, class: "frame" }),
    s("g", { class: "grid" }, ...grid),
    horizontal(0, "axis"),
    vertical(0, "axis"),
    ...labels,
    text(R + 0.3, 0.2, "axis-label", "start", "x"),
    text(0, -R - 0.35, "axis-label", "middle", "y"),
    s("defs", {}, hatch(0, view), hatch(1, view)),
    s("g", { class: "claims" }, ...claims),
    s("g", { class: "segments" }, ...segments),
    ...(preview ? [line(preview, { class: "preview", stroke: view.color(view.seat) })] : []),
  );
}

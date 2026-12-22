import { s } from "./dom.js";
import type { BoardState, LegalMove } from "./state.js";
import { colorOf, nameOf, relativeSeat, toPath, type Perspective } from "./view-model.js";

const R = 10;
const MARGIN = { left: 1.3, top: 1, right: 1, bottom: 1.3 };

function hatch(owner: 0 | 1, view: Perspective): SVGPatternElement {
  const own = relativeSeat(owner, view) === 0;
  return s(
    "pattern",
    {
      id: `hatch-${owner}`,
      width: 0.4,
      height: 0.4,
      patternUnits: "userSpaceOnUse",
      patternTransform: `rotate(${own ? 45 : -45})`,
    },
    s("rect", { width: 0.4, height: 0.4, fill: colorOf(owner, view), "fill-opacity": 0.16 }),
    s("line", { x1: 0, y1: 0, x2: 0, y2: 0.4, stroke: colorOf(owner, view), class: "hatch" }),
  );
}

export function boardSvg(st: BoardState, preview: LegalMove | null, view: Perspective): SVGSVGElement {
  const svg = s("svg", {
    viewBox: [
      -R - MARGIN.left,
      -R - MARGIN.top,
      2 * R + MARGIN.left + MARGIN.right,
      2 * R + MARGIN.top + MARGIN.bottom,
    ].join(" "),
    role: "img",
    "aria-label": "盤面",
    id: "board-svg",
  });
  const grid = s("g", { class: "grid" });
  for (let k = -R; k <= R; k++) {
    const cls = k % 5 === 0 ? "major" : "minor";
    grid.append(s("line", { x1: k, y1: -R, x2: k, y2: R, class: cls }));
    grid.append(s("line", { x1: -R, y1: k, x2: R, y2: k, class: cls }));
  }
  svg.append(s("rect", { x: -R, y: -R, width: 2 * R, height: 2 * R, class: "frame" }), grid);
  svg.append(s("line", { x1: -R, y1: 0, x2: R, y2: 0, class: "axis" }));
  svg.append(s("line", { x1: 0, y1: -R, x2: 0, y2: R, class: "axis" }));
  for (let k = -R; k <= R; k += 2) {
    const label = String(k).replace("-", "−");
    svg.append(s("text", { x: k, y: R + 0.8, class: "tick", "text-anchor": "middle" }, label));
    svg.append(s("text", { x: -R - 0.3, y: -k + 0.17, class: "tick", "text-anchor": "end" }, label));
  }
  svg.append(s("text", { x: R + 0.3, y: 0.2, class: "axis-label" }, "x"));
  svg.append(s("text", { x: 0, y: -R - 0.35, class: "axis-label", "text-anchor": "middle" }, "y"));
  svg.append(s("defs", {}, hatch(0, view), hatch(1, view)));

  const claims = s("g", { class: "claims" });
  for (const c of st.claims) {
    claims.append(
      s("path", {
        d: c.rings.map(toPath).join(" "),
        "fill-rule": "evenodd",
        fill: `url(#hatch-${c.owner})`,
        stroke: "none",
      }),
    );
  }
  svg.append(claims);

  const segs = s("g", { class: "segments" });
  st.segments.forEach((sg, k) => {
    const last = k === st.segments.length - 1;
    const line = s("line", {
      x1: sg.x1,
      y1: -sg.y1,
      x2: sg.x2,
      y2: -sg.y2,
      stroke: colorOf(sg.owner, view),
      "stroke-width": last ? 0.18 : 0.1,
    });
    line.append(s("title", {}, `${nameOf(sg.owner, view)}: ${sg.label}`));
    segs.append(line);
  });
  svg.append(segs);

  if (preview) {
    svg.append(
      s("line", {
        x1: preview.x1,
        y1: -preview.y1,
        x2: preview.x2,
        y2: -preview.y2,
        class: "preview",
        stroke: colorOf(view.seat, view),
      }),
    );
  }
  return svg;
}

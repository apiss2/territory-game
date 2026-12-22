import { s } from "./dom.js";
import type { BoardState, LegalMove } from "./state.js";
import { colorOf, nameOf, toPath, type Perspective } from "./view-model.js";

const R = 10;

export function boardSvg(st: BoardState, preview: LegalMove | null, view: Perspective): SVGSVGElement {
  const svg = s("svg", {
    viewBox: `${-R - 1.6} ${-R - 1.2} ${2 * R + 2.8} ${2 * R + 2.8}`,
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
    if (k === 0) continue;
    svg.append(s("text", { x: k, y: 0.75, class: "tick", "text-anchor": "middle" }, String(k)));
    svg.append(s("text", { x: -0.25, y: -k + 0.2, class: "tick", "text-anchor": "end" }, String(k)));
  }
  svg.append(s("text", { x: R + 0.9, y: 0.25, class: "axis-label" }, "x"));
  svg.append(s("text", { x: 0.3, y: -R - 0.5, class: "axis-label" }, "y"));
  svg.append(s("text", { x: -0.3, y: 0.75, class: "tick", "text-anchor": "end" }, "0"));

  const claims = s("g", { class: "claims" });
  for (const c of st.claims) {
    claims.append(
      s("path", {
        d: c.rings.map(toPath).join(" "),
        "fill-rule": "evenodd",
        fill: colorOf(c.owner, view),
        "fill-opacity": 0.3,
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
      "stroke-width": last ? 0.28 : 0.14,
      "stroke-linecap": "round",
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

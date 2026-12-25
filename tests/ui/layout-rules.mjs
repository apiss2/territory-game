import assert from "node:assert/strict";

export const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 860 },
  { width: 1024, height: 700 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
];

export function inspectLayout(scope) {
  const MIN_TEXT_PX = 9;
  const MIN_CONTRAST = 4.5;
  const MAX_CARD_WIDTH = 100;
  const MIN_TOUCH_PX = 44;
  const SLACK = 1;
  const issues = [];
  const root = document.querySelector(scope);
  const report = (rule, el, detail) =>
    issues.push(
      `${rule}: ${el.id ? `#${el.id}` : `<${el.tagName.toLowerCase()} ${el.getAttribute("class") ?? ""}>`} ${detail}`,
    );
  const all = (selector) => [...root.querySelectorAll(selector)];
  const isShown = (el) => el.getClientRects().length > 0;
  const outside = (inner, outer) =>
    inner.left < outer.left - SLACK ||
    inner.right > outer.right + SLACK ||
    inner.top < outer.top - SLACK ||
    inner.bottom > outer.bottom + SLACK;
  const glyphBox = ({ left, right, top, bottom, height }) => ({
    left,
    right,
    top: top + height / 4,
    bottom: bottom - height / 4,
  });
  const overlap = (a, b) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > SLACK &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SLACK;

  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const channels = (color) => {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = color;
    probe.fillRect(0, 0, 1, 1);
    return [...probe.getImageData(0, 0, 1, 1).data];
  };
  const luminance = (color) => {
    const [r, g, b] = channels(color).map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const surfaceOf = (el) => {
    const color = getComputedStyle(el).backgroundColor;
    return channels(color)[3] === 255 || !el.parentElement ? color : surfaceOf(el.parentElement);
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  const texts = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const el = node.parentElement;
    if (!node.data.trim() || !isShown(el) || el.closest("option, title, .frac .bar")) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    if (rects.length) texts.push({ el, rects, box: glyphBox(range.getBoundingClientRect()) });
  }

  function checkPage() {
    const { scrollWidth, clientWidth } = document.documentElement;
    if (scrollWidth > clientWidth) report("横スクロール", document.body, `${scrollWidth} > ${clientWidth}`);
  }

  function checkContainers() {
    const pairs = all(".right > *, .title > *, .result-card, .result-card > *").flatMap((panel) => [
      [panel, panel.parentElement],
      ...[...panel.children].map((child) => [child, panel]),
    ]);
    for (const [inner, outer] of pairs) {
      if (isShown(inner) && outside(inner.getBoundingClientRect(), outer.getBoundingClientRect()))
        report("はみ出し", inner, `が ${outer.id || outer.className} の外に出ています`);
    }
  }

  function checkTexts() {
    for (const { el, rects } of texts) {
      if (!el.closest("svg") && new Set(rects.map((r) => Math.round(r.top))).size > 1)
        report("折り返し", el, `「${el.textContent}」`);
      const style = getComputedStyle(el);
      const color = el.closest("svg") ? style.fill : style.color;
      const ratio = contrast(color, surfaceOf(el));
      if (ratio < MIN_CONTRAST) report("コントラスト不足", el, `「${el.textContent}」 ${ratio.toFixed(2)}`);
      const scale = el instanceof SVGElement ? el.getScreenCTM().a : 1;
      const size = parseFloat(style.fontSize) * scale;
      if (size < MIN_TEXT_PX) report("文字が小さい", el, `「${el.textContent}」 ${size.toFixed(1)}px`);
    }
  }

  function checkTextOverlaps() {
    const list = texts.filter(({ el, box }) => {
      const scroller = el.closest(".history");
      return !el.closest("svg, .frac") && !(scroller && outside(box, scroller.getBoundingClientRect()));
    });
    list.forEach((a, k) => {
      for (const b of list.slice(k + 1)) {
        if (overlap(a.box, b.box)) report("文字の重なり", a.el, `「${a.el.textContent}」と「${b.el.textContent}」`);
      }
    });
  }

  function checkBoard() {
    for (const svg of all("#board-svg")) {
      const bounds = svg.getBoundingClientRect();
      const frame = svg.querySelector(".frame").getBoundingClientRect();
      for (const label of svg.querySelectorAll("text")) {
        const box = glyphBox(label.getBoundingClientRect());
        if (outside(box, bounds)) report("盤の文字が切れる", label, `「${label.textContent}」`);
        if (overlap(box, frame)) report("盤の文字が線と重なる", label, `「${label.textContent}」`);
      }
    }
  }

  function checkDisabledButtons() {
    for (const button of all("button:disabled:not(.card)").filter(isShown)) {
      const look = () => {
        const { backgroundColor, opacity } = getComputedStyle(button);
        return `${backgroundColor} ${opacity}`;
      };
      const disabled = look();
      button.disabled = false;
      const enabled = look();
      button.disabled = true;
      if (disabled === enabled) report("無効なボタンの見分けがつかない", button, `「${button.textContent}」`);
    }
  }

  function checkProportions() {
    for (const card of all(".card")) {
      const { width } = card.getBoundingClientRect();
      if (width > MAX_CARD_WIDTH) report("カードが大きすぎる", card, `${width.toFixed(0)}px`);
    }
    if (!matchMedia("(max-width: 960px)").matches) return;
    for (const actions of all(".eq-actions").filter(isShown)) {
      const boxes = [...actions.children].map((el) => el.getBoundingClientRect()).filter(({ width }) => width > 0);
      const gap = actions.getBoundingClientRect().right - Math.max(...boxes.map(({ right }) => right));
      if (gap > SLACK) report("行の右に隙間がある", actions, `${gap.toFixed(0)}px`);
    }
    for (const target of all("header button, .title button, .option, .result-actions button").filter(isShown)) {
      const { height } = target.getBoundingClientRect();
      if (height < MIN_TOUCH_PX - SLACK)
        report("押しにくい", target, `「${target.textContent}」 ${height.toFixed(0)}px`);
    }
  }

  checkPage();
  checkContainers();
  checkTexts();
  checkTextOverlaps();
  checkBoard();
  checkDisabledButtons();
  checkProportions();
  return [...new Set(issues)];
}

export async function layoutIssues(page, scope = "#app") {
  const original = page.viewportSize();
  const found = [];
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    const issues = await page.evaluate(inspectLayout, scope);
    found.push(...issues.map((issue) => `${viewport.width}x${viewport.height} ${issue}`));
  }
  await page.setViewportSize(original);
  return found;
}

export async function assertLayout(page, state, scope) {
  assert.deepEqual(await layoutIssues(page, scope), [], `${state}のレイアウトが崩れています`);
}

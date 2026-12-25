import { button, h } from "./dom.js";
import type { ResultSummary } from "./view-model.js";

export interface ResultActions {
  onRematch: () => void;
  onViewBoard: () => void;
  onTitle: () => void;
}

export interface ResultContent extends ResultSummary {
  reason: string;
  ratings: string;
}

export class ResultOverlay {
  private readonly heading = h("h2", { id: "result-heading" });
  private readonly scores = h("dl", { id: "result-scores", class: "result-scores" });
  private readonly reason = h("p", { id: "result-reason" });
  private readonly ratings = h("p", { id: "result-ratings" });
  private readonly rematch: HTMLButtonElement;
  private readonly card: HTMLElement;
  readonly element: HTMLElement;

  constructor({ onRematch, onViewBoard, onTitle }: ResultActions) {
    this.rematch = button({ id: "rematch", class: "primary", click: onRematch }, "再戦");
    const actions = h(
      "div",
      { class: "result-actions" },
      this.rematch,
      button({ id: "view-board", click: onViewBoard }, "対局を振り返る"),
      button({ id: "result-title", click: onTitle }, "タイトルへ戻る"),
    );
    this.card = h("div", {}, this.heading, this.scores, this.reason, this.ratings, actions);
    const dialog = { role: "dialog", "aria-modal": "true", "aria-labelledby": "result-heading" };
    this.element = h("div", { id: "result-overlay", class: "result-overlay", hidden: true, ...dialog }, this.card);
  }

  show(content: ResultContent | null): void {
    this.element.hidden = content === null;
    if (!content) return;
    const { heading, outcome, sides, reason, ratings } = content;
    this.card.className = `result-card ${outcome}`;
    this.heading.textContent = heading;
    this.scores.replaceChildren(
      ...sides.map(({ name, area, share }) =>
        h("div", {}, h("dt", {}, name), h("dd", {}, h("strong", {}, area), h("span", {}, share))),
      ),
    );
    this.reason.textContent = reason;
    this.ratings.textContent = ratings;
    this.rematch.focus();
  }
}

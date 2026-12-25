import { button, h } from "./dom.js";
import type { Sharer } from "./share.js";
import type { ResultSummary } from "./view-model.js";

export interface ResultActions {
  onRematch: () => void;
  onViewBoard: () => void;
  onTitle: () => void;
  onShare: () => Promise<void>;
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
  private readonly shareNote = h("p", { id: "share-note", role: "status" });
  private readonly rematch: HTMLButtonElement;
  private readonly share: HTMLButtonElement;
  private readonly card: HTMLElement;
  readonly element: HTMLElement;

  constructor(
    { onRematch, onViewBoard, onTitle, onShare }: ResultActions,
    private readonly sharer: Sharer,
  ) {
    this.rematch = button({ id: "rematch", class: "primary", click: onRematch }, "再戦");
    this.share = button({ id: "share", class: "share", click: () => void this.runShare(onShare) }, sharer.label);
    const actions = h(
      "div",
      { class: "result-actions" },
      this.rematch,
      this.share,
      this.shareNote,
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
    this.shareNote.textContent = this.sharer.guide;
    this.rematch.focus();
  }

  private async runShare(onShare: () => Promise<void>): Promise<void> {
    this.share.disabled = true;
    this.shareNote.textContent = await onShare().then(
      () => this.sharer.guide,
      () => "共有できませんでした",
    );
    this.share.disabled = false;
  }
}

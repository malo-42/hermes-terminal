import type { ISearchOptions, SearchAddon } from "@xterm/addon-search";
import type { IDisposable } from "@xterm/xterm";

export interface SearchElements {
  bar: HTMLElement;
  input: HTMLInputElement;
  count: HTMLElement;
  prev: HTMLButtonElement;
  next: HTMLButtonElement;
  close: HTMLButtonElement;
}

const DECORATIONS: ISearchOptions["decorations"] = {
  matchBackground: "#3a2c08",
  matchBorder: "#5a4308",
  matchOverviewRuler: "#5a4308",
  activeMatchBackground: "#ffaf00",
  activeMatchBorder: "#ffbf33",
  activeMatchColorOverviewRuler: "#ffaf00",
};

/**
 * Find bar bound to whichever terminal is active. One addon per tab is created
 * by the tab factory; this controller just attaches listeners while open.
 */
export class SearchController {
  private addon: SearchAddon | null = null;
  private results: IDisposable | null = null;
  private openFlag = false;

  constructor(
    private readonly els: SearchElements,
    private readonly onClose: () => void,
  ) {
    els.input.addEventListener("input", () => this.search(true));
    els.input.addEventListener("keydown", (event) => {
      if (event.code === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        this.search(false, event.shiftKey);
      } else if (event.code === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    });
    els.prev.addEventListener("click", () => {
      this.search(false, true);
      els.input.focus();
    });
    els.next.addEventListener("click", () => {
      this.search(false, false);
      els.input.focus();
    });
    els.close.addEventListener("click", () => this.close());
  }

  get isOpen(): boolean {
    return this.openFlag;
  }

  open(addon: SearchAddon): void {
    this.detach();
    this.addon = addon;
    this.results = addon.onDidChangeResults(({ resultIndex, resultCount }) => {
      this.els.count.textContent = resultCount > 0 ? `${resultIndex + 1}/${resultCount}` : "0/0";
    });
    this.openFlag = true;
    this.els.bar.hidden = false;
    this.els.input.value = "";
    this.els.count.textContent = "";
    this.els.input.focus();
  }

  close(refocus = true): void {
    if (!this.openFlag) return;
    this.openFlag = false;
    this.els.bar.hidden = true;
    this.addon?.clearDecorations();
    this.detach();
    if (refocus) this.onClose();
  }

  private detach(): void {
    this.results?.dispose();
    this.results = null;
    this.addon = null;
  }

  private search(incremental: boolean, backwards = false): void {
    const addon = this.addon;
    if (!addon) return;
    const query = this.els.input.value;
    if (!query) {
      addon.clearDecorations();
      this.els.count.textContent = "";
      return;
    }
    const options: ISearchOptions = { incremental, decorations: DECORATIONS };
    if (backwards) {
      addon.findPrevious(query, options);
    } else {
      addon.findNext(query, options);
    }
  }
}

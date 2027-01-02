export interface ContextMenuAction {
  label: string;
  disabled?: boolean;
  run: () => void;
}

export interface ContextMenuController {
  openAt(x: number, y: number, actions: ContextMenuAction[]): void;
  close(): void;
  isOpen(): boolean;
}

/** Square, dark context menu used for right-clicks inside a terminal pane. */
export function createContextMenu(menu: HTMLElement): ContextMenuController {
  let open = false;

  const close = () => {
    if (!open) return;
    open = false;
    menu.hidden = true;
    menu.replaceChildren();
  };

  const openAt = (x: number, y: number, actions: ContextMenuAction[]) => {
    const buttons = actions.map((action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "menu-item";
      button.setAttribute("role", "menuitem");
      button.textContent = action.label;
      button.disabled = action.disabled === true;
      button.addEventListener("click", () => {
        close();
        action.run();
      });
      return button;
    });
    if (buttons.length === 0) return;

    menu.replaceChildren(...buttons);
    menu.hidden = false;
    open = true;

    const width = menu.offsetWidth || 176;
    const height = menu.offsetHeight || 140;
    const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - height - 8));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;

    const firstEnabled = buttons.find((button) => !button.disabled) ?? buttons[0];
    firstEnabled?.focus();
  };

  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!open) return;
      if (event.target instanceof Node && menu.contains(event.target)) return;
      close();
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (!open || event.code !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    },
    true,
  );
  window.addEventListener("blur", close);
  window.addEventListener("resize", close);
  document.addEventListener("scroll", close, true);

  return {
    openAt,
    close,
    isOpen: () => open,
  };
}

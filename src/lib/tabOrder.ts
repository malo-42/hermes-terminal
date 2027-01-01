export interface Identified {
  id: string;
}

/**
 * Moves draggedId next to targetId (before or after it), returning a new array.
 * Returns null when the move is a no-op so callers can skip re-rendering.
 */
export function reorderTabs<T extends Identified>(
  tabs: readonly T[],
  draggedId: string,
  targetId: string,
  after: boolean,
): T[] | null {
  if (draggedId === targetId) return null;
  const from = tabs.findIndex((tab) => tab.id === draggedId);
  const target = tabs.findIndex((tab) => tab.id === targetId);
  if (from < 0 || target < 0) return null;

  const next = tabs.slice();
  const [moved] = next.splice(from, 1);
  if (!moved) return null;
  const reducedTarget = next.findIndex((tab) => tab.id === targetId);
  if (reducedTarget < 0) return null;
  const insertAt = reducedTarget + (after ? 1 : 0);
  next.splice(insertAt, 0, moved);

  const unchanged = next.every((tab, index) => tab === tabs[index]);
  return unchanged ? null : next;
}

/** Index of the tab that should become active after closing the tab at closedIndex. */
export function neighborIndexAfterClose(lengthAfterClose: number, closedIndex: number): number | null {
  if (lengthAfterClose <= 0) return null;
  return Math.min(Math.max(closedIndex, 0), lengthAfterClose - 1);
}

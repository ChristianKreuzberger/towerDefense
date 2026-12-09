import { el } from "./dom";

// Below 1280px the next-wave row is one clipped line; the toggle lays the full text over the stage instead of growing
// the row, so the board keeps its size. On wider screens the row wraps and CSS hides the toggle and ignores the class.
// Only a class and aria-expanded change here: the live region's text is never touched, so nothing is announced again.

export function isWavePreviewExpanded(): boolean {
  return el.wavePreviewRow.classList.contains("expanded");
}

export function setWavePreviewExpanded(expanded: boolean): void {
  el.wavePreviewRow.classList.toggle("expanded", expanded);
  el.wavePreviewToggle.setAttribute("aria-expanded", String(expanded));
  el.wavePreviewToggle.textContent = expanded ? "\u25B4" : "\u25BE";
}

export function installWavePreviewPanel(): void {
  const toggle = (): void => {
    if (!el.wavePreviewToggle.hidden) {
      setWavePreviewExpanded(!isWavePreviewExpanded());
    }
  };
  el.wavePreviewToggle.addEventListener("click", toggle);
  // The row is short on a phone, so the whole line is a tap target, not only the small button.
  el.wavePreview.addEventListener("click", toggle);
  // The open panel covers the guide card and the top of the board: a tap anywhere else puts it away.
  document.addEventListener("pointerdown", (event) => {
    if (isWavePreviewExpanded() && event.target instanceof Node && !el.wavePreviewRow.contains(event.target)) {
      setWavePreviewExpanded(false);
    }
  });
}

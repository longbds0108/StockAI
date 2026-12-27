const CONTROL = "a,button,input,select,textarea,summary,label,[role=button]";

/** Would a ball in this box lie on a control or on text? Looks at what is under it now, without the companion itself. */
export function isCovering(box: { left: number; top: number; size: number }, own: HTMLElement) {
  const { left, top, size } = box;
  const right = left + size;
  const bottom = top + size;
  for (const [fx, fy] of [[0.5, 0.5], [0.12, 0.3], [0.12, 0.7], [0.5, 0.08], [0.5, 0.92], [0.88, 0.5]] as const) {
    const el = document.elementsFromPoint(left + size * fx, top + size * fy).find((x) => !own.contains(x));
    if (!el) continue;
    const control = el.closest(CONTROL);
    // a whole row that is a link stays easy to hit; a small button does not
    if (control && control.getBoundingClientRect().width < size * 6) return true;
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.right > left && r.left < right && r.bottom > top && r.top < bottom) return true;
    }
  }
  return false;
}

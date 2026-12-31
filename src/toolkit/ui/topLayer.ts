/** 只声明用得到的成员；showPopover 可缺省，对应不支持 popover 的旧浏览器 */
type TopLayerElement = Pick<HTMLElement, "hasAttribute" | "setAttribute" | "removeAttribute"> & {
  showPopover?: () => void;
};

/**
 * 把元素提升到浏览器的 top layer，用于卡片「全屏」这类要盖住整页的状态。
 *
 * 为什么不能只靠 z-index：主题的 <main> 自成一个层叠上下文（z-index: var(--z-content)），
 * 里面的元素 z-index 再高也压不过 main 之外的顶栏与浮动工具栏，
 * 结果是标题栏连同退出按钮被顶栏盖住。top layer 不受祖先层叠上下文限制。
 *
 * 用 popover 而不是 <dialog>：元素留在原位、不必改 DOM 结构，slot 分发不受影响。
 * popover 属性只在提升期间存在——UA 会隐藏带有该属性但未打开的元素。
 * 不支持 popover 的旧浏览器什么都不做，退回原本的 z-index 行为。
 */
export function enterTopLayer(element: TopLayerElement): void {
  if (typeof element.showPopover !== "function" || element.hasAttribute("popover")) return;
  // manual：不因点击外部而关闭，Escape 由组件自己处理（要播放退出动画）
  element.setAttribute("popover", "manual");
  try {
    element.showPopover();
  } catch {
    // 元素已脱离文档等情况下会抛错；务必拿掉属性，否则元素会被 UA 样式隐藏
    element.removeAttribute("popover");
  }
}

/** 移除 popover 属性时，浏览器会同步把元素移出 top layer */
export function leaveTopLayer(element: TopLayerElement): void {
  element.removeAttribute("popover");
}

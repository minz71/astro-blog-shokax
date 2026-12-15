/**
 * 点击特效（爱心）的个人开关。
 *
 * 与动画偏好（motion.ts）是两层：动画效果关闭时一律不显示；动画开着时，
 * 使用者还能在「显示设置」里单独关掉点击特效。预设开启，只记「关掉」这件事。
 *
 * 特效本身是选用插件（theme.config.ts 的 plugins.mouseFirework），
 * 插件的 runtime 载入时会呼叫 markClickEffectAvailable()，设置面板据此决定要不要显示这一项。
 */

export const CLICK_EFFECT_STORAGE_KEY = "shokax-click-effect";
export const CLICK_EFFECT_CHANGE_EVENT = "shokax:clickeffectchange";

declare global {
  interface Window {
    shokaxClickEffectAvailable?: boolean;
  }
}

export function isClickEffectEnabled(win: Window = window): boolean {
  try {
    return win.localStorage.getItem(CLICK_EFFECT_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setClickEffectEnabled(win: Window, enabled: boolean): void {
  try {
    if (enabled) {
      win.localStorage.removeItem(CLICK_EFFECT_STORAGE_KEY);
    } else {
      win.localStorage.setItem(CLICK_EFFECT_STORAGE_KEY, "off");
    }
  } catch (err) {
    console.warn("[ShokaX] Unable to persist click effect preference", err);
  }
  win.dispatchEvent(new CustomEvent<boolean>(CLICK_EFFECT_CHANGE_EVENT, { detail: enabled }));
}

/** 订阅开关改变（含其他分页切换），回传取消订阅函式 */
export function onClickEffectChange(
  callback: (enabled: boolean) => void,
  win: Window = window,
): () => void {
  const handleChange = (event: Event) => {
    if (event instanceof CustomEvent && typeof event.detail === "boolean") {
      callback(event.detail);
    }
  };
  const handleStorage = (event: StorageEvent) => {
    if (event.key === CLICK_EFFECT_STORAGE_KEY || event.key === null) {
      callback(isClickEffectEnabled(win));
    }
  };
  win.addEventListener(CLICK_EFFECT_CHANGE_EVENT, handleChange);
  win.addEventListener("storage", handleStorage);
  return () => {
    win.removeEventListener(CLICK_EFFECT_CHANGE_EVENT, handleChange);
    win.removeEventListener("storage", handleStorage);
  };
}

export function markClickEffectAvailable(win: Window = window): void {
  win.shokaxClickEffectAvailable = true;
}

export function isClickEffectAvailable(win: Window = window): boolean {
  return win.shokaxClickEffectAvailable === true;
}

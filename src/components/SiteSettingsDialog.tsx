import { Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";

import { currentLocale, getT } from "@/i18n";
import {
  isClickEffectAvailable,
  isClickEffectEnabled,
  onClickEffectChange,
  setClickEffectEnabled,
} from "@/toolkit/ui/clickEffect";
import {
  clearMotion,
  getMotion,
  getStoredMotion,
  getSystemMotion,
  onMotionChange,
  setMotion,
} from "@/toolkit/ui/motion";

const t = getT(currentLocale);

interface SiteSettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * 显示设置（浮动工具列的齿轮按钮打开）。
 *
 * 开关状态的唯一来源是 motion.ts / clickEffect.ts（<html data-motion> 与 localStorage），
 * 这里只读出来显示、并在使用者操作时写回；打开时与收到变更事件时重新读取。
 */
function SiteSettingsDialog(props: SiteSettingsDialogProps) {
  let dialogRef: HTMLDialogElement | undefined = undefined;

  const [motionOn, setMotionOn] = createSignal(true);
  const [motionManual, setMotionManual] = createSignal(false);
  const [systemReduce, setSystemReduce] = createSignal(false);
  const [clickAvailable, setClickAvailable] = createSignal(false);
  const [clickOn, setClickOn] = createSignal(true);

  const refresh = () => {
    setMotionOn(getMotion() !== "reduce");
    setMotionManual(getStoredMotion(window) !== null);
    setSystemReduce(getSystemMotion(window) === "reduce");
    setClickAvailable(isClickEffectAvailable());
    setClickOn(isClickEffectEnabled());
  };

  onMount(() => {
    refresh();
    const stopMotion = onMotionChange(refresh);
    const stopClick = onClickEffectChange(refresh);
    onCleanup(() => {
      stopMotion();
      stopClick();
    });
  });

  createEffect(() => {
    if (!dialogRef) return;
    if (props.open && !dialogRef.open) {
      refresh();
      dialogRef.showModal();
    } else if (!props.open && dialogRef.open) {
      dialogRef.close();
    }
  });

  const toggleMotion = () => {
    setMotion(document, window, motionOn() ? "reduce" : "no-preference");
    refresh();
  };

  const resetMotion = () => {
    clearMotion(document, window);
    refresh();
  };

  const toggleClickEffect = () => {
    setClickEffectEnabled(window, !clickOn());
    refresh();
  };

  const motionDescription = () =>
    motionManual()
      ? t("settings.motionManual")
      : t("settings.motionFollowSystem", {
          state: systemReduce() ? t("settings.motionSystemOn") : t("settings.motionSystemOff"),
        });

  return (
    <dialog
      ref={(el) => (dialogRef = el)}
      class="site-settings"
      aria-labelledby="site-settings-title"
      data-site-settings-dialog
      onClose={() => props.onClose()}
      onClick={(event) => {
        // 点在 dialog 本身（即 ::backdrop 区域）才关闭，点内容不关
        if (event.target === dialogRef) dialogRef?.close();
      }}
    >
      <div class="site-settings-header">
        <h2 id="site-settings-title">{t("settings.title")}</h2>
        <button
          type="button"
          class="site-settings-close"
          aria-label={t("settings.close")}
          onClick={() => dialogRef?.close()}
        >
          <i class="i-ri-close-line"></i>
        </button>
      </div>

      <div class="site-settings-row">
        <div class="site-settings-text">
          <span id="site-settings-motion" class="site-settings-label">
            {t("settings.motion")}
          </span>
          <span class="site-settings-desc">{motionDescription()}</span>
          <Show when={motionManual()}>
            <button type="button" class="site-settings-link" onClick={resetMotion}>
              {t("settings.motionReset")}
            </button>
          </Show>
        </div>
        <button
          type="button"
          role="switch"
          class="site-settings-switch"
          aria-checked={motionOn()}
          aria-labelledby="site-settings-motion"
          data-motion-switch
          onClick={toggleMotion}
        />
      </div>

      <Show when={clickAvailable()}>
        <div class="site-settings-row">
          <div class="site-settings-text">
            <span id="site-settings-click" class="site-settings-label">
              {t("settings.clickEffect")}
            </span>
            <Show when={!motionOn()}>
              <span class="site-settings-desc">{t("settings.clickEffectHint")}</span>
            </Show>
          </div>
          <button
            type="button"
            role="switch"
            class="site-settings-switch"
            aria-checked={clickOn() && motionOn()}
            aria-labelledby="site-settings-click"
            disabled={!motionOn()}
            data-click-effect-switch
            onClick={toggleClickEffect}
          />
        </div>
      </Show>
    </dialog>
  );
}

export default SiteSettingsDialog;

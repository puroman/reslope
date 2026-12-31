type EarlyPress = Window & { __takeEarlyPress?: () => HTMLElement | undefined };

/** Notes the last press on a button of the reader's bar. It is sent as source and runs before the bundle, so it can use nothing from this file. */
function noteEarlyPress() {
  let pressed: HTMLElement | undefined;
  const note = ({ target }: Event) => { pressed = target instanceof Element && target.closest<HTMLElement>(".reader-bar button") || undefined; };
  document.addEventListener("click", note, true);
  (window as EarlyPress).__takeEarlyPress = () => {
    document.removeEventListener("click", note, true);
    return pressed;
  };
}
/** For the head of a page whose HTML already has the bar: on a slow connection a person can press before React listens. */
export const earlyPressScript = `(${noteEarlyPress.toString()})();`;

/** Does what the person pressed. Call it once React listens: it makes the page ready for a click by itself. */
export const repeatEarlyPress = () => (window as EarlyPress).__takeEarlyPress?.()?.click();

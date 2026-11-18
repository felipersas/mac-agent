import { focusManager } from "@tanstack/react-query";
import { onWindowVisibility } from "./ipc.ts";

/**
 * Tells TanStack Query when nobody is looking, so interval queries stop. The
 * window counts as visible only if the page is visible and the app window has
 * not been hidden to the menu bar (which the webview does not always report).
 */
export function installVisibilityTracking(): () => void {
  let windowVisible = true;
  let stop = () => {};
  focusManager.setEventListener((setFocused) => {
    const update = () => setFocused(windowVisible && document.visibilityState === "visible");
    const stopWindow = onWindowVisibility((visible) => {
      windowVisible = visible;
      update();
    });
    document.addEventListener("visibilitychange", update);
    stop = () => {
      stopWindow();
      document.removeEventListener("visibilitychange", update);
    };
    return stop;
  });
  return () => stop();
}

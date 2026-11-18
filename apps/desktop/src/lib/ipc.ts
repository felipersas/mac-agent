/**
 * Single entry point for talking to the Rust core. Features never import
 * Tauri or the generated bindings directly.
 */
import { events } from "@mac-agent/shared/ipc";

export type {
  AppError,
  CollectionStatus_Serialize as CollectionStatus,
  DiskUsageRecord_Serialize as DiskUsageRecord,
  DiskUsageSnapshot_Serialize as DiskUsageSnapshot,
  Endpoint,
  GapKind,
  GapSegment,
  GroupBy,
  LiveSnapshot_Serialize as LiveSnapshot,
  LoginItemKind,
  LoginItemRecord,
  ProcessMetric,
  ProviderKeyStatus_Serialize as ProviderKeyStatus,
  Resolution,
  SeriesRequest,
  SeriesResponse,
  SeriesTarget,
  SidecarState,
  SystemMetric,
  TopEntry_Serialize as TopEntry,
  TopMetric,
  TopRequest,
} from "@mac-agent/shared/ipc";
export { commands, events } from "@mac-agent/shared/ipc";

/** Calls `listener` when the main window is hidden to the menu bar or shown again. */
export function onWindowVisibility(listener: (visible: boolean) => void): () => void {
  const unlisten = events.windowVisibilityChanged.listen((event) =>
    listener(event.payload.visible),
  );
  return () => {
    void unlisten.then((stop) => stop());
  };
}

/** Message of anything a command can reject with. */
export function errorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    return String(error.message);
  }
  return typeof error === "string" ? error : "Unexpected error";
}

/** Single entry point for talking to the Rust core. Features never import Tauri directly. */
export type { AppError, Endpoint, SidecarState } from "@mac-agent/shared/ipc";
export { commands, events } from "@mac-agent/shared/ipc";

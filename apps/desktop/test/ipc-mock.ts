/**
 * In-memory stand-in for `@/lib/ipc.ts`. Test files install it with:
 *
 *   vi.mock("@/lib/ipc.ts", async (original) => ({
 *     ...(await original<object>()),
 *     ...(await import("<path>/test/ipc-mock.ts")).ipcMock,
 *   }));
 */
import { vi } from "vitest";
import type {
  CollectionStatus,
  LiveSnapshot,
  LoginItemRecord,
  ProviderKeyStatus,
  SeriesRequest,
  SidecarState,
  TopEntry,
  TopRequest,
} from "@/lib/ipc.ts";
import { disk, live, seriesResponse } from "./fixtures.ts";

type Listener<T> = (event: { payload: T }) => void;

function makeEvent<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    listen: vi.fn(async (listener: Listener<T>) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    emit: (payload: T) => {
      for (const listener of listeners) {
        listener({ payload });
      }
    },
  };
}

export const events = {
  sidecarStateChanged: makeEvent<{ state: SidecarState }>(),
  windowVisibilityChanged: makeEvent<{ visible: boolean }>(),
};

export const commands = {
  getSidecarState: vi.fn(async (): Promise<SidecarState> => "starting"),
  getSidecarEndpoint: vi.fn(async () => ({ baseUrl: "http://127.0.0.1:1", token: "t" })),
  retrySidecar: vi.fn(async () => {}),
  liveSnapshot: vi.fn(async (): Promise<LiveSnapshot | null> => live()),
  topConsumers: vi.fn(async (_request: TopRequest): Promise<TopEntry[]> => []),
  querySeries: vi.fn(async (request: SeriesRequest) =>
    seriesResponse([
      [(request.fromMs ?? 0) + 60_000, 10, 20],
      [(request.fromMs ?? 0) + 120_000, 15, 30],
    ]),
  ),
  listLoginItems: vi.fn(async (): Promise<LoginItemRecord[]> => []),
  diskUsage: vi.fn(async () => disk([])),
  collectionStatus: vi.fn(
    async (): Promise<CollectionStatus> => ({
      paused: false,
      lastSampleTs: 1_800_000_000_000,
      dbSizeBytes: 1_610_612_736,
      sampleIntervalMs: 5000,
    }),
  ),
  setCollectionPaused: vi.fn(async (_paused: boolean) => null),
  deleteHistory: vi.fn(async () => null),
  providerKeyStatus: vi.fn(async (): Promise<ProviderKeyStatus[]> => []),
  setProviderKey: vi.fn(
    async (_provider: string, _key: string): Promise<ProviderKeyStatus[]> => [],
  ),
  deleteProviderKey: vi.fn(async (_provider: string): Promise<ProviderKeyStatus[]> => []),
};

export function onWindowVisibility(listener: (visible: boolean) => void): () => void {
  const unlisten = events.windowVisibilityChanged.listen((event) =>
    listener(event.payload.visible),
  );
  return () => {
    void unlisten.then((stop) => stop());
  };
}

export const ipcMock = { commands, events, onWindowVisibility };

/** Back to the default behavior of every command. Call in `beforeEach`. */
export function resetIpc(): void {
  for (const command of Object.values(commands)) {
    command.mockReset();
  }
  for (const event of Object.values(events)) {
    event.listen.mockClear();
  }
}

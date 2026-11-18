import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { commands } from "@/lib/ipc.ts";

const STATUS_KEY = ["settings", "status"] as const;

export function useCollectionStatus() {
  return useQuery({ queryKey: STATUS_KEY, queryFn: () => commands.collectionStatus() });
}

export function useSetPaused() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (paused: boolean) => commands.setCollectionPaused(paused),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
  });
}

/** Removes all history; every cached view is stale afterwards. */
export function useDeleteHistory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => commands.deleteHistory(),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

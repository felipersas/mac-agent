import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type RouterHistory, RouterProvider } from "@tanstack/react-router";
import { useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip.tsx";
import { createAppRouter } from "./router.tsx";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      // Local IPC: failures are not transient, so do not hide them behind retries.
      queries: { retry: false, staleTime: 2000, refetchOnWindowFocus: true },
    },
  });
}

/** The whole app. Tests pass an in-memory history and their own query client. */
export function App(props: { history?: RouterHistory; queryClient?: QueryClient }) {
  const [queryClient] = useState(() => props.queryClient ?? createQueryClient());
  const [router] = useState(() => createAppRouter(props.history));
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

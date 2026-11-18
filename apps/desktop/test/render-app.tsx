import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { App, createQueryClient } from "@/app/providers.tsx";

/** Renders the whole app at `path` with an in-memory router and a fresh query cache. */
export function renderApp(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const queryClient = createQueryClient();
  const view = render(<App history={history} queryClient={queryClient} />);
  return { ...view, history, queryClient };
}

/** Renders one component with a fresh query cache and no router. */
export function renderWithQuery(ui: ReactNode) {
  const queryClient = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { ...render(ui, { wrapper }), queryClient, wrapper };
}

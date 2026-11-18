import { Page } from "@/components/page.tsx";
import { EmptyState } from "@/components/state.tsx";

/** A section whose feature has not been built yet: explains, never errors. */
export function PlaceholderPage({ title, description }: { title: string; description: string }) {
  return (
    <Page title={title}>
      <EmptyState title={`${title} is not available yet`} className="h-full">
        {description}
      </EmptyState>
    </Page>
  );
}

import {
  isLocalProvider,
  PROVIDER_DEFAULTS,
  type ProviderId,
  type ProviderStatus,
  type ProviderTestResult,
  type ProviderSettings as Settings,
} from "@mac-agent/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Panel } from "@/components/page.tsx";
import { ErrorState, LoadingState, SeverityLabel } from "@/components/state.tsx";
import { Button } from "@/components/ui/button.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { agentApi } from "@/lib/agent-client.ts";
import { commands, errorMessage } from "@/lib/ipc.ts";

const PROVIDERS = Object.keys(PROVIDER_DEFAULTS) as ProviderId[];
const STATUS_KEY = ["provider", "status"] as const;
const KEYS_KEY = ["provider", "keys"] as const;

/** Where data goes with a provider, stated before the user commits to it. */
export function destinationText(provider: ProviderId): string {
  if (isLocalProvider(provider)) {
    return "No data leaves this Mac: the model runs locally.";
  }
  const target =
    provider === "openai-compatible"
      ? "the endpoint you configure"
      : PROVIDER_DEFAULTS[provider].label;
  return (
    `Your messages and redacted summaries of this Mac's usage are sent to ${target}. ` +
    "User names, paths under your home folder, host names and credentials are replaced by placeholders first."
  );
}

function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    // Not a <label>: each control names itself, and a label around a group
    // would rename every option in it.
    <div className="flex min-h-10 items-center justify-between gap-4 border-b px-3 py-2">
      <span className="flex flex-col">
        <span>{props.label}</span>
        {props.hint === undefined ? null : (
          <span className="text-text-muted text-xs">{props.hint}</span>
        )}
      </span>
      {props.children}
    </div>
  );
}

const INPUT = "h-7 w-72 rounded-md border bg-bg px-2 font-mono text-xs placeholder:text-text-muted";

function formFor(provider: ProviderId, saved: Settings | null): Settings {
  if (saved?.provider === provider) {
    return saved;
  }
  const defaults = PROVIDER_DEFAULTS[provider];
  return { provider, baseUrl: defaults.baseUrl, models: { ...defaults.models } };
}

function ProviderForm({ status }: { status: ProviderStatus }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Settings>(() =>
    formFor(status.settings?.provider ?? "anthropic", status.settings),
  );
  const [key, setKey] = useState("");
  const [test, setTest] = useState<ProviderTestResult | null>(null);
  const keys = useQuery({ queryKey: KEYS_KEY, queryFn: () => commands.providerKeyStatus() });
  const stored = keys.data?.find((entry) => entry.provider === form.provider);
  const takesKey = !isLocalProvider(form.provider);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: KEYS_KEY });
    // The key reaches the agent over its control channel a moment later.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
  };
  const valid = form.models.fast.trim() !== "" && form.models.reasoning.trim() !== "";
  const save = useMutation({
    mutationFn: async () => {
      // A key is stored first, then the settings, so adding a key alone
      // already leaves the provider usable with its default models.
      if (key.trim() !== "") {
        await commands.setProviderKey(form.provider, key.trim());
        setKey("");
      }
      await agentApi.saveProvider(form);
    },
    onSuccess: refresh,
  });
  const removeKey = useMutation({
    mutationFn: () => commands.deleteProviderKey(form.provider),
    onSuccess: refresh,
  });
  const runTest = useMutation({
    mutationFn: () => agentApi.testProvider(form),
    onSuccess: setTest,
  });
  const failure = save.error ?? removeKey.error ?? runTest.error;

  const change = (patch: Partial<Settings>) => {
    setForm({ ...form, ...patch });
    setTest(null);
  };

  return (
    <>
      <Field label="Provider" hint="You can switch at any time; conversations are kept.">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label="Provider"
          value={form.provider}
          onValueChange={(value) => {
            if (value !== "") {
              setForm(formFor(value as ProviderId, status.settings));
              setKey("");
              setTest(null);
            }
          }}
        >
          {PROVIDERS.map((provider) => (
            <ToggleGroupItem key={provider} value={provider} className="h-7 px-2.5 text-xs">
              {PROVIDER_DEFAULTS[provider].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Field>

      <p className="border-b px-3 py-2 text-text-muted" data-testid="destination">
        {destinationText(form.provider)}
      </p>

      {takesKey ? (
        <Field
          label="API key"
          hint={
            stored?.present === true
              ? `Stored in the macOS Keychain: ${stored.masked ?? "••••"}`
              : "Kept only in the macOS Keychain, never in a file."
          }
        >
          <span className="flex items-center gap-2">
            <input
              type="password"
              autoComplete="off"
              aria-label="API key"
              value={key}
              placeholder={stored?.present === true ? "Replace the stored key" : "Paste the key"}
              onChange={(event) => setKey(event.target.value)}
              className={INPUT}
            />
            {stored?.present === true ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                disabled={removeKey.isPending}
                onClick={() => removeKey.mutate()}
              >
                Remove key
              </Button>
            ) : null}
          </span>
        </Field>
      ) : null}

      {form.provider === "openai-compatible" || form.provider === "ollama" ? (
        <Field
          label="Base URL"
          hint={
            form.provider === "ollama" ? "Where Ollama listens." : "The endpoint's /v1 address."
          }
        >
          <input
            aria-label="Base URL"
            value={form.baseUrl ?? ""}
            placeholder="http://127.0.0.1:1234/v1"
            onChange={(event) =>
              change({ baseUrl: event.target.value === "" ? null : event.target.value })
            }
            className={INPUT}
          />
        </Field>
      ) : null}

      {(["reasoning", "fast"] as const).map((role) => (
        <Field
          key={role}
          label={role === "reasoning" ? "Reasoning model" : "Fast model"}
          hint={
            role === "reasoning" ? "Answers questions and investigates." : "Short, cheap tasks."
          }
        >
          <input
            aria-label={role === "reasoning" ? "Reasoning model" : "Fast model"}
            value={form.models[role]}
            onChange={(event) => change({ models: { ...form.models, [role]: event.target.value } })}
            className={INPUT}
          />
        </Field>
      ))}

      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="h-7"
            disabled={!valid || save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7"
            disabled={!valid || runTest.isPending}
            onClick={() => runTest.mutate()}
          >
            {runTest.isPending ? "Testing…" : "Test connection"}
          </Button>
          <output className="ml-auto" aria-live="polite">
            {status.settings === null ? (
              <SeverityLabel level="warn">Not configured</SeverityLabel>
            ) : status.usable ? (
              <SeverityLabel level="ok">
                In use: {PROVIDER_DEFAULTS[status.settings.provider].label}
              </SeverityLabel>
            ) : (
              <SeverityLabel level="warn">{status.reason}</SeverityLabel>
            )}
          </output>
        </div>
        {test === null ? null : (
          <p role="status" data-testid="test-result">
            <SeverityLabel level={!test.ok ? "crit" : test.toolCalls === false ? "warn" : "ok"}>
              {test.message}
            </SeverityLabel>
          </p>
        )}
        {failure === null ? null : <p role="alert">{errorMessage(failure)}</p>}
      </div>
    </>
  );
}

/** Which model the agent uses, with the key kept in the Keychain. */
export function ProviderSettings() {
  const status = useQuery({ queryKey: STATUS_KEY, queryFn: agentApi.providerStatus });
  return (
    <Panel title="Model provider">
      {status.isPending ? <LoadingState label="Loading provider settings" /> : null}
      {status.isError ? (
        <ErrorState title="The agent is not available">
          Provider settings live in the agent. Check its status in the sidebar and try again.
        </ErrorState>
      ) : null}
      {status.data === undefined ? null : <ProviderForm status={status.data} />}
    </Panel>
  );
}

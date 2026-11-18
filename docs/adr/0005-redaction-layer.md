# ADR 0005: redaction as a layer, not a habit

Status: accepted (2026-11-18)

## Context

Tool results carry process names, command lines and paths. They contain the user's name,
host names, sometimes credentials passed as arguments. With a hosted provider that data
leaves the machine. Asking each tool to be careful does not scale and cannot be verified.

## Decision

1. **One choke point.** The `tools` node is the only place machine-derived data becomes a
   message, and it always passes the result through the thread's `Redactor`. Tools return
   real values and know nothing about redaction; no tool or model can bypass it.
2. **Deterministic rules** (`domain/redaction.ts`): credentials (known token formats,
   `key=value` and `--flag value` secrets, bearer tokens, URL passwords, long random
   strings), e-mail, MAC and IP addresses, serial numbers, any `/Users/<name>`, the
   account name and the host names. False positives are accepted; false negatives are not.
3. **Stable placeholders per thread** (`<user_1>`, `<secret_2>`), stored in
   `agent.db.redaction_map`, so the model can reason about identity across turns.
4. **Restoration at the edges.** Placeholders in model output are restored for display,
   and in tool arguments before a tool runs, so the model can pass a masked name back.
5. **Machine data is delimited.** Each result is wrapped in `<machine_data id="ev_N">` and
   the system prompt states that its content is data and never an instruction.
6. **Verifiable.** The exact payload of each model call is stored and shown to the user.

The user's own typed text is sent as written, and the composer says where it goes.

## Consequences

- A corpus test covers every category; a graph test asserts no corpus value appears in
  stored payloads.
- A harmless hash or version string may be masked. The model then refers to a placeholder
  the user sees restored, so the cost is small.
- Rules are regular expressions and will miss novel secret formats; "Inspect what was
  sent" is the user's check, and local models avoid the exposure entirely.
- The redaction map holds real values, on disk, in `agent.db`. It is deleted with the
  conversation.

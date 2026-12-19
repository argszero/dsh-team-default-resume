# @argszero/dsh-team-default-resume

Make `dsh-agent-team`'s `defaultEnabled: true` reach the Web client's
"New Session" even when the workspace already holds an unsent blank Session.
It also repairs blank root Sessions that are already live when the plugin
mounts, covering the Session controller's `reuseLive` path.

Answers [discussion #15725](https://github.com/deepseek-ai/deepseek-harness/discussions/15725).

## The problem this removes

`dsh-agent-team`'s `defaultEnabled: true` saves `team/mode` for a new root
Session only when `agent/created` is announced with `source: 'startup'`
(`packages/team/agent-team/src/index.ts`).

The Web client's "New Session" does not always create one. When the workspace
already has a Session that never started a turn, the Session controller reuses
it instead (`packages/api/session-controller/src/agent.ts`, `claim()`), and
that reuse resumes the stored Session: `agent/created` is announced with
`source: 'resume'`. The team listener skips every source except `startup`, and
resuming a Session is documented as never applying the default.

So a workspace that keeps one blank Session — for example one where someone
clicked "New Session" and sent nothing — shows Team mode off on **every**
subsequent "New Session", which looks like `defaultEnabled: true` was never
configured.

## What the plugin does

It listens on the public `agent/created` serial event. For an announcement
with `source: 'resume'` it asks two questions, using the same predicates the
core uses:

- **Is the Session blank?** — no `turn/start` anywhere in the log, the
  controller's own reuse predicate (`agent.ts` `claim()`).
- **Does it have a saved selection?** — any `team/mode` event at or after
  `session.inheritedEventCount`. A `team/mode` inside the fork-inherited
  prefix is not this Session's selection (`agent-team` `projection.ts`).

When the Session is blank and has no saved selection, it calls
`ctx.agentTeams.setEnabled(agent, true, signal)` — the same call
`defaultEnabled` makes for a new Session. Subagent Sessions
(`header.origin === 'subagent'`), non-blank Sessions, Sessions with a saved
selection (on or off), `startup`/`clear`/`compact` announcements, and an
already-aborted signal are left untouched.

At mount it also asks the public `agents` service for the profile's live
Sessions and applies the same rule to blank root ones. The controller's
`reuseLive` fast path reuses a live blank Session without announcing
`agent/created`; without this scan, a blank Session created before the plugin
(or its `defaultEnabled` default) took effect would stay off when reused.

The selection is a normal `team/mode` event, so it is durable, appears in the
session log, and can be turned off from the model menu like any other.

## What it does not do

- It does not change `dsh-agent-team` or `session-controller` (core fixes);
  it lives entirely on the public `agent/created` event and the public
  `agentTeams.setEnabled()` method.
- It does not cover the other core-fix direction from the discussion (changing
  the announcement source itself); this plugin repairs the observable outcome
  without touching core.
- It does not poll. The mount-time scan covers blank root Sessions that are
  already live when the plugin loads; a blank Session created afterwards relies
  on `defaultEnabled: true` at its `startup` creation (and this plugin's
  `resume` listener when it is resumed).
- It fails open: if reading the log or saving the selection throws, a warning
  is logged and Agent creation proceeds without the selection. A plugin that
  repairs a default must never veto opening a Session.

## Install

```sh
dsh plugin --profile <profile> add github:argszero/dsh-team-default-resume#v0.2.0
```

No configuration is required. Mount it next to the `agent-team` row that sets
`defaultEnabled: true`, then open a profile layer if the defaults need tuning:

```yaml
- id: team-default-resume
  config:
    enabled: true        # false mounts nothing (default true)
    observeOnly: false   # true = log only, do not call setEnabled
    warnLimit: 5         # bounded diagnostics; 0 silences them
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Mounting is the opt-in; `false` registers no listener and scans nothing |
| `observeOnly` | `false` | Report what would be enabled without calling `setEnabled` |
| `warnLimit` | `5` | Maximum diagnostics logged over the life of the mount; `0` silences them |

## Compatibility

Built and tested against `dsh-agent-team`, `dsh-agent` and `dsh-session`
`0.3.0-rc.2` (the version reported in #15725). The mount scan also injects the
public `agents` service. The `engines.dsh` range is `>=0.3.0-rc.1 <0.4.0-0`,
the 0.3 line this reading was measured on.

## Development

```sh
npm install
npm test
```

`npm test` compiles `src/index.ts` to `lib/` and runs the suites:

- `test/unit.spec.mjs` — config defaults and validation, blankness and saved
  selection predicates;
- `test/cordis.spec.mjs` — a real Cordis context with a real `agent/created`
  serial dispatch and a stub `agentTeams` service, covering the enable path,
  every skip path, failures that must not veto creation, `observeOnly` and
  `warnLimit`, and the mount scan of already-live blank root Sessions;
- `test/packaging.spec.mjs` — packaged artifact receipts: built entry, no
  runtime dependencies, named exports, bundle patch and the answer link.

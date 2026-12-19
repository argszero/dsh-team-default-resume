/**
 * Team default on reused blank Sessions — apply `dsh-agent-team`'s
 * `defaultEnabled` to a stored blank Session reused as a new conversation.
 *
 * ## The gap this closes (dsh discussion #15725)
 *
 * `dsh-agent-team`'s `defaultEnabled: true` registers an `agent/created`
 * listener that skips every source except `startup`. Resuming a Session never
 * applies the default. The Web client's "New Session" reuses the workspace's
 * first unstarted blank Session instead of creating a new one
 * (`session-controller` `claim()`), and that reuse goes through
 * `agents.resume(...)`, so `agent/created` is announced with
 * `source: 'resume'`. A workspace that keeps one unsent blank Session
 * therefore shows Team mode off on every "New Session", as if the option were
 * not set at all.
 *
 * ## What this plugin does
 *
 * On `agent/created` with `source === 'resume'`, for a root Session
 * (`header.origin !== 'subagent'`), it reads the Session log and answers two
 * questions the same way the core does:
 *
 * - **Blank?** — no `turn/start` anywhere in the log, the same predicate the
 *   Session controller uses to decide reuse (`agent.ts` `claim()`).
 * - **Saved selection?** — no `team/mode` event at or after
 *   `session.inheritedEventCount`; events in the fork-inherited prefix are not
 *   this Session's selection (`agent-team` `projection.ts`).
 *
 * When the Session is blank and has no saved selection, it calls the public
 * `ctx.agentTeams.setEnabled(agent, true, signal)`. Announcements that do not
 * match return without touching anything. Failures are logged and swallowed:
 * a plugin that repairs a default must never veto Agent creation.
 *
 * It also scans root Sessions that are already live when the plugin mounts:
 * the session controller's `reuseLive` path reuses a live blank Session without
 * a new `agent/created` announcement, so a blank Session created before the
 * plugin (or its `defaultEnabled`) took effect would otherwise miss the default.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
/** Plugin name used by dsh's plugin loader. */
export declare const name = "team-default-resume";
/** This plugin reads live agents at mount and saves the Team selection through `agentTeams`. */
export declare const inject: string[];
/** Configuration accepted by a mount row; every field is optional. */
export interface Config {
    /** Mounting this plugin is the opt-in; `false` disables the listener. Default `true`. */
    readonly enabled?: boolean;
    /** Report what would be enabled without calling `setEnabled`. Default `false`. */
    readonly observeOnly?: boolean;
    /** Maximum diagnostics logged over the life of the mount; `0` silences them. Default `5`. */
    readonly warnLimit?: number;
}
/** Fully-defaulted configuration. */
export interface ResolvedConfig {
    readonly enabled: boolean;
    readonly observeOnly: boolean;
    readonly warnLimit: number;
}
/** Fill every default so the behaviour can be driven without Cordis. */
export declare function resolveConfig(config?: Config): ResolvedConfig;
/**
 * Validate a mount row.
 *
 * A hand-written Standard Schema value rather than a schema library: the shipped
 * entry then has no runtime dependency at all. An unknown key or a wrong type
 * is a load-time failure with the offending key named, never a silent default.
 */
declare function validate(value: unknown): {
    value: ResolvedConfig;
} | {
    issues: {
        message: string;
    }[];
};
/** Standard Schema descriptor so dsh validates a mount row before `apply`. */
export declare const Config: {
    '~standard': {
        version: 1;
        vendor: string;
        validate: typeof validate;
    };
};
/**
 * Whether a Session log has never started a turn.
 * @param events - events of the Session log, in order.
 * @returns true when no event is a `turn/start`.
 */
export declare function isBlankLog(events: readonly Pick<SessionEvent, 'type'>[]): boolean;
/**
 * Whether the Session has its own saved Team selection.
 * @param events - events of the Session log, in order.
 * @param inheritedEventCount - length of the fork-inherited prefix ignored here.
 * @returns true when a `team/mode` event exists at or after `inheritedEventCount`.
 */
export declare function hasSavedTeamSelection(events: readonly Pick<SessionEvent, 'type' | 'seq'>[], inheritedEventCount: number): boolean;
/** Apply the Team default to resumed blank root Sessions, and to live blank roots at mount. */
export declare function apply(ctx: Context, config?: Config): Promise<void>;
export {};

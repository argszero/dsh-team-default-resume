/**
 * Wiring tests against a real Cordis context, a real `agent/created` serial
 * dispatch and a stub `agentTeams` service implementing the public
 * `setEnabled` method this plugin calls.
 *
 * What these prove:
 *  - the listener is reached by a real serial dispatch through the `inject`
 *    gate;
 *  - at mount, already-live blank root Sessions are enabled too; started,
 *    saved, subagent and inherited-cut cases keep their semantics, and scan
 *    failures are logged without rejecting plugin activation;
 *  - a resumed root Session whose log never started a turn and has no own
 *    `team/mode` event gets `setEnabled(agent, true, signal)`;
 *  - an empty log counts as blank;
 *  - a started Session, a saved selection, a fork-inherited selection,
 *    subagent Sessions, `startup`/`clear`/`compact` sources and an
 *    already-aborted signal are left untouched;
 *  - the signal is forwarded to `setEnabled`;
 *  - a failing log read or a failing `setEnabled` logs a warning and never
 *    rejects the announcement (no veto of Agent creation);
 *  - `observeOnly` reports without enabling; `enabled: false` registers no
 *    listener and scans nothing; `warnLimit` bounds diagnostics; bad config is
 *    rejected at load.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import * as plugin from '../lib/index.js'

function stubTeams() {
  return {
    calls: [],
    failure: undefined,
    async setEnabled(agent, enabled, signal) {
      if (this.failure !== undefined) throw this.failure
      this.calls.push({ agent, enabled, signal })
    },
    isEnabled() {
      return false
    },
  }
}

async function mount(config = {}, { liveAgents = [], setEnabledFailure } = {}) {
  const ctx = new Context()
  const teams = stubTeams()
  teams.failure = setEnabledFailure
  ctx.provide('agents', { list: () => liveAgents })
  ctx.provide('agentTeams', teams)
  const warnings = []
  ctx.logger.exporter({
    levels: { default: 3 },
    export: (message) => {
      if (message.type === 'warn') warnings.push(message.args.map(String).join(' '))
    },
  })
  await ctx.plugin(
    { name: plugin.name, inject: plugin.inject, apply: plugin.apply, Config: plugin.Config },
    config,
  )
  return { ctx, teams, warnings }
}

function makeAgent({ id = 'session-1', events = [], inheritedEventCount = 0, origin, read } = {}) {
  const session = {
    id,
    header: origin === undefined ? {} : { origin },
    inheritedEventCount,
    readEvents: read ?? (async () => events),
  }
  return { id, session }
}

const created = (agent, source = 'resume', signal) => ({
  agent,
  source,
  ...(signal === undefined ? {} : { signal }),
})

const mode = (seq) => ({ type: 'team/mode', seq, data: { enabled: true } })
const turnStart = (seq) => ({ type: 'turn/start', seq, data: { turn: 1 } })

test('a resumed blank root without a saved selection enables Team mode once', async () => {
  const { ctx, teams, warnings } = await mount()
  const agent = makeAgent({ events: [{ type: 'user/message', seq: 0 }] })
  await ctx.serial('agent/created', created(agent, 'resume'))
  assert.equal(teams.calls.length, 1)
  assert.equal(teams.calls[0].agent, agent)
  assert.equal(teams.calls[0].enabled, true)
  assert.equal(teams.calls[0].signal, undefined)
  assert.deepEqual(warnings, [])
})

test('an empty log is blank and enables Team mode', async () => {
  const { ctx, teams } = await mount()
  const agent = makeAgent({ events: [] })
  await ctx.serial('agent/created', created(agent, 'resume'))
  assert.equal(teams.calls.length, 1)
  assert.equal(teams.calls[0].agent, agent)
})

test('a resumed session that has started a turn is left untouched', async () => {
  const { ctx, teams, warnings } = await mount()
  const agent = makeAgent({ events: [{ type: 'user/message', seq: 0 }, turnStart(1)] })
  await ctx.serial('agent/created', created(agent, 'resume'))
  assert.equal(teams.calls.length, 0)
  assert.deepEqual(warnings, [])
})

test('a saved selection at or after the inherited prefix is left untouched', async () => {
  const { ctx, teams } = await mount()
  const off = makeAgent({ events: [{ type: 'team/mode', seq: 0, data: { enabled: false } }] })
  await ctx.serial('agent/created', created(off, 'resume'))
  const on = makeAgent({ id: 'session-2', events: [mode(0)] })
  await ctx.serial('agent/created', created(on, 'resume'))
  assert.equal(teams.calls.length, 0, 'a saved off or on selection is never overwritten')
})

test('a team/mode in the fork-inherited prefix is not a saved selection', async () => {
  const { ctx, teams } = await mount()
  const agent = makeAgent({ events: [mode(0), { type: 'team/task', seq: 1 }], inheritedEventCount: 2 })
  await ctx.serial('agent/created', created(agent, 'resume'))
  assert.equal(teams.calls.length, 1)
  assert.equal(teams.calls[0].agent, agent)
})

test('startup, clear and compact announcements are never touched', async () => {
  const { ctx, teams, warnings } = await mount()
  for (const source of ['startup', 'clear', 'compact']) {
    await ctx.serial('agent/created', created(makeAgent(), source))
  }
  assert.equal(teams.calls.length, 0)
  assert.deepEqual(warnings, [])
})

test('a resumed subagent session is skipped', async () => {
  const { ctx, teams } = await mount()
  await ctx.serial('agent/created', created(makeAgent({ origin: 'subagent' }), 'resume'))
  assert.equal(teams.calls.length, 0)
})

test('an already-aborted signal skips the call', async () => {
  const { ctx, teams, warnings } = await mount()
  const controller = new AbortController()
  controller.abort()
  await ctx.serial('agent/created', created(makeAgent(), 'resume', controller.signal))
  assert.equal(teams.calls.length, 0)
  assert.deepEqual(warnings, [])
})

test('the signal is forwarded to setEnabled', async () => {
  const { ctx, teams } = await mount()
  const controller = new AbortController()
  const agent = makeAgent()
  await ctx.serial('agent/created', created(agent, 'resume', controller.signal))
  assert.equal(teams.calls.length, 1)
  assert.equal(teams.calls[0].signal, controller.signal)
})

test('a failing log read is logged and never rejects the announcement', async () => {
  const { ctx, teams, warnings } = await mount()
  const agent = makeAgent({ read: async () => { throw new Error('log boom') } })
  await ctx.serial('agent/created', created(agent, 'resume'))
  assert.equal(teams.calls.length, 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /team-default-resume: could not read the log of session "session-1"/)
  assert.match(warnings[0], /log boom/)
})

test('a failing setEnabled is logged and never rejects the announcement', async () => {
  const { ctx, teams, warnings } = await mount()
  teams.failure = new Error('persist failed')
  await ctx.serial('agent/created', created(makeAgent(), 'resume'))
  assert.equal(teams.calls.length, 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /team-default-resume: could not enable Team mode on session "session-1"/)
  assert.match(warnings[0], /persist failed/)
})

test('observeOnly reports without calling setEnabled', async () => {
  const { ctx, teams, warnings } = await mount({ observeOnly: true })
  await ctx.serial('agent/created', created(makeAgent(), 'resume'))
  assert.equal(teams.calls.length, 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /would enable Team mode on resumed blank session "session-1"/)
})

test('enabled: false registers no listener and scans nothing', async () => {
  const live = makeAgent({ id: 'live-blank', read: async () => { throw new Error('must not be read by the scan') } })
  const { ctx, teams, warnings } = await mount({ enabled: false }, { liveAgents: [live] })
  const agent = makeAgent({ read: async () => { throw new Error('must not be read') } })
  await ctx.serial('agent/created', created(agent, 'resume'))
  assert.equal(teams.calls.length, 0)
  assert.deepEqual(warnings, [], 'no listener and no scan means no read and no diagnostic')
})

test('warnLimit bounds diagnostics over the life of the mount', async () => {
  const limited = await mount({ observeOnly: true, warnLimit: 1 })
  for (let round = 0; round < 3; round += 1) {
    await limited.ctx.serial('agent/created', created(makeAgent(), 'resume'))
  }
  assert.equal(limited.warnings.length, 1)

  const silent = await mount({ observeOnly: true, warnLimit: 0 })
  await silent.ctx.serial('agent/created', created(makeAgent(), 'resume'))
  assert.equal(silent.teams.calls.length, 0)
  assert.deepEqual(silent.warnings, [])
})

test('a bad mount config is rejected at load time, naming the key', async () => {
  await assert.rejects(async () => {
    await mount({ nope: true })
  }, /unknown config key "nope"/)
})

// ---------------------------------------------------------------------------
// 加载时扫描存活空白根会话（reuseLive）
// ---------------------------------------------------------------------------

test('a live blank root Session is enabled when the plugin mounts', async () => {
  const live = makeAgent({ id: 'live-blank', events: [] })
  const { teams, warnings } = await mount({}, { liveAgents: [live] })
  assert.equal(teams.calls.length, 1)
  assert.equal(teams.calls[0].agent, live)
  assert.equal(teams.calls[0].enabled, true)
  assert.equal(teams.calls[0].signal, undefined)
  assert.deepEqual(warnings, [])
})

test('the mount scan skips started, saved and subagent Sessions, and keeps inherited-cut semantics', async () => {
  const started = makeAgent({ id: 'started', events: [turnStart(0)] })
  const savedOff = makeAgent({ id: 'saved-off', events: [mode(0, false)] })
  const savedOn = makeAgent({ id: 'saved-on', events: [mode(0)] })
  const child = makeAgent({ id: 'child', events: [], origin: 'subagent' })
  const inheritedOff = makeAgent({ id: 'inherited-off', events: [mode(0, false)], inheritedEventCount: 1 })
  const { teams } = await mount({}, { liveAgents: [started, savedOff, savedOn, child, inheritedOff] })
  assert.deepEqual(teams.calls.map((call) => call.agent.id), ['inherited-off'])
})

test('the mount scan reports in observeOnly mode and respects warnLimit', async () => {
  const blank = makeAgent({ id: 'live-blank', events: [] })
  const observed = await mount({ observeOnly: true, warnLimit: 1 }, { liveAgents: [blank] })
  assert.equal(observed.teams.calls.length, 0)
  assert.equal(observed.warnings.length, 1)
  assert.match(observed.warnings[0], /team-default-resume: would enable Team mode on live blank session "live-blank"/)

  const unreadable = makeAgent({ id: 'unreadable', read: async () => { throw new Error('scan read boom') } })
  const silent = await mount({ warnLimit: 0 }, { liveAgents: [unreadable] })
  assert.equal(silent.teams.calls.length, 0)
  assert.deepEqual(silent.warnings, [])
})

test('a scan read failure is logged and does not block enabling later live Sessions', async () => {
  const unreadable = makeAgent({ id: 'unreadable', read: async () => { throw new Error('scan read boom') } })
  const blank = makeAgent({ id: 'live-blank', events: [] })
  const { teams, warnings } = await mount({}, { liveAgents: [unreadable, blank] })
  assert.deepEqual(teams.calls.map((call) => call.agent.id), ['live-blank'])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /team-default-resume: could not read the log of session "unreadable"/)
  assert.match(warnings[0], /scan read boom/)
})

test('a scan setEnabled failure is logged and never rejects plugin load', async () => {
  const blank = makeAgent({ id: 'live-blank', events: [] })
  const { teams, warnings } = await mount({}, {
    liveAgents: [blank],
    setEnabledFailure: new Error('scan persist failed'),
  })
  assert.equal(teams.calls.length, 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /team-default-resume: could not enable Team mode on session "live-blank"/)
  assert.match(warnings[0], /scan persist failed/)
})

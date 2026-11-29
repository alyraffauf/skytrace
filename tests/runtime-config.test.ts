// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { labelviewOrigin } from '../src/config/labelview'
import { expect, it, vi } from 'vitest'
import { did } from './actorFixtures'

const entrypointPath = fileURLToPath(new URL('../container/15-runtime-config.envsh', import.meta.url))
const template = readFileSync(new URL('../container/runtime-config.js.template', import.meta.url), 'utf8')
const variableNames = [
  'SKYTRACE_IGNORE_NO_UNAUTHENTICATED_VALUE',
  'SKYTRACE_MIN_LIST_BLOCKING_VALUE',
  'SKYTRACE_BLOCK_TARGET_DID_VALUE',
  'SKYTRACE_HIDDEN_DIDS_VALUE',
  'SKYTRACE_DONATE_REMINDER_DAYS_VALUE',
  'SKYTRACE_DISABLED_TABS_VALUE',
  'SKYTRACE_LIST_TYPES_VALUE',
  'SKYTRACE_LABELVIEW_URL_VALUE',
]

function runtimeConfig(environment: Record<string, string | undefined>) {
  const output = execFileSync(
    'sh',
    [
      '-c',
      '. "$1"; printf "%s\\0" "$SKYTRACE_IGNORE_NO_UNAUTHENTICATED_VALUE" "$SKYTRACE_MIN_LIST_BLOCKING_VALUE" "$SKYTRACE_BLOCK_TARGET_DID_VALUE" "$SKYTRACE_HIDDEN_DIDS_VALUE" "$SKYTRACE_DONATE_REMINDER_DAYS_VALUE" "$SKYTRACE_DISABLED_TABS_VALUE" "$SKYTRACE_LIST_TYPES_VALUE" "$SKYTRACE_LABELVIEW_URL_VALUE"',
      'runtime-config-test',
      entrypointPath,
    ],
    {
      env: {
        ...process.env,
        SKYTRACE_BLOCK_TARGET_DID: '',
        SKYTRACE_IGNORE_NO_UNAUTHENTICATED: 'true',
        SKYTRACE_MIN_LIST_BLOCKING: '3',
        SKYTRACE_HIDDEN_DIDS: 'did:plc:hidden,did:web:example.com',
        SKYTRACE_DONATE_REMINDER_DAYS: '',
        SKYTRACE_DISABLED_TABS: '',
        SKYTRACE_LIST_TYPES: '',
        SKYTRACE_LABELVIEW_URL: '',
        ...environment,
      },
      encoding: 'utf8',
    },
  )
  const values = output.split('\0')
  const variables = Object.fromEntries(variableNames.map((name, index) => [name, values[index]]))
  const source = template.replace(/\$\{([A-Z_]+)\}/g, (_match, name: string) => variables[name])
  const context = { window: {} as { __SKYTRACE_CONFIG__?: unknown } }
  runInNewContext(source, context)
  return context.window.__SKYTRACE_CONFIG__
}

it.each(['did:plc:example', 'did:web:example.com%3A8443:users:alice'])(
  'emits valid runtime JavaScript for block target %s',
  (did) => {
    expect(runtimeConfig({ SKYTRACE_BLOCK_TARGET_DID: did })).toEqual({
      ignoreNoUnauthenticated: true,
      minListBlocking: 3,
      blockTargetDid: did,
      hiddenDids: ['did:plc:hidden', 'did:web:example.com'],
      donateReminderDays: null,
      disabledTabs: [],
      listTypes: null,
      labelviewUrl: null,
    })
  },
)

it.each([
  '',
  'not-a-did',
  ' did:plc:example',
  'did:plc:example\nnot-a-did',
  'did:plc:example\n"}; window.injected = true; //',
])('disables an invalid block target %j while preserving the rest of runtime config', (did) => {
  expect(runtimeConfig({ SKYTRACE_BLOCK_TARGET_DID: did })).toEqual({
    ignoreNoUnauthenticated: true,
    minListBlocking: 3,
    blockTargetDid: null,
    hiddenDids: ['did:plc:hidden', 'did:web:example.com'],
    donateReminderDays: null,
    disabledTabs: [],
    listTypes: null,
    labelviewUrl: null,
  })
})

it.each([
  ['', []],
  [` ${did},\n did:web:example.com ,, invalid `, [did, 'did:web:example.com']],
  ['did:web:example.com:user%3Aname', ['did:web:example.com:user%3Aname']],
  ['did:plc:example";alert(1)//,did:plc:bad\\value,atproto.com', []],
])('serializes container env value %s as a safe array', (value, expected) => {
  expect(runtimeConfig({ SKYTRACE_HIDDEN_DIDS: value })).toMatchObject({ hiddenDids: expected })
})

it('exposes the configured donation interval and rejects executable input', () => {
  expect(runtimeConfig({ SKYTRACE_DONATE_REMINDER_DAYS: '7' })).toMatchObject({ donateReminderDays: 7 })
  expect(runtimeConfig({ SKYTRACE_DONATE_REMINDER_DAYS: '7;alert(1)' })).toMatchObject({ donateReminderDays: null })
})

it('serializes disabled tab identifiers safely', () => {
  expect(runtimeConfig({ SKYTRACE_DISABLED_TABS: ' feed, blocked-by, bad";alert(1)' })).toMatchObject({
    disabledTabs: ['feed', 'blocked-by'],
  })
})

it.each([
  ['', null],
  ['  ', null],
  [' starter-pack, moderation,curation ', ['starter-pack', 'moderation', 'curation']],
  ['moderation', ['moderation']],
  ['invalid,";alert(1)//', []],
])('serializes list type selection %j safely', (value, expected) => {
  expect(runtimeConfig({ SKYTRACE_LIST_TYPES: value })).toMatchObject({ listTypes: expected })
})

it.each([
  ['http://[::1]:8080', 'http://[::1]:8080'],
  ['https://labels.example:8443', 'https://labels.example:8443'],
  ['https://labels.example";alert(1)//', null],
])('serializes the labelview instance safely', (value, expected) => {
  expect(runtimeConfig({ SKYTRACE_LABELVIEW_URL: value! })).toMatchObject({ labelviewUrl: expected })
})

it('uses the hosted index by default for static and container deployments', () => {
  const context = { window: {} }
  runInNewContext(readFileSync(new URL('../public/runtime-config.js', import.meta.url), 'utf8'), context)
  vi.stubGlobal('window', context.window)
  expect(labelviewOrigin()).toBe('https://labelview.cute.haus')
  for (const [setting, expected] of [
    [undefined, 'https://labelview.cute.haus'],
    ['', undefined],
    ['https://index.example', 'https://index.example'],
  ]) {
    vi.stubGlobal('window', { __SKYTRACE_CONFIG__: runtimeConfig({ SKYTRACE_LABELVIEW_URL: setting }) })
    expect(labelviewOrigin()).toBe(expected)
  }
})

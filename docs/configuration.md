# Runtime configuration

SkyTrace reads its settings from `runtime-config.js`, a file created at startup in the container or edited directly on static hosts. The table below lists every setting and what it does.

## Settings

| Container variable                   | JavaScript property       | Default                       | Effect                                                                                                                                                                                                                              |
| ------------------------------------ | ------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SKYTRACE_IGNORE_NO_UNAUTHENTICATED` | `ignoreNoUnauthenticated` | `false`                       | Shows Feed and Labeled posts for profiles with the `!no-unauthenticated` self-label. Only the exact value `true` enables this.                                                                                                      |
| `SKYTRACE_BLOCK_TARGET_DID`          | `blockTargetDid`          | `null`                        | Hides profiles that block or are blocked by this account. Unset or an invalid DID disables the check.                                                                                                                               |
| `SKYTRACE_HIDDEN_DIDS`               | `hiddenDids`              | `[]`                          | Hides specific profiles. Comma-separated DIDs in the container, trimmed and validated. JavaScript receives an array of strings.                                                                                                     |
| `SKYTRACE_LIST_TYPES`                | `listTypes`               | `null`                        | Comma-separated allowlist: `starter-pack`, `moderation`, `curation`. Unset shows all types.                                                                                                                                         |
| `SKYTRACE_MIN_LIST_BLOCKING`         | `minListBlocking`         | `null`                        | Requires a minimum number of members before a moderation list shows on the Listed On tab. Curation lists stay visible regardless.                                                                                                   |
| `SKYTRACE_DONATE_REMINDER_DAYS`      | `donateReminderDays`      | `null`                        | How often the donate popup reappears, in days. Set to `7` for a weekly reminder. Unset, zero, or out of range disables it entirely.                                                                                                 |
| `SKYTRACE_LABELVIEW_URL`             | `labelviewUrl`            | `https://labelview.cute.haus` | HTTP(S) origin for indexed label lookups. An empty container setting or a static value of `null` disables the index.                                                                                                                |
| `SKYTRACE_DISABLED_TABS`             | `disabledTabs`            | `[]`                          | Hide profile tabs by ID: `feed`, `labels`, `labeled-posts`, `labeling-activity`, `label-values`, `blocking`, `blocked-by`, `lists`, `listed-on`. Unset hides no additional tabs. Disabled tabs redirect to the first available tab. |

To use another index, set `SKYTRACE_LABELVIEW_URL` in the container or `labelviewUrl` in the static host’s `runtime-config.js`. Use the service origin without a path, query, or fragment. The labelview service must allow browser requests from the SkyTrace origin and serve the methods in [the labelview bindings](../src/lexicons/labelview/index.ts).

Disabling labelview hides all four label tabs and list-label sections.

**Account labels** shows events on the account DID and its profile record. **Labeled posts** loads posts from the account's host and sorts the loaded results by post creation time. Labeler profiles gain **Labeling activity** and **Label catalog**, and clicking a linked label opens its active recipients. Empty results reflect the labelview instance's recorded history and backfill progress.

Set `SKYTRACE_LIST_TYPES=starter-pack,moderation,curation` to choose which list types appear on Lists and Listed On. For example, `SKYTRACE_LIST_TYPES=moderation` shows only moderation lists. On static hosts, set `listTypes: ['moderation']` in `runtime-config.js`.

Unset or blank defaults to all types, including custom purposes. An explicit selection excludes custom purposes. Values are case-sensitive and whitespace is trimmed. Unknown values are ignored; a nonblank value with no recognized types hides all known lists. Direct list pages remain accessible, and unavailable records still show error rows.

## How precedence works

Explicit hiding beats instance-level blocking, which beats a profile's opt-out. If an account is explicitly listed in `SKYTRACE_HIDDEN_DIDS`, SkyTrace skips the block check and shows the hidden profile message immediately.

Hidden profiles show the same block message whether you look them up by handle or DID.

## Settings details

### Minimum list blocking

`SKYTRACE_MIN_LIST_BLOCKING` accepts integers from `0` to `9007199254740991`. Anything outside that range falls back to `null` (disabled). A value of `0` still triggers the fetch but accepts any nonnegative member count.

When SkyTrace can't load the member count for a list, it hides the list on Listed On and shows a membership error instead.

### Donate reminders

Set `SKYTRACE_DONATE_REMINDER_DAYS` to any integer from `1` through `400`. The popup checks `localStorage` on profile and list pages and records when it last appeared. Visitors who have never seen the popup see it immediately.

## FAQ template

The FAQ page lives at [src/content/faq.md](../src/content/faq.md) and gets filled with runtime values by [FaqPage.tsx](../src/pages/FaqPage.tsx) before rendering.

Sections can be conditionally included using `<!-- if NAME -->` and `<!-- endif -->`. Supported condition names:

- `opt-out-enabled` / `opt-out-disabled` — whether a block target is configured
- `minimum-enabled` / `minimum-disabled` — whether a minimum blocker count is set

Template placeholders:

- `{{optOutAccountUrl}}` — the block target's Bluesky profile URL
- `{{minimumBlocking}}` — the formatted minimum count
- `{{blockingAccounts}}` — `account blocks` for one, `accounts block` for more

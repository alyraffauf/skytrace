# SkyTrace

SkyTrace is a free, open source viewer for public Bluesky and AT Protocol moderation records. Look up an account or list by handle, DID, AT URI, or link from Bluesky, Witchsky, Blacksky, mu, Red Dwarf, or parfait. Without signing in, you can view an account's identity history, labels and who applied them, and blocks and verifications it has issued and received. Account pages list the moderation lists, curation lists, and starter packs the account is on or has published. Labeler accounts include issued labeling activity and a catalog of emitted labels.

SkyTrace also provides label pages, list pages, and an FAQ page that adapts to the instance's settings. The home page summarizes network-wide moderation activity over the past seven complete UTC days. The app runs in the browser and fetches public data directly from account PDS hosts and AT Protocol services. Before it shows a record, SkyTrace checks the record's canonical CBOR hash against its CID and validates the record against its lexicon schema. SkyTrace hides deleted accounts and records that are deleted, unreachable, or invalid.

## Pages

| Page    | Path                     | Contents                                                                                                                                                                                                                                                                                       |
| ------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home    | `/`                      | Account search and weekly network-wide counts for blocks, lists, list additions and removals, list blocks, starter packs, verifications, and active labelers.                                                                                                                                  |
| Account | `/profile/$actor`        | Account header and tabs for identity and handle history, received and issued verifications, labels on the account and its posts and lists, received and issued blocks, and listed-on and published lists for each enabled list type. Labeler accounts add issued activity and a label catalog. |
| Label   | `/label/$labeler/$value` | Label definition in the header and tabs for accounts, posts, and lists that carry the label.                                                                                                                                                                                                   |
| List    | `/list/$did/$rkey`       | List details in the header, including member count and public block subscription count for moderation lists, and tabs for members and labels.                                                                                                                                                  |
| FAQ     | `/faq`                   | Answers about what SkyTrace shows and where data comes from, adapted to the instance's settings.                                                                                                                                                                                               |

Tabbed pages store the selected tab in the `section` query parameter. Paged lists load more items as you scroll.

## Run locally

Install [Bun](https://bun.sh/), install dependencies, and start the development server:

```sh
bun install
bun run dev
```

The Vite development server listens at `http://localhost:5173` and serves `/config.js` from the current environment variables.

## Check changes

Run the full check suite:

```sh
bun run check
```

This command runs `oxlint --deny-warnings`, `prettier --check .`, `tsc --noEmit`, `bun test`, and `vite build`. To format files with Prettier, run `bun run format`. See [package.json](package.json) for all scripts.

## Build and serve

Build the static bundle into `dist/` and start the production server:

```sh
bun run build
bun run serve
```

`bun run serve` runs [server.ts](server.ts) on the port set in `PORT`, which defaults to `3000`.

## Update labelview lexicons

The labelview lexicon schemas live in `lexicons/town/aly/labelview/`. After you edit a schema file, regenerate the TypeScript bindings in `src/lexicons/`:

```sh
bun run generate:lexicons
```

Normal builds use the bindings already checked into `src/lexicons/`.

## Regenerate the images

[scripts/generate-images.tsx](scripts/generate-images.tsx) renders `public/og.png`, the link preview image drawn from the home page's hero, and the PNG app icons in `public/icons/` from `public/favicon.svg`. After you change the logo, the favicon, or the colors in `src/index.css`, update the script or the favicon and run:

```sh
bun run generate:images
```

## Production server

At startup, [server.ts](server.ts) reads the environment once, renders `/config.js`, and loads `dist/index.html` into memory. The server handles requests in three ways:

- `/config.js` returns the startup-rendered JavaScript with `Cache-Control: no-store`.
- Any other path that matches an existing file inside `dist/`, except `/`, returns that file. Files under `/assets/` carry fingerprinted names, so they are cached for a year as immutable. Everything else is served with `Cache-Control: no-cache`. Path normalization keeps file lookups inside `dist/`.
- All other paths return `dist/index.html`. App routes (`/`, `/faq`, `/profile/…`, `/label/…/…`, `/list/…/…`) return `200`, and any other path returns `404`, which the app shows as a not-found page. Account, label, and list pages also send `X-Robots-Tag: noindex`, so search engines do not index the people SkyTrace shows. When `SKYTRACE_SITE_URL` is set, the server rewrites `/og.png` to an absolute URL and adds `og:url` and canonical link tags for the requested path.

## Run the container

The [Containerfile](Containerfile) builds the app and bundles `server.ts` into one file, then runs it on a slim Bun image that listens on port `80`. GitHub Actions builds the image and pushes it to `ghcr.io/alyraffauf/skytrace` on every push to `main`. To build and run it yourself with Podman or Docker:

```sh
podman build -t skytrace .
podman run -p 8080:80 -e SKYTRACE_SITE_URL=https://skytrace.example skytrace
```

Pass any setting from [Configuration](#configuration) with `-e`. The server reads settings once at startup, so restart the container after you change them.

## Configuration

`parseConfig` in [runtime-config.ts](runtime-config.ts) reads the `SKYTRACE_*` environment variables below and renders them into `/config.js` as `window.SKYTRACE_CONFIG`. `server.ts` reads the environment once at startup, and `bun run dev` reads it on each request to `/config.js`. Invalid values fall back to their defaults: counts must be plain digits, and service and site URLs must be origins with no path, query, fragment, or credentials. For `SKYTRACE_DONATE_URL`, an empty or invalid value turns donations off.

| Variable                              | Default                                | Effect                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SKYTRACE_MODLIST_THRESHOLD`          | `0`                                    | Minimum number of public block subscriptions from `app.bsky.graph.listblock` records that a moderation list needs to appear under **Listed on** on account pages. A moderation list subscription can block or mute, and only block subscriptions are public records. `0` shows all moderation lists. Direct list pages ignore this threshold. |
| `SKYTRACE_RESPECT_NO_UNAUTHENTICATED` | `false`                                | When set to `true`, SkyTrace hides labeled posts by accounts whose profile carries the `!no-unauthenticated` self-label. The filter applies on account pages, label pages, and labeler activity.                                                                                                                                              |
| `SKYTRACE_BLOCK_TARGET_DID`           | unset                                  | DID of an account whose blocks control profile visibility. Accounts that block this DID, or that this DID blocks, show an unavailable notice instead of their profile page.                                                                                                                                                                   |
| `SKYTRACE_HIDDEN_DIDS`                | unset                                  | Comma-separated DIDs whose profile pages show an unavailable notice. SkyTrace ignores invalid DIDs. This setting takes precedence over `SKYTRACE_BLOCK_TARGET_DID`.                                                                                                                                                                           |
| `SKYTRACE_LIST_TYPES`                 | `moderation,starter-pack,curation`     | Comma-separated list types shown on account pages. SkyTrace ignores unknown values. A non-empty value with no recognized types hides all list sections on account pages. Direct list pages stay accessible.                                                                                                                                   |
| `SKYTRACE_LABELVIEW`                  | `https://labelview.cute.haus`          | `http` or `https` origin, with no path, for the labelview label index.                                                                                                                                                                                                                                                                        |
| `SKYTRACE_CONSTELLATION`              | `https://constellation.microcosm.blue` | `http` or `https` origin, with no path, for the Constellation backlink index.                                                                                                                                                                                                                                                                 |
| `SKYTRACE_SLINGSHOT`                  | `https://slingshot.aly.town`           | `http` or `https` origin, with no path, for the Slingshot record and identity cache.                                                                                                                                                                                                                                                          |
| `SKYTRACE_CDN`                        | `https://cdn.bsky.app`                 | `http` or `https` origin, with no path, for the image CDN.                                                                                                                                                                                                                                                                                    |
| `SKYTRACE_TYPEAHEAD`                  | `https://typeahead.waow.tech`          | `http` or `https` origin, with no path, for the account typeahead service.                                                                                                                                                                                                                                                                    |
| `SKYTRACE_UFOS`                       | `https://ufos-api.microcosm.blue`      | `http` or `https` origin, with no path, for the UFOs service that supplies weekly counts for the home page.                                                                                                                                                                                                                                   |
| `SKYTRACE_DONATE_URL`                 | `https://ko-fi.com/alyraffauf`         | `http` or `https` destination URL for the **Donate** button. When unset, SkyTrace uses the default. An empty or invalid value hides the button and disables the reminder popup.                                                                                                                                                               |
| `SKYTRACE_DONATE_REMINDER`            | `0`                                    | Days between donation reminder popups on pages other than the home page, from `1` to `400`. `0` turns reminders off. Reminders also require a valid `SKYTRACE_DONATE_URL`.                                                                                                                                                                    |
| `SKYTRACE_SITE_URL`                   | unset                                  | Public `http` or `https` origin, with no path, where SkyTrace is served, such as `https://skytrace.aly.town`. When set, `server.ts` rewrites `/og.png` to an absolute URL and adds `og:url` and canonical link tags to `index.html`.                                                                                                          |

## Data sources

The browser sends unauthenticated HTTP GET requests directly to public services. Six service URLs have defaults that you can override in [Configuration](#configuration).

| Service                           | Default host                      | Used for                                                                                                                                                                          |
| --------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Slingshot                         | `slingshot.aly.town`              | Resolves handles and DIDs and fetches individual records by AT URI.                                                                                                               |
| Constellation                     | `constellation.microcosm.blue`    | Indexes backlinks for received blocks, moderation list block subscriptions, list memberships, and received verifications.                                                         |
| labelview                         | `labelview.cute.haus`             | Indexes label history, labeled posts and lists, labeler activity and catalogs, active label targets, and active labelers for the home page.                                       |
| UFOs                              | `ufos-api.microcosm.blue`         | Supplies weekly network-wide counts for blocks, lists, list entries, list blocks, starter packs, and verifications, plus daily block counts on the home page.                     |
| Typeahead                         | `typeahead.waow.tech`             | Supplies account search suggestions, identified with the `X-Client: skytrace` header.                                                                                             |
| Bluesky CDN                       | `cdn.bsky.app`                    | Serves avatars, blurred header banners, post images, and link preview thumbnails.                                                                                                 |
| Account PDS                       | Resolved per account              | Lists an account's issued blocks, published lists, starter packs, and issued verifications. Reports repository status and serves video blobs, caption blobs, and the PDS favicon. |
| PLC directory and `did:web` hosts | `plc.directory` or the DID's host | Supply handle history, account creation dates for `did:plc` accounts, and fallback PDS lookup when Slingshot rejects a DID with an invalid handle.                                |

A list membership counts only when the `app.bsky.graph.listitem` record lives in the list owner's repository. A moderation list subscription can block or mute accounts on the list, and only block subscriptions are public records, so moderation list subscriber counts reflect block subscriptions only.

## Upgrade from the previous SkyTrace

This version replaces the previous React app and its nginx image. Existing deployments and links keep working:

- **Links:** the app redirects the previous addresses to their new form. Profile tabs move from the path to the `section` parameter (`/profile/alice.test/blocked-by` becomes `/profile/alice.test?section=blocks-received`), `/label/{labeler}?value={value}` becomes `/label/{labeler}/{value}`, and label and list links that name an account by handle resolve to its DID.
- **Container:** the image still listens on port `80`, so `-p 8080:80` keeps working. It now runs a Bun server instead of nginx.
- **Settings:** four settings have new names. The previous names still work when the new one is unset, and the server prints a warning for each at startup.

| Previous name                        | New name                              | Change                                                                                                                          |
| ------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `SKYTRACE_MIN_LIST_BLOCKING`         | `SKYTRACE_MODLIST_THRESHOLD`          | None.                                                                                                                           |
| `SKYTRACE_DONATE_REMINDER_DAYS`      | `SKYTRACE_DONATE_REMINDER`            | None.                                                                                                                           |
| `SKYTRACE_LABELVIEW_URL`             | `SKYTRACE_LABELVIEW`                  | An empty value no longer turns the label index off; it falls back to the default.                                               |
| `SKYTRACE_IGNORE_NO_UNAUTHENTICATED` | `SKYTRACE_RESPECT_NO_UNAUTHENTICATED` | The opposite meaning. With neither set, SkyTrace now shows posts from accounts that ask to stay hidden from logged-out viewers. |

These parts of the previous version are gone:

- `SKYTRACE_DISABLED_TABS`. The server warns if it is set and otherwise ignores it.
- The account Feed tab. SkyTrace shows posts only where they carry labels.
- Static hosting with an editable `runtime-config.js`. SkyTrace now needs `server.ts`, which renders `/config.js` from the environment.

## License

[AGPL-3.0-only](LICENSE.md).

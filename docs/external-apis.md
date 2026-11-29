# External APIs used by SkyTrace

SkyTrace runs in the browser. Every request below uses HTTP GET. XRPC method names expand to `/xrpc/{method}` on the named host. Request fields are URL query parameters. Responses are JSON unless the entry specifies a media type.

The shapes below describe the fields SkyTrace sends, validates, or reads. A trailing `?` marks an optional field. DIDs, handles, NSIDs, AT URIs, CIDs, timestamps, and opaque cursors are strings on the wire. To fetch another page, send the returned cursor back to the same method with the same filters. Array parameters use repeated query keys.

## Slingshot

Host: `slingshot.aly.town`. SkyTrace resolves an actor before loading their profile, and fetches individual records by URI when rendering posts, lists, profiles, and labeler declarations.

| XRPC method                              | Query                       | Response                                         |
| ---------------------------------------- | --------------------------- | ------------------------------------------------ |
| `blue.microcosm.identity.resolveMiniDoc` | `identifier: handle or DID` | `{ did, handle, pds: URL, signing_key: string }` |
| `blue.microcosm.repo.getRecordByUri`     | `at_uri: AT URI`            | `{ uri, cid, value: record object }`             |

SkyTrace checks that the returned record URI matches the request and computes the CID from the record contents. The verified PDS origin from identity resolution supplies the host for repository paging. [Identity client](../src/data/api/identity.ts) · [Record client](../src/data/api/repository.ts)

## Actor search

Host: `typeahead.waow.tech`. SkyTrace searches after the user types at least two characters, strips a leading `@`, and sends the header `X-Client: skytrace`.

| XRPC method                            | Query                 | Response fields used                                                |
| -------------------------------------- | --------------------- | ------------------------------------------------------------------- |
| `app.bsky.actor.searchActorsTypeahead` | `q: string, limit: 8` | `{ actors: [{ did, handle, displayName?: string, avatar?: URL }] }` |

The browser can load an avatar from the image URL supplied by the search service. [Search client](../src/data/api/actorSearch.ts)

## Constellation

Host: `constellation.microcosm.blue`. A backlink identifies the repository record that points to the requested subject. SkyTrace turns each returned DID, collection, and record key into an AT URI for hydration.

| XRPC method                              | Query                                                                                        | Response                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `blue.microcosm.links.getBacklinks`      | `subject: URI, source: string, did?: DID[], limit: integer, reverse: false, cursor?: string` | `{ records: [{ did, collection: NSID, rkey: string }], total: integer, cursor?: string or null }` |
| `blue.microcosm.links.getBacklinksCount` | `subject: URI, source: string`                                                               | `{ total: integer }`                                                                              |

| Value of `source`                  | Relationship                          |
| ---------------------------------- | ------------------------------------- |
| `app.bsky.graph.block:subject`     | A block targeting an account          |
| `app.bsky.graph.listblock:subject` | A block subscription targeting a list |
| `app.bsky.graph.listitem:list`     | An entry belonging to a list          |
| `app.bsky.graph.listitem:subject`  | A list entry naming an account        |

SkyTrace uses counts for display badges and looks up individual records to verify relationships. [Backlink client](../src/data/api/backlinks.ts)

## labelview

The default host is `labelview.cute.haus`. Operators can change the origin with `labelviewUrl`. Disabling the index hides the label tabs and list-label sections. All methods in this table use the prefix `town.aly.labelview.`. [Configuration](configuration.md) · [Client](../src/data/api/labelview.ts) · [Generated schemas](../src/lexicons/labelview/types/town/aly/labelview)

| Method              | Query used by SkyTrace                                                                                                       | Response                                        | Used by                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| `getSubjectEvents`  | `subject: DID or AT URI, cursor?: string`. The client also accepts `labeler?: DID[]` and `reverse?: boolean`.                | `{ events: LabelEvent[], cursor?: string }`     | Account label history, post and list labels     |
| `getLabeledRecords` | `did: DID, collection: "app.bsky.feed.post", limit: 12, cursor?: string`                                                     | `{ records: LabeledRecord[], cursor?: string }` | Labeled posts                                   |
| `getLabelerEvents`  | `labeler: DID, cursor?: string`                                                                                              | `{ events: LabelEvent[], cursor?: string }`     | Labeling activity                               |
| `getLabelerValues`  | `labeler: DID, cursor?: string`                                                                                              | `{ values: LabelValue[], cursor?: string }`     | Label catalog                                   |
| `getLabelTargets`   | `labeler: DID, value: string, type: ["account"], collection: ["app.bsky.feed.post", "app.bsky.graph.list"], cursor?: string` | `{ targets: ActiveTarget[], cursor?: string }`  | Accounts, posts, and lists with an active label |

```ts
type LabelEvent = {
  id: number
  labelerDid: string
  subjectUri: string
  subjectCid?: string
  value: string
  negated: boolean
  createdAt: string
  expiresAt?: string
  receivedAt: string
  batchPosition: number
  upstreamSequence: number
  sequence?: number
  rawLabel?: { $bytes: string }
  signature?: { $bytes: string }
}

type LabeledRecord = {
  uri: string
  did: string
  collection: string
  rkey: string
  latestLabelAt: string
  cid?: string
  createdAt?: string
  deleted?: boolean
}

type LabelValue = {
  value: string
  latestActivityAt: string
  firstSeenAt?: string
  appliedCount?: number
  negatedCount?: number
}

type ActiveTarget = {
  subject: string
  subjectCid?: string
  latestActivityAt: string
}
```

A negated event records a removal. Catalog counts describe indexed events. The targets endpoint returns active recipients, with the timestamp of the newest application that still applies. An empty history means the index has no matching events. The client also defines `getRepoCollections(did, includeDeleted?)`, returning `{ collections: [{ collection: NSID, count: integer }] }`. No current page calls it.

## Account PDS

Host: the account’s PDS origin from identity resolution. SkyTrace enumerates repository records for feeds, lists, and graph relationships. Single-record hydration goes through Slingshot.

| XRPC method                    | Query                                                                          | Response                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `com.atproto.repo.listRecords` | `repo: DID, collection: NSID, limit: integer, reverse: false, cursor?: string` | `{ records: [{ uri, cid, value: record object }], cursor?: string }`                                     |
| `com.atproto.sync.getBlob`     | `did: DID, cid: CID`                                                           | Raw blob bytes. The video player uses the record’s video MIME type and requests caption blobs as tracks. |

[Repository client](../src/data/api/repository.ts) · [Media URLs](../src/lib/cdn.ts) · [Post media](../src/components/feed/PostContent.tsx)

## DID documents and PLC history

Slingshot handles ordinary DID and handle resolution. When it returns `400 InvalidRequest` with `Failed to get DID doc's handle` for a DID, SkyTrace reads the DID document to recover the PDS. Opening **Account details** also reads the PLC audit log or the web DID document, depending on the DID method.

| Host and path                                                                                                            | When requested                                | Response fields used                                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `https://plc.directory/{did}`                                                                                            | PDS recovery for a PLC DID                    | DID document with `id` and `service?: [{ id, type, serviceEndpoint }]`                         |
| `https://plc.directory/{did}/log/audit`                                                                                  | Account details for a PLC DID                 | `[{ createdAt, nullified?: boolean, operation: { alsoKnownAs?: string[], handle?: string } }]` |
| `https://{domain}/.well-known/did.json` for a domain DID, or `https://{domain}/{path}/did.json` for a path-based web DID | PDS recovery or account aliases for a web DID | DID document with `id, alsoKnownAs?: string[], service?: [{ id, type, serviceEndpoint }]`      |

For PDS recovery, SkyTrace verifies the document ID and uses the PDS service endpoint. It displays the identity with `handle.invalid` when handle verification failed. For PLC history it skips nullified operations and derives former handles from earlier operations. [DID resolvers](../src/data/api/didDocumentResolver.ts) · [Account details](../src/data/actors/actorData.ts) · [PLC history parser](../src/data/api/plcHistory.ts)

## Bluesky image CDN

Host: `cdn.bsky.app`. The browser loads `GET /img/{transform}/plain/{did}/{cid}@webp` and receives WebP image bytes. SkyTrace uses `avatar` for avatars and `feed_thumbnail` for inline post images. Opening an image follows the `feed_fullsize` link. [Image URL builder](../src/lib/cdn.ts)

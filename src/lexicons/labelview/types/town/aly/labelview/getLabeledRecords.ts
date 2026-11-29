import type {} from '@atcute/lexicons';
import * as v from '@atcute/lexicons/validations';
import type {} from '@atcute/lexicons/ambient';

const _mainSchema = /*#__PURE__*/ v.query(
	"town.aly.labelview.getLabeledRecords",
	{
		"params": /*#__PURE__*/ v.object(
			{
				/**
				 * Optional collection NSID filter (for example app.bsky.feed.post or app.bsky.graph.list).
				 */
				"collection": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.nsidString()),
				/**
				 * Opaque continuation cursor bound to this query.
				 */
				"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
				/**
				 * Repository DID whose labeled records to list.
				 */
				"did": /*#__PURE__*/ v.didString(),
				/**
				 * Include records confirmed deleted or belonging to inactive repositories.
				 * @default false
				 */
				"includeDeleted": /*#__PURE__*/ v.optional(
					/*#__PURE__*/ v.boolean(),
					false
				),
				/**
				 * Maximum results per page.
				 * @minimum 1
				 * @maximum 200
				 * @default 50
				 */
				"limit": /*#__PURE__*/ v.optional(
					/*#__PURE__*/ v.constrain(
						/*#__PURE__*/ v.integer(),
						[/*#__PURE__*/ v.integerRange(1, 200)]
					),
					50
				),
				/**
				 * Return records oldest-first instead of newest-first.
				 * @default false
				 */
				"reverse": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.boolean(), false),
			}
		),
		"output": {
			"type": "lex",
			"schema": /*#__PURE__*/ v.object(
				{
					"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
					get "records"() {
						return /*#__PURE__*/ v.array(recordSchema)
					},
				}
			),
		}
	}
);
const _recordSchema = /*#__PURE__*/ v.object({
	"$type": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.literal("town.aly.labelview.getLabeledRecords#record")),
	"cid": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.cidString()),
	"collection": /*#__PURE__*/ v.nsidString(),
	"createdAt": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.datetimeString()),
	"deleted": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.boolean()),
	"did": /*#__PURE__*/ v.didString(),
	"latestLabelAt": /*#__PURE__*/ v.datetimeString(),
	"rkey": /*#__PURE__*/ v.recordKeyString(),
	"uri": /*#__PURE__*/ v.resourceUriString(),
});
type main$schematype = typeof _mainSchema;
type record$schematype = typeof _recordSchema;

export interface mainSchema extends main$schematype {}

export interface recordSchema extends record$schematype {}
export const mainSchema = _mainSchema as mainSchema;
export const recordSchema = _recordSchema as recordSchema;

export interface Record extends v.InferInput<typeof recordSchema> {}

export interface $params extends v.InferInput<mainSchema['params']> {}

export interface $output extends v.InferXRPCBodyInput<mainSchema['output']> {}
declare module '@atcute/lexicons/ambient' {
	interface XRPCQueries {
		"town.aly.labelview.getLabeledRecords": mainSchema;
	}
}

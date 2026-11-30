import type {} from '@atcute/lexicons';
import * as v from '@atcute/lexicons/validations';
import type {} from '@atcute/lexicons/ambient';

const _mainSchema = /*#__PURE__*/ v.query(
	"town.aly.labelview.getLabelTargets",
	{
		"params": /*#__PURE__*/ v.object(
			{
				/**
				 * Optional repeatable collection NSID filter for record targets (for example app.bsky.feed.post or app.bsky.graph.list). Combine with type=account to include accounts alongside selected collections.
				 */
				"collection": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.array(/*#__PURE__*/ v.nsidString())),
				/**
				 * Opaque continuation cursor bound to this query.
				 */
				"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
				/**
				 * DID of the labeler that issued the label.
				 */
				"labeler": /*#__PURE__*/ v.didString(),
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
				 * Optional repeatable target kind filter ('account' and/or 'record'). Omitting both type and collection includes accounts and all record collections.
				 */
				"type": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.array(/*#__PURE__*/ v.string<"account" | "record" | (string & {})>())),
				/**
				 * Exact label value to match.
				 * @minLength 1
				 */
				"value": /*#__PURE__*/ v.constrain(
					/*#__PURE__*/ v.string(),
					[/*#__PURE__*/ v.stringLength(1)]
				),
			}
		),
		"output": {
			"type": "lex",
			"schema": /*#__PURE__*/ v.object(
				{
					/**
					 * Opaque cursor for the next page; absent when all matching targets have been returned.
					 */
					"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
					get "targets"() {
						return /*#__PURE__*/ v.array(targetSchema)
					},
				}
			),
		}
	}
);
const _targetSchema = /*#__PURE__*/ v.object(
	{
		"$type": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.literal("town.aly.labelview.getLabelTargets#target")),
		/**
		 * Creation timestamp of the newest indexed application that is still active on this target.
		 */
		"latestActivityAt": /*#__PURE__*/ v.datetimeString(),
		/**
		 * Account DID or record AT-URI.
		 */
		"subject": /*#__PURE__*/ v.genericUriString(),
		/**
		 * Optional version CID for record targets.
		 */
		"subjectCid": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.cidString()),
	}
);
type main$schematype = typeof _mainSchema;
type target$schematype = typeof _targetSchema;

export interface mainSchema extends main$schematype {}

export interface targetSchema extends target$schematype {}
export const mainSchema = _mainSchema as mainSchema;
export const targetSchema = _targetSchema as targetSchema;

export interface Target extends v.InferInput<typeof targetSchema> {}

export interface $params extends v.InferInput<mainSchema['params']> {}

export interface $output extends v.InferXRPCBodyInput<mainSchema['output']> {}
declare module '@atcute/lexicons/ambient' {
	interface XRPCQueries {
		"town.aly.labelview.getLabelTargets": mainSchema;
	}
}

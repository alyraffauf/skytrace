import type {} from '@atcute/lexicons';
import * as v from '@atcute/lexicons/validations';
import type {} from '@atcute/lexicons/ambient';

const _labelValueSchema = /*#__PURE__*/ v.object(
	{
		"$type": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.literal("town.aly.labelview.getLabelerValues#labelValue")),
		/**
		 * Number of mirrored non-negated label events with this value.
		 * @minimum 0
		 */
		"appliedCount": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.integer()),
		/**
		 * Creation timestamp of the earliest mirrored event with this value.
		 */
		"firstSeenAt": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.datetimeString()),
		/**
		 * Creation timestamp of the latest mirrored event with this value.
		 */
		"latestActivityAt": /*#__PURE__*/ v.datetimeString(),
		/**
		 * Number of mirrored negation (removal) events with this value.
		 * @minimum 0
		 */
		"negatedCount": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.integer()),
		/**
		 * Exact label value.
		 * @minLength 1
		 */
		"value": /*#__PURE__*/ v.constrain(
			/*#__PURE__*/ v.string(),
			[/*#__PURE__*/ v.stringLength(1)]
		),
	}
);
const _mainSchema = /*#__PURE__*/ v.query(
	"town.aly.labelview.getLabelerValues",
	{
		"params": /*#__PURE__*/ v.object(
			{
				/**
				 * Opaque continuation cursor bound to this query.
				 */
				"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
				/**
				 * DID of the labeler whose emitted label values to list.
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
			}
		),
		"output": {
			"type": "lex",
			"schema": /*#__PURE__*/ v.object(
				{
					/**
					 * Opaque cursor for the next page; absent when all emitted values have been returned.
					 */
					"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
					get "values"() {
						return /*#__PURE__*/ v.array(labelValueSchema)
					},
				}
			),
		}
	}
);
type labelValue$schematype = typeof _labelValueSchema;
type main$schematype = typeof _mainSchema;

export interface labelValueSchema extends labelValue$schematype {}

export interface mainSchema extends main$schematype {}
export const labelValueSchema = _labelValueSchema as labelValueSchema;
export const mainSchema = _mainSchema as mainSchema;

export interface LabelValue extends v.InferInput<typeof labelValueSchema> {}

export interface $params extends v.InferInput<mainSchema['params']> {}

export interface $output extends v.InferXRPCBodyInput<mainSchema['output']> {}
declare module '@atcute/lexicons/ambient' {
	interface XRPCQueries {
		"town.aly.labelview.getLabelerValues": mainSchema;
	}
}

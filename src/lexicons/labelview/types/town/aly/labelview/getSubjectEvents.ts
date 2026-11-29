import type {} from '@atcute/lexicons';
import * as v from '@atcute/lexicons/validations';
import type {} from '@atcute/lexicons/ambient';
import * as TownAlyLabelviewGetLabelerEvents from "./getLabelerEvents.js";

const _mainSchema = /*#__PURE__*/ v.query(
	"town.aly.labelview.getSubjectEvents",
	{
		"params": /*#__PURE__*/ v.object(
			{
				/**
				 * Opaque continuation cursor bound to this query.
				 */
				"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
				/**
				 * Optional repeatable filter restricting results to specific labeler DIDs.
				 */
				"labeler": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.array(/*#__PURE__*/ v.didString())),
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
				 * Return events oldest-first instead of newest-first.
				 * @default false
				 */
				"reverse": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.boolean(), false),
				/**
				 * Target DID or record AT-URI.
				 */
				"subject": /*#__PURE__*/ v.genericUriString(),
			}
		),
		"output": {
			"type": "lex",
			"schema": /*#__PURE__*/ v.object(
				{
					"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
					get "events"() {
						return /*#__PURE__*/ v.array(TownAlyLabelviewGetLabelerEvents.labelEventSchema)
					},
				}
			),
		}
	}
);
type main$schematype = typeof _mainSchema;

export interface mainSchema extends main$schematype {}
export const mainSchema = _mainSchema as mainSchema;

export interface $params extends v.InferInput<mainSchema['params']> {}

export interface $output extends v.InferXRPCBodyInput<mainSchema['output']> {}
declare module '@atcute/lexicons/ambient' {
	interface XRPCQueries {
		"town.aly.labelview.getSubjectEvents": mainSchema;
	}
}

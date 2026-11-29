import type {} from '@atcute/lexicons';
import * as v from '@atcute/lexicons/validations';
import type {} from '@atcute/lexicons/ambient';

const _collectionCountSchema = /*#__PURE__*/ v.object(
	{
		"$type": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.literal("town.aly.labelview.getRepoCollections#collectionCount")),
		"collection": /*#__PURE__*/ v.nsidString(),
		/**
		 * @minimum 0
		 */
		"count": /*#__PURE__*/ v.integer(),
	}
);
const _mainSchema = /*#__PURE__*/ v.query(
	"town.aly.labelview.getRepoCollections",
	{
		"params": /*#__PURE__*/ v.object(
			{
				/**
				 * Repository DID to summarize.
				 */
				"did": /*#__PURE__*/ v.didString(),
				/**
				 * Include confirmed-deleted records in collection counts.
				 * @default false
				 */
				"includeDeleted": /*#__PURE__*/ v.optional(
					/*#__PURE__*/ v.boolean(),
					false
				),
			}
		),
		"output": {
			"type": "lex",
			"schema": /*#__PURE__*/ v.object(
				{
					get "collections"() {
						return /*#__PURE__*/ v.array(collectionCountSchema)
					},
				}
			),
		}
	}
);
type collectionCount$schematype = typeof _collectionCountSchema;
type main$schematype = typeof _mainSchema;

export interface collectionCountSchema extends collectionCount$schematype {}

export interface mainSchema extends main$schematype {}
export const collectionCountSchema = _collectionCountSchema as collectionCountSchema;
export const mainSchema = _mainSchema as mainSchema;

export interface CollectionCount extends v.InferInput<typeof collectionCountSchema> {}

export interface $params extends v.InferInput<mainSchema['params']> {}

export interface $output extends v.InferXRPCBodyInput<mainSchema['output']> {}
declare module '@atcute/lexicons/ambient' {
	interface XRPCQueries {
		"town.aly.labelview.getRepoCollections": mainSchema;
	}
}

import type {} from '@atcute/lexicons';
import * as v from '@atcute/lexicons/validations';
import type {} from '@atcute/lexicons/ambient';

const _labelEventSchema = /*#__PURE__*/ v.object(
	{
		"$type": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.literal("town.aly.labelview.getLabelerEvents#labelEvent")),
		/**
		 * Position of the label within its frame.
		 * @minimum 0
		 */
		"batchPosition": /*#__PURE__*/ v.integer(),
		/**
		 * When the labeler created the label.
		 */
		"createdAt": /*#__PURE__*/ v.datetimeString(),
		/**
		 * When the label stops applying; absent for permanent labels.
		 */
		"expiresAt": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.datetimeString()),
		/**
		 * Stable storage row identifier.
		 * @minimum 1
		 */
		"id": /*#__PURE__*/ v.constrain(
			/*#__PURE__*/ v.integer(),
			[/*#__PURE__*/ v.integerRange(1)]
		),
		/**
		 * DID of the labeler that originated the label.
		 */
		"labelerDid": /*#__PURE__*/ v.didString(),
		/**
		 * True when this label negates a previous one.
		 */
		"negated": /*#__PURE__*/ v.boolean(),
		/**
		 * Base64 of the label's exact CBOR encoding as delivered (source, optional negation or version, timestamp text and unknown fields included); absent for rows stored before this field was introduced.
		 */
		"rawLabel": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.bytes()),
		/**
		 * When the mirror received the label.
		 */
		"receivedAt": /*#__PURE__*/ v.datetimeString(),
		/**
		 * Relay sequence number of the frame carrying the label; absent when the label was backfilled from the labeler's own stream.
		 * @minimum 1
		 */
		"sequence": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.constrain(
			/*#__PURE__*/ v.integer(),
			[/*#__PURE__*/ v.integerRange(1)]
		)),
		/**
		 * Base64 signature bytes as reported by the labeler; absent when unsigned. Signatures are stored as delivered and are not validated by this service.
		 */
		"signature": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.bytes()),
		/**
		 * CID of the labeled record version; absent when the labeler reported none.
		 */
		"subjectCid": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
		/**
		 * at-uri of the labeled resource, or a DID for account-wide labels.
		 */
		"subjectUri": /*#__PURE__*/ v.string(),
		/**
		 * Sequence number in the labeler's own firehose.
		 */
		"upstreamSequence": /*#__PURE__*/ v.integer(),
		/**
		 * The label value.
		 */
		"value": /*#__PURE__*/ v.string(),
	}
);
const _mainSchema = /*#__PURE__*/ v.query(
	"town.aly.labelview.getLabelerEvents",
	{
		"params": /*#__PURE__*/ v.object(
			{
				/**
				 * Continuation cursor from a previous response; bound to the labeler.
				 */
				"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
				/**
				 * DID of the labeler whose events are requested.
				 */
				"labeler": /*#__PURE__*/ v.didString(),
				/**
				 * Maximum number of events to return.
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
					 * Cursor for the next page; absent when all events have been returned. Stable while newer events arrive.
					 */
					"cursor": /*#__PURE__*/ v.optional(/*#__PURE__*/ v.string()),
					get "events"() {
						return /*#__PURE__*/ v.array(labelEventSchema)
					},
				}
			),
		}
	}
);
type labelEvent$schematype = typeof _labelEventSchema;
type main$schematype = typeof _mainSchema;

export interface labelEventSchema extends labelEvent$schematype {}

export interface mainSchema extends main$schematype {}
export const labelEventSchema = _labelEventSchema as labelEventSchema;
export const mainSchema = _mainSchema as mainSchema;

export interface LabelEvent extends v.InferInput<typeof labelEventSchema> {}

export interface $params extends v.InferInput<mainSchema['params']> {}

export interface $output extends v.InferXRPCBodyInput<mainSchema['output']> {}
declare module '@atcute/lexicons/ambient' {
	interface XRPCQueries {
		"town.aly.labelview.getLabelerEvents": mainSchema;
	}
}

/**
 * Public keys of the organisations that witness this ledger.
 *
 * These are PINNED in the app on purpose. The verify page never takes a key from
 * the server it is checking: whoever controls that server could hand out a key of
 * their own and "witness" a rewritten ledger.
 *
 * To add or rotate a witness: the witness prints its public key at startup
 * (also at GET /public-key on its service). Put it here and in the API's
 * WITNESS_KEYS, then redeploy. Publish it somewhere independent too.
 */
export const WITNESS_PINS: Record<string, string> = {
  "other-ngo": "6kRCNxpvVexThCKLD0HHRi6MJWyvD23MDJyqjZ9UrdQ", // demo key, from WITNESS_SEED=dev-witness-seed
};

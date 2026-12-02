import { randomUUID } from "crypto"

import PlaceModel from "../../Place/model"
import { PlaceAttributes } from "../../Place/types"

/**
 * Persist a newly created place, resolving the case where its derived id is already taken.
 *
 * A place id is derived from the deployment that creates it (see `deterministicPlaceId`), so a row
 * with that id can only have been created by this same deployment earlier:
 *
 * - That row is still enabled: the deployment already has its place and this is a repeated
 *   delivery. Nothing is written and `false` is returned, leaving the row, its counters and its
 *   curation untouched.
 * - That row is disabled (replaced, undeployed, opted out or moderated): a retired identity is
 *   never bound to a deployment again, so the row is left as it is and the place is created under
 *   a random id instead, which is what happened before ids were derived. `place.id` is rewritten
 *   in that case, so callers must read the id back after this returns.
 *
 * The check runs after the insert was refused, never before it: the insert waits for a concurrent
 * transaction creating the same id to commit, so two deliveries cannot both find the id free. Run
 * it inside the caller's transaction.
 *
 * @returns whether a place was created.
 */
export async function insertNewPlace(
  place: PlaceAttributes,
  attributes: Array<keyof PlaceAttributes>
): Promise<boolean> {
  const inserted = await PlaceModel.insertPlace(place, attributes)
  if (inserted.length > 0) {
    return true
  }

  const [existing] = await PlaceModel.findByIds([place.id])
  if (existing && !existing.disabled) {
    return false
  }

  place.id = randomUUID()
  await PlaceModel.insertPlace(place, attributes)
  return true
}

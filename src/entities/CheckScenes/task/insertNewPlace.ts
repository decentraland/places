import { randomUUID } from "crypto"

import PlaceModel from "../../Place/model"
import { PlaceAttributes } from "../../Place/types"

/**
 * Persist a newly created place, resolving the case where its derived id is already taken.
 *
 * A place id is derived from the deployment that creates it (see `deterministicPlaceId`), so the
 * row holding that id was created by this same deployment earlier. What that means depends on the
 * kind of place and on the state of the row:
 *
 * - The row is disabled (replaced, undeployed, opted out or moderated), for any kind of place: a
 *   retired identity is never bound to a deployment again, so the row is left as it is and the
 *   place is created under a random id instead, which is what happened before ids were derived.
 * - The row is enabled and the place belongs to a world: world deployments are serialised by the
 *   world lock, and a repeated delivery whose place still stands on these parcels updates it
 *   instead of creating one. An enabled row holding the id is therefore the place this deployment
 *   created that has since moved off these parcels through later in-situ redeployments. It is left
 *   untouched and the place is created under a random id, as it was before ids were derived.
 * - The row is enabled and the place belongs to Genesis City: nothing serialises Genesis City
 *   deployments, so this is how a repeated or concurrent delivery of the deployment shows up.
 *   Nothing is written and `false` is returned, leaving the row, its counters and its curation
 *   untouched; this is what keeps two concurrent deliveries from creating twin places.
 *
 * `place.id` is rewritten whenever a random id is used, so callers must read the id back after
 * this returns.
 *
 * The check runs after the insert was refused, never before it: the insert waits for a concurrent
 * transaction creating the same id to commit, so two deliveries cannot both find the id free. Run
 * it inside the caller's transaction.
 *
 * @returns whether a place was created. Always true for a world place.
 */
export async function insertNewPlace(
  place: PlaceAttributes,
  attributes: Array<keyof PlaceAttributes>
): Promise<boolean> {
  const inserted = await PlaceModel.insertPlace(place, attributes)
  if (inserted.length > 0) {
    return true
  }

  if (!place.world) {
    const [existing] = await PlaceModel.findByIds([place.id])
    if (existing && !existing.disabled) {
      return false
    }
  }

  const derivedId = place.id
  place.id = randomUUID()
  const retried = await PlaceModel.insertPlace(place, attributes)
  if (retried.length === 0) {
    throw new Error(
      `Could not create a place for deployment ${place.deployment_id}: the insert under the random id ${place.id}, used because ${derivedId} is taken, wrote no row`
    )
  }
  return true
}

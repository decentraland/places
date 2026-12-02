import { v5 as uuidv5 } from "uuid"

/**
 * Derive the id a place is created with from the deployment that creates it, so every service
 * indexing the same deployments arrives at the same id without coordinating.
 *
 * - Genesis City: `uuid v5(URL namespace, "<entity id>")`
 * - World scene: `uuid v5(URL namespace, "<world id>:<entity id>")`
 *
 * The entity id is hashed verbatim: `Qm…` content ids are case-sensitive, so it is never
 * lowercased or trimmed. Only the world name is lowercased, which is the `world_id` already stored
 * on world places.
 *
 * This is the id of a place at creation only. A later deployment that updates the place in situ
 * keeps the id, so a place's id generally derives from the first deployment that created it, not
 * from the one it currently serves.
 */
export function deterministicPlaceId(
  entityId: string,
  worldName?: string | null
): string {
  const name = worldName ? `${worldName.toLowerCase()}:${entityId}` : entityId
  return uuidv5(name, uuidv5.URL)
}

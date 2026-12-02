import database from "decentraland-gatsby/dist/entities/Database/database"

import { placeGenesisPlaza } from "../../src/__data__/placeGenesisPlaza"
import CheckScenesModel from "../../src/entities/CheckScenes/model"
import { DeploymentToSqs } from "../../src/entities/CheckScenes/task/consumer"
import { extractSceneJsonData } from "../../src/entities/CheckScenes/task/extractSceneJsonData"
import { handleWorldUndeployment } from "../../src/entities/CheckScenes/task/handleWorldUndeployment"
import { insertNewPlace } from "../../src/entities/CheckScenes/task/insertNewPlace"
import { processEntityId } from "../../src/entities/CheckScenes/task/processEntityId"
import { taskRunnerSqs } from "../../src/entities/CheckScenes/task/taskRunnerSqs"
import {
  CheckSceneLogs,
  CheckSceneLogsTypes,
} from "../../src/entities/CheckScenes/types"
import PlaceModel from "../../src/entities/Place/model"
import { deterministicPlaceId } from "../../src/entities/Place/placeId"
import { DisabledReason, PlaceAttributes } from "../../src/entities/Place/types"
import {
  createWorldContentEntityScene,
  createWorldDeploymentMessage,
} from "../fixtures/deploymentEvent"
import { createWorldUndeploymentEvent } from "../fixtures/undeploymentEvent"
import { cleanTables, closeTestDb, initTestDb } from "../setup/db"

jest.mock("../../src/entities/CheckScenes/task/processEntityId")
jest.mock("../../src/entities/CheckScenes/task/extractSceneJsonData")
jest.mock("../../src/entities/CheckScenes/task/fetchWorldActiveScenes", () => ({
  fetchWorldActiveScenes: jest.fn(async () => ({
    deploymentIds: [],
    positions: [],
  })),
  fetchWorldActiveScenesAtPositions: jest.fn(async () => ({
    deploymentIds: [],
    positions: [],
  })),
}))

jest.mock("../../src/entities/Slack/utils", () => ({
  notifyDowngradeRating: jest.fn(),
  notifyUpgradingRating: jest.fn(),
  notifyError: jest.fn(),
  notifyNewPlace: jest.fn(),
  notifyUpdatePlace: jest.fn(),
  notifyDisablePlaces: jest.fn(),
}))

jest.mock("../../src/entities/CheckScenes/utils", () => ({
  ...jest.requireActual("../../src/entities/CheckScenes/utils"),
  updateGenesisCityManifest: jest.fn(),
  fetchNameOwner: jest.fn().mockResolvedValue(undefined),
}))

const mockProcessEntityId = processEntityId as jest.MockedFunction<
  typeof processEntityId
>
const mockExtractSceneJsonData = extractSceneJsonData as jest.MockedFunction<
  typeof extractSceneJsonData
>

type Delivery = {
  entityId: string
  timestamp: number
  base: string
  /** Omitted for a Genesis City deployment. */
  worldName?: string
  /** When the worlds content server emitted the event; defaults to the entity timestamp. */
  emittedAt?: number
}

async function deliver({
  entityId,
  timestamp,
  base,
  worldName,
  emittedAt,
}: Delivery): Promise<void> {
  const scene = createWorldContentEntityScene({
    worldName,
    title: `Scene ${entityId}`,
    base,
    parcels: [base],
  })
  scene.timestamp = timestamp
  if (!worldName) {
    delete scene.metadata.worldConfiguration
  }

  mockProcessEntityId.mockResolvedValueOnce(scene)
  mockExtractSceneJsonData.mockResolvedValueOnce({
    creator: null,
    runtimeVersion: null,
  })

  const message = createWorldDeploymentMessage()
  const job = {
    ...message,
    entity: { ...message.entity, entityId },
    ...(emittedAt === undefined ? {} : { timestamp: emittedAt }),
  } as DeploymentToSqs
  await taskRunnerSqs(job)
}

async function allPlaces(): Promise<PlaceAttributes[]> {
  return (await database.query(
    `SELECT * FROM places ORDER BY created_at ASC`
  )) as PlaceAttributes[]
}

async function findPlace(id: string): Promise<PlaceAttributes | undefined> {
  const rows = (await database.query(`SELECT * FROM places WHERE id = $1`, [
    id,
  ])) as PlaceAttributes[]
  return rows[0]
}

async function deploymentLogs(entityId: string): Promise<CheckSceneLogs[]> {
  return (await database.query(
    `SELECT * FROM ${CheckScenesModel.tableName} WHERE entity_id = $1`,
    [entityId]
  )) as CheckSceneLogs[]
}

/** Give a place the state creators and curators accumulate on it over time. */
async function accumulateEngagement(id: string): Promise<void> {
  await database.query(
    `UPDATE places
     SET likes = 7, dislikes = 2, favorites = 5, highlighted = TRUE, ranking = 3
     WHERE id = $1`,
    [id]
  )
}

function engagementOf(place: PlaceAttributes | undefined) {
  return {
    likes: place?.likes,
    dislikes: place?.dislikes,
    favorites: place?.favorites,
    highlighted: place?.highlighted,
    ranking: place?.ranking,
  }
}

const ACCUMULATED = {
  likes: 7,
  dislikes: 2,
  favorites: 5,
  highlighted: true,
  ranking: 3,
}

describe("when places are created with ids derived from their deployment", () => {
  const deployedAt = Date.parse("2026-09-01T10:00:00.000Z")

  beforeAll(async () => {
    await initTestDb()
  })

  afterAll(async () => {
    await closeTestDb()
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await cleanTables()
  })

  describe("and the deployment belongs to a world", () => {
    const worldName = "Harbour-Ids.DCL.eth"
    const entityId = "bafkreiworldidsentity"
    let derivedId: string
    let delivery: Delivery

    beforeEach(async () => {
      derivedId = deterministicPlaceId(entityId, "harbour-ids.dcl.eth")
      delivery = { worldName, entityId, timestamp: deployedAt, base: "0,0" }
      await deliver(delivery)
      await accumulateEngagement(derivedId)
    })

    it("should create the place under the id derived from the lowercased world name and the entity id", async () => {
      const places = await allPlaces()
      expect(places.map((place) => place.id)).toEqual([derivedId])
    })

    describe("and the same event is delivered again", () => {
      beforeEach(async () => {
        await deliver(delivery)
      })

      it("should keep a single enabled place under the derived id", async () => {
        const places = await allPlaces()
        expect(places.map(({ id, disabled }) => ({ id, disabled }))).toEqual([
          { id: derivedId, disabled: false },
        ])
      })

      it("should keep the likes, favorites and curation of the place", async () => {
        expect(engagementOf(await findPlace(derivedId))).toEqual(ACCUMULATED)
      })
    })

    describe("and a later deployment replaced the place before the event is delivered again", () => {
      beforeEach(async () => {
        // Overlaps two places, so it lands on a new row and retires both.
        await deliver({
          worldName,
          entityId: "bafkreiworldidsneighbour",
          timestamp: deployedAt + 1_000,
          base: "1,0",
        })
        const replacement = createWorldContentEntityScene({
          worldName,
          title: "Replacement",
          base: "0,0",
          parcels: ["0,0", "1,0"],
        })
        replacement.timestamp = deployedAt + 2_000
        mockProcessEntityId.mockResolvedValueOnce(replacement)
        mockExtractSceneJsonData.mockResolvedValueOnce({
          creator: null,
          runtimeVersion: null,
        })
        const message = createWorldDeploymentMessage()
        await taskRunnerSqs({
          ...message,
          entity: { ...message.entity, entityId: "bafkreiworldidsreplacement" },
        })

        await deliver(delivery)
      })

      it("should leave the replaced place retired", async () => {
        const place = await findPlace(derivedId)
        expect(place?.disabled).toBe(true)
        expect(place?.disabled_reason).toBe(DisabledReason.OVERWRITTEN)
      })

      it("should not create another place for the replaced deployment", async () => {
        const places = await allPlaces()
        expect(
          places.filter((place) => place.deployment_id === entityId)
        ).toHaveLength(1)
        expect(places).toHaveLength(3)
      })
    })

    describe("and the event is delivered again after its enabled place moved to other parcels", () => {
      let places: PlaceAttributes[]

      beforeEach(async () => {
        // What later single-overlap redeployments leave behind: the row still enabled, serving a
        // newer deployment on parcels the original no longer overlaps.
        await database.query(
          `UPDATE places
           SET base_position = '9,9', positions = '{"9,9"}', deployment_id = 'bafkreilaterentity',
               title = 'Moved', deployed_at = deployed_at + interval '1 hour'
           WHERE id = $1`,
          [derivedId]
        )
        await deliver(delivery)
        places = await allPlaces()
      })

      it("should leave the place that moved enabled and exactly as it was", async () => {
        const moved = await findPlace(derivedId)
        expect({
          disabled: moved?.disabled,
          title: moved?.title,
          deployment_id: moved?.deployment_id,
          positions: moved?.positions,
        }).toEqual({
          disabled: false,
          title: "Moved",
          deployment_id: "bafkreilaterentity",
          positions: ["9,9"],
        })
        expect(engagementOf(moved)).toEqual(ACCUMULATED)
      })

      it("should create a new enabled place under a random v4 id instead of skipping the deployment", () => {
        const created = places.filter((place) => place.id !== derivedId)
        expect(
          created.map(({ disabled, deployment_id, positions, likes }) => ({
            disabled,
            deployment_id,
            positions,
            likes,
          }))
        ).toEqual([
          {
            disabled: false,
            deployment_id: entityId,
            positions: ["0,0"],
            likes: 0,
          },
        ])
        expect(created[0].id).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        )
      })
    })

    describe("and a moderator disabled the place before the event is delivered again", () => {
      let places: PlaceAttributes[]

      beforeEach(async () => {
        await PlaceModel.updateDisabled(
          derivedId,
          true,
          DisabledReason.MODERATION
        )
        await deliver(delivery)
        places = await allPlaces()
      })

      it("should leave the moderated place disabled with its engagement intact", async () => {
        const moderated = await findPlace(derivedId)
        expect(moderated?.disabled).toBe(true)
        expect(moderated?.disabled_reason).toBe(DisabledReason.MODERATION)
        expect(engagementOf(moderated)).toEqual(ACCUMULATED)
      })

      it("should create the place the delivery asks for under a different id, as it did before ids were derived", () => {
        const created = places.filter((place) => place.id !== derivedId)
        expect(
          created.map(({ disabled, deployment_id, likes, highlighted }) => ({
            disabled,
            deployment_id,
            likes,
            highlighted,
          }))
        ).toEqual([
          {
            disabled: false,
            deployment_id: entityId,
            likes: 0,
            highlighted: false,
          },
        ])
      })
    })

    describe("and the world is undeployed and the same entity is published again", () => {
      let places: PlaceAttributes[]

      beforeEach(async () => {
        await handleWorldUndeployment(
          createWorldUndeploymentEvent(worldName, {
            timestamp: deployedAt + 60_000,
          })
        )
        await deliver({ ...delivery, emittedAt: deployedAt + 120_000 })
        places = await allPlaces()
      })

      it("should leave the undeployed place retired with its engagement intact", async () => {
        const retired = await findPlace(derivedId)
        expect(retired?.disabled).toBe(true)
        expect(retired?.disabled_reason).toBe(DisabledReason.UNDEPLOYMENT)
        expect(engagementOf(retired)).toEqual(ACCUMULATED)
      })

      it("should create one enabled place for the new publication under a different id", () => {
        const created = places.filter((place) => place.id !== derivedId)
        expect(
          created.map(({ disabled, deployment_id, likes }) => ({
            disabled,
            deployment_id,
            likes,
          }))
        ).toEqual([{ disabled: false, deployment_id: entityId, likes: 0 }])
      })
    })

    describe("and the same event is delivered twice at once after the place was retired", () => {
      let places: PlaceAttributes[]

      beforeEach(async () => {
        await PlaceModel.updateDisabled(
          derivedId,
          true,
          DisabledReason.MODERATION
        )
        await Promise.all([deliver(delivery), deliver(delivery)])
        places = await allPlaces()
      })

      it("should create a single enabled place, the world lock ordering the two deliveries", () => {
        expect(places.filter((place) => !place.disabled)).toHaveLength(1)
        expect(places).toHaveLength(2)
      })
    })
  })

  describe("and the deployment belongs to Genesis City", () => {
    const entityId = "QmGenesisIdsEntityCaseSensitive"
    let derivedId: string
    let delivery: Delivery

    beforeEach(() => {
      derivedId = deterministicPlaceId(entityId)
      delivery = { entityId, timestamp: deployedAt, base: "40,40" }
    })

    describe("and the event is delivered once", () => {
      beforeEach(async () => {
        await deliver(delivery)
      })

      it("should create the place under the id derived from the entity id", async () => {
        const places = await allPlaces()
        expect(places.map((place) => place.id)).toEqual([derivedId])
      })
    })

    describe("and the same event is delivered twice at once", () => {
      let outcomes: PromiseSettledResult<void>[]
      let places: PlaceAttributes[]
      let logs: CheckSceneLogs[]

      beforeEach(async () => {
        outcomes = await Promise.allSettled([
          deliver(delivery),
          deliver(delivery),
        ])
        places = await allPlaces()
        logs = await deploymentLogs(entityId)
      })

      it("should not fail either delivery", () => {
        expect(outcomes.map((outcome) => outcome.status)).toEqual([
          "fulfilled",
          "fulfilled",
        ])
      })

      it("should end with a single enabled place under the derived id", () => {
        expect(places.map(({ id, disabled }) => ({ id, disabled }))).toEqual([
          { id: derivedId, disabled: false },
        ])
      })

      it("should log the place as created exactly once", () => {
        expect(
          logs.filter((log) => log.action === CheckSceneLogsTypes.NEW)
        ).toHaveLength(1)
      })
    })

    describe("and the event is delivered again while its place is enabled", () => {
      beforeEach(async () => {
        await deliver(delivery)
        await accumulateEngagement(derivedId)
        await deliver(delivery)
      })

      it("should keep a single place with its likes, favorites and curation", async () => {
        const places = await allPlaces()
        expect(places.map((place) => place.id)).toEqual([derivedId])
        expect(engagementOf(places[0])).toEqual(ACCUMULATED)
      })
    })

    describe("and the event is delivered again after its enabled place moved to other parcels", () => {
      let logs: CheckSceneLogs[]

      beforeEach(async () => {
        await deliver(delivery)
        await accumulateEngagement(derivedId)
        // What a chain of later in-place updates leaves behind: the row still enabled, serving a
        // newer deployment on parcels the original no longer overlaps.
        await database.query(
          `UPDATE places
           SET base_position = '41,41', positions = '{"41,41"}', deployment_id = 'QmLaterEntity',
               title = 'Moved', deployed_at = deployed_at + interval '1 hour'
           WHERE id = $1`,
          [derivedId]
        )
        await database.query(
          `UPDATE place_positions SET base_position = '41,41', position = '41,41'`
        )
        await deliver(delivery)
        logs = await deploymentLogs(entityId)
      })

      it("should leave the enabled place exactly as it was", async () => {
        const places = await allPlaces()
        expect(
          places.map(({ id, disabled, title, deployment_id, positions }) => ({
            id,
            disabled,
            title,
            deployment_id,
            positions,
          }))
        ).toEqual([
          {
            id: derivedId,
            disabled: false,
            title: "Moved",
            deployment_id: "QmLaterEntity",
            positions: ["41,41"],
          },
        ])
        expect(engagementOf(places[0])).toEqual(ACCUMULATED)
      })

      it("should log the repeated delivery as avoided", () => {
        expect(logs.map((log) => log.action).sort()).toEqual([
          CheckSceneLogsTypes.AVOID,
          CheckSceneLogsTypes.NEW,
        ])
      })
    })

    describe("and a moderator disabled the place before the event is delivered again", () => {
      let places: PlaceAttributes[]

      beforeEach(async () => {
        await deliver(delivery)
        await accumulateEngagement(derivedId)
        await PlaceModel.updateDisabled(
          derivedId,
          true,
          DisabledReason.MODERATION
        )
        await deliver(delivery)
        places = await allPlaces()
      })

      it("should leave the moderated place disabled with its engagement intact", async () => {
        const moderated = await findPlace(derivedId)
        expect(moderated?.disabled).toBe(true)
        expect(moderated?.disabled_reason).toBe(DisabledReason.MODERATION)
        expect(engagementOf(moderated)).toEqual(ACCUMULATED)
      })

      it("should create the place the delivery asks for under a different id, as it did before ids were derived", () => {
        const created = places.filter((place) => place.id !== derivedId)
        expect(
          created.map(({ disabled, deployment_id, likes }) => ({
            disabled,
            deployment_id,
            likes,
          }))
        ).toEqual([{ disabled: false, deployment_id: entityId, likes: 0 }])
      })
    })

    describe("and a later deployment updated the place in situ before the event is delivered again", () => {
      beforeEach(async () => {
        await deliver(delivery)
        await deliver({
          entityId: "QmGenesisIdsReplacement",
          timestamp: deployedAt + 1_000,
          base: "40,40",
        })
        await deliver(delivery)
      })

      it("should keep the single place the two deployments share", async () => {
        const places = await allPlaces()
        expect(
          places.map(({ id, disabled, deployment_id }) => ({
            id,
            disabled,
            deployment_id,
          }))
        ).toEqual([
          {
            id: derivedId,
            disabled: false,
            deployment_id: "QmGenesisIdsReplacement",
          },
        ])
      })
    })
  })
  // bin/rebuildWorldPlaces.ts inserts new places this way: no transaction is open, so the
  // statements run on the shared pool rather than on a transaction's own client. A Genesis City
  // place is used here so the enabled-row branch, which worlds never take, is exercised as well.
  describe("and a place is inserted outside a transaction", () => {
    const attributes: Array<keyof PlaceAttributes> = [
      "title",
      "positions",
      "base_position",
      "content_rating",
      "disabled",
      "disabled_at",
      "disabled_reason",
      "created_at",
      "updated_at",
      "deployed_at",
      "world",
      "world_name",
      "world_id",
      "deployment_id",
    ]
    const entityId = "bafkreirebuildidsentity"
    let derivedId: string
    let place: PlaceAttributes

    beforeEach(() => {
      derivedId = deterministicPlaceId(entityId)
      place = {
        ...placeGenesisPlaza,
        id: derivedId,
        deployment_id: entityId,
      }
    })

    describe("and no row holds the derived id", () => {
      let created: boolean

      beforeEach(async () => {
        created = await insertNewPlace(place, attributes)
      })

      it("should create the place under the derived id", async () => {
        expect(created).toBe(true)
        expect(place.id).toBe(derivedId)
        expect((await allPlaces()).map(({ id }) => id)).toEqual([derivedId])
      })
    })

    describe("and an enabled row holds the derived id", () => {
      let created: boolean

      beforeEach(async () => {
        await insertNewPlace({ ...place }, attributes)
        created = await insertNewPlace(place, attributes)
      })

      it("should create nothing", async () => {
        expect(created).toBe(false)
        expect((await allPlaces()).map(({ id }) => id)).toEqual([derivedId])
      })
    })

    describe("and a disabled row holds the derived id", () => {
      let created: boolean

      beforeEach(async () => {
        await insertNewPlace({ ...place }, attributes)
        await PlaceModel.updateDisabled(
          derivedId,
          true,
          DisabledReason.UNDEPLOYMENT
        )
        created = await insertNewPlace(place, attributes)
      })

      it("should create the place under a different id and leave the retired row disabled", async () => {
        const places = await allPlaces()
        expect(created).toBe(true)
        expect(place.id).not.toBe(derivedId)
        expect(
          places
            .map(({ id, disabled }) => ({ id, disabled }))
            .sort((a, b) => Number(b.disabled) - Number(a.disabled))
        ).toEqual([
          { id: derivedId, disabled: true },
          { id: place.id, disabled: false },
        ])
      })
    })
  })
})

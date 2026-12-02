import { SQLStatement } from "decentraland-gatsby/dist/entities/Database/utils"
import { ContentEntityScene } from "decentraland-gatsby/dist/utils/api/Catalyst.types"

import { InvalidSceneBaseError, InvalidWorldSqsMessageError } from "./errors"
import {
  ProcessEntitySceneResult,
  assertSceneBaseIsAuthorized,
  createPlaceFromContentEntityScene,
  processContentEntityScene,
} from "./processContentEntityScene"
import { contentEntitySceneGenesisPlaza } from "../../../__data__/contentEntitySceneGenesisPlaza"
import { contentEntitySceneMusicFestivalStage } from "../../../__data__/contentEntitySceneMusicFestivalStage"
import { placeGenesisPlaza } from "../../../__data__/placeGenesisPlaza"
import { placeGenesisPlazaWithAggregatedAttributes } from "../../../__data__/placeGenesisPlazaWithAggregatedAttributes"
import { deterministicPlaceId } from "../../Place/placeId"
import { DisabledReason, PlaceAttributes } from "../../Place/types"

describe("when asserting that the scene base is authorized", () => {
  let contentEntityScene: ContentEntityScene

  beforeEach(() => {
    contentEntityScene = {
      ...contentEntitySceneGenesisPlaza,
      pointers: ["0,0"],
      metadata: {
        ...contentEntitySceneGenesisPlaza.metadata,
        scene: { base: "0,0", parcels: ["0,0"] },
      },
    } as ContentEntityScene
  })

  describe("and the base is included in the pointers", () => {
    it("should accept the scene", () => {
      expect(() =>
        assertSceneBaseIsAuthorized(contentEntityScene)
      ).not.toThrow()
    })
  })

  describe("and the base is outside the pointers", () => {
    beforeEach(() => {
      contentEntityScene.metadata.scene!.base = "1,1"
    })

    it("should reject the scene with a typed error", () => {
      expect(() => assertSceneBaseIsAuthorized(contentEntityScene)).toThrow(
        InvalidSceneBaseError
      )
    })

    it("should reject the scene as a non-retryable invalid SQS message", () => {
      expect(() => assertSceneBaseIsAuthorized(contentEntityScene)).toThrow(
        InvalidWorldSqsMessageError
      )
    })
  })

  describe("and a pointer uses a non-canonical coordinate", () => {
    beforeEach(() => {
      contentEntityScene.pointers = ["00,0"]
    })

    it("should reject the scene with a typed error", () => {
      expect(() => assertSceneBaseIsAuthorized(contentEntityScene)).toThrow(
        InvalidSceneBaseError
      )
    })
  })

  describe("and the whole scene consistently uses a non-canonical coordinate", () => {
    beforeEach(() => {
      contentEntityScene.pointers = ["00,0"]
      contentEntityScene.metadata.scene = { base: "00,0", parcels: ["00,0"] }
    })

    // Undeployment events only validate canonical coordinates, so a deployment
    // admitted with a non-canonical spelling could never be undeployed. The
    // SceneParcels schema enforces the canonical form; this pins that guarantee.
    it("should reject the scene with a typed error", () => {
      expect(() => assertSceneBaseIsAuthorized(contentEntityScene)).toThrow(
        InvalidSceneBaseError
      )
    })
  })

  describe("and the schema-valid scene has more than 1000 parcels", () => {
    beforeEach(() => {
      const parcels = Array.from({ length: 1001 }, (_, index) => `${index},0`)
      contentEntityScene.pointers = parcels
      contentEntityScene.metadata.scene = { base: "0,0", parcels }
    })

    it("should defer parcel limits to the deployment producer", () => {
      expect(() =>
        assertSceneBaseIsAuthorized(contentEntityScene)
      ).not.toThrow()
    })
  })
})

describe("createPlaceFromContentEntityScene", () => {
  test("should accept a contentEntityScene and return a formatted place", async () => {
    const contentEntityDeployment = createPlaceFromContentEntityScene(
      contentEntitySceneGenesisPlaza
    )
    expect(contentEntityDeployment).toEqual({
      ...placeGenesisPlaza,
      id: contentEntityDeployment.id,
      updated_at: contentEntityDeployment.updated_at,
      created_at: contentEntityDeployment.created_at,
      textsearch: expect.any(SQLStatement),
    })
  })

  describe("when the scene description contains client-rendered markup", () => {
    let contentEntityScene: ContentEntityScene
    let result: ReturnType<typeof createPlaceFromContentEntityScene>

    beforeEach(() => {
      contentEntityScene = {
        ...contentEntitySceneGenesisPlaza,
        metadata: {
          ...contentEntitySceneGenesisPlaza.metadata,
          display: {
            ...contentEntitySceneGenesisPlaza.metadata?.display,
            description:
              'Join us <link="decentraland://?position=0,0">click here</link>',
          },
        },
      } as ContentEntityScene
      result = createPlaceFromContentEntityScene(contentEntityScene)
    })

    it("should strip the markup so it cannot be rendered as a live tag", () => {
      expect(result.description).toBe("Join us click here")
    })
  })

  describe("when the place was previously disabled with opt_out", () => {
    describe("and it is re-enabled", () => {
      let result: ReturnType<typeof createPlaceFromContentEntityScene>

      beforeEach(() => {
        result = createPlaceFromContentEntityScene(
          contentEntitySceneGenesisPlaza,
          {
            ...placeGenesisPlaza,
            disabled: false,
            disabled_at: new Date("2025-01-01"),
            disabled_reason: DisabledReason.OPT_OUT,
          }
        )
      })

      it("should set disabled to false and clear disabled_at and disabled_reason to null", () => {
        expect(result.disabled).toBe(false)
        expect(result.disabled_at).toBeNull()
        expect(result.disabled_reason).toBeNull()
      })
    })
  })

  describe("when the place is created with opt_out", () => {
    let result: ReturnType<typeof createPlaceFromContentEntityScene>

    beforeEach(() => {
      result = createPlaceFromContentEntityScene(
        contentEntitySceneGenesisPlaza,
        {
          disabled: true,
          disabled_reason: DisabledReason.OPT_OUT,
        }
      )
    })

    it("should set disabled to true, disabled_at to a date, and disabled_reason to opt_out", () => {
      expect(result.disabled).toBe(true)
      expect(result.disabled_at).toBeInstanceOf(Date)
      expect(result.disabled_reason).toBe(DisabledReason.OPT_OUT)
    })
  })

  describe("when an existing place is passed in as data", () => {
    let result: ReturnType<typeof createPlaceFromContentEntityScene>
    let existingUpdatedAt: Date
    let beforeCallTimestamp: number

    beforeEach(() => {
      existingUpdatedAt = new Date("2023-05-10T02:47:12.090Z")
      beforeCallTimestamp = Date.now()
      result = createPlaceFromContentEntityScene(
        contentEntitySceneGenesisPlaza,
        {
          ...placeGenesisPlaza,
          updated_at: existingUpdatedAt,
        }
      )
    })

    it("should refresh updated_at to the current time, not preserve the existing place's stale value", () => {
      expect(result.updated_at.getTime()).toBeGreaterThanOrEqual(
        beforeCallTimestamp
      )
      expect(result.updated_at).not.toEqual(existingUpdatedAt)
    })

    describe("and a new deployment id is supplied", () => {
      beforeEach(() => {
        result = createPlaceFromContentEntityScene(
          contentEntitySceneGenesisPlaza,
          {
            ...placeGenesisPlaza,
            deployment_id: "previous-deployment",
          },
          { deploymentId: "current-deployment" }
        )
      })

      it("should replace the previous deployment identity", () => {
        expect(result.deployment_id).toBe("current-deployment")
      })
    })
  })
})

describe("when choosing the id of a place built from a deployment", () => {
  const entityId = "QmWbYwyUd1ykLz6VXfFA8mQgoAuP1oyvx4ZUpHDTzhFmUS"

  describe("and a Genesis City deployment creates the place", () => {
    it("should derive the id from the entity id", () => {
      const place = createPlaceFromContentEntityScene(
        contentEntitySceneGenesisPlaza,
        {},
        { deploymentId: entityId }
      )

      expect(place.id).toBe("9460b48d-f81c-5cbd-9f72-fc7b13aad6ca")
    })

    it("should give the new place of a processed deployment the same derived id", () => {
      const result = processContentEntityScene(
        contentEntitySceneGenesisPlaza,
        [],
        { deploymentId: entityId }
      )

      expect(result?.new?.id).toBe(deterministicPlaceId(entityId))
      expect(result?.rating?.entity_id).toBe(deterministicPlaceId(entityId))
    })
  })

  describe("and a world deployment creates the place", () => {
    it("should derive the id from the world id and the entity id", () => {
      const place = createPlaceFromContentEntityScene(
        contentEntitySceneGenesisPlaza,
        {},
        { deploymentId: entityId, worldId: "harbour.dcl.eth" }
      )

      expect(place.id).toBe("71ba31a9-b64f-5692-b85b-f3279f0f2db5")
    })
  })

  describe("and the deployment updates an existing place", () => {
    it("should keep the id of the existing place", () => {
      const place = createPlaceFromContentEntityScene(
        contentEntitySceneGenesisPlaza,
        placeGenesisPlaza,
        { deploymentId: entityId }
      )

      expect(place.id).toBe(placeGenesisPlaza.id)
    })

    it("should keep the id when the deployment is processed against the place it matches", () => {
      const result = processContentEntityScene(
        contentEntitySceneGenesisPlaza,
        [{ ...placeGenesisPlaza, deployed_at: new Date("2020-01-01") }],
        { deploymentId: entityId }
      )

      expect(result?.update?.id).toBe(placeGenesisPlaza.id)
    })
  })

  describe("and no deployment id is known", () => {
    it("should fall back to a random id", () => {
      const first = createPlaceFromContentEntityScene(
        contentEntitySceneGenesisPlaza
      )
      const second = createPlaceFromContentEntityScene(
        contentEntitySceneGenesisPlaza
      )

      expect(first.id).not.toBe(second.id)
    })
  })
})

describe("processContentEntityScene", () => {
  test("should return an object with new place and no disabled places", async () => {
    const processEntitySceneResult = processContentEntityScene(
      contentEntitySceneGenesisPlaza,
      []
    )
    expect(processEntitySceneResult).toEqual({
      new: {
        ...createPlaceFromContentEntityScene(contentEntitySceneGenesisPlaza),
        id: processEntitySceneResult!.new!.id,
        created_at: processEntitySceneResult!.new!.created_at,
        updated_at: processEntitySceneResult!.new!.updated_at,
      },
      rating: processEntitySceneResult?.rating,
      disabled: [],
    })
  })

  test("should return an object with update place and no disabled places", async () => {
    const processEntitySceneResult = processContentEntityScene(
      contentEntitySceneGenesisPlaza,
      [
        {
          ...placeGenesisPlazaWithAggregatedAttributes,
          deployed_at: new Date("2020-01-01"),
        },
      ]
    )

    expect(processEntitySceneResult).toEqual({
      update: {
        ...createPlaceFromContentEntityScene(
          contentEntitySceneGenesisPlaza,
          placeGenesisPlazaWithAggregatedAttributes
        ),
        created_at: processEntitySceneResult!.update!.created_at,
        updated_at: processEntitySceneResult!.update!.updated_at,
      },
      rating: processEntitySceneResult?.rating,
      disabled: [],
    })
  })

  test("should return an object with new place and disabled places", async () => {
    const processEntitySceneResult = processContentEntityScene(
      contentEntitySceneMusicFestivalStage,
      [placeGenesisPlazaWithAggregatedAttributes]
    )

    expect(processEntitySceneResult).toEqual({
      new: {
        ...createPlaceFromContentEntityScene(
          contentEntitySceneMusicFestivalStage
        ),
        id: processEntitySceneResult!.new!.id,
        created_at: processEntitySceneResult!.new!.created_at,
        updated_at: processEntitySceneResult!.new!.updated_at,
      },
      rating: processEntitySceneResult?.rating,
      disabled: [placeGenesisPlazaWithAggregatedAttributes],
    })
  })

  test("should return an object with update place and disabled places", async () => {
    const processEntitySceneResult = processContentEntityScene(
      contentEntitySceneMusicFestivalStage,
      [
        placeGenesisPlazaWithAggregatedAttributes,
        {
          ...createPlaceFromContentEntityScene(
            contentEntitySceneMusicFestivalStage
          ),
          deployed_at: new Date("2020-01-01"),
        },
      ]
    )

    expect(processEntitySceneResult).toEqual({
      update: {
        ...createPlaceFromContentEntityScene(
          contentEntitySceneMusicFestivalStage
        ),
        id: processEntitySceneResult!.update!.id,
        created_at: processEntitySceneResult!.update!.created_at,
        updated_at: processEntitySceneResult!.update!.updated_at,
      },
      rating: processEntitySceneResult?.rating,
      disabled: [placeGenesisPlazaWithAggregatedAttributes],
    })
  })

  test("should return nunll if the deployed_at time is newer than the EntityScene", async () => {
    const processEntitySceneResult = processContentEntityScene(
      contentEntitySceneMusicFestivalStage,
      [
        placeGenesisPlazaWithAggregatedAttributes,
        {
          ...createPlaceFromContentEntityScene(
            contentEntitySceneMusicFestivalStage
          ),
          deployed_at: new Date(),
        },
      ]
    )

    expect(processEntitySceneResult).toBeNull()
  })
})

describe("when a redeployment lands on a new place row", () => {
  let curatedPredecessor: PlaceAttributes
  let creator: string

  beforeEach(() => {
    creator = "0x4f7fe261619141ffa63fefee35bba886581292f4"
    curatedPredecessor = {
      ...(createPlaceFromContentEntityScene(
        contentEntitySceneGenesisPlaza
      ) as PlaceAttributes),
      highlighted: true,
      highlighted_image: "/images/places/banner.jpg",
      exclude_from_ranking: false,
      ranking: 1900,
      creator_address: creator,
    }
  })

  describe("and the predecessor was published by the same creator", () => {
    let result: ProcessEntitySceneResult | null

    beforeEach(() => {
      result = processContentEntityScene(
        contentEntitySceneMusicFestivalStage,
        [curatedPredecessor],
        { creator }
      )
    })

    it("should carry the highlighted flag to the new place", () => {
      expect(result!.new!.highlighted).toBe(true)
    })

    it("should carry the curated ranking to the new place", () => {
      expect(result!.new!.ranking).toBe(1900)
    })

    it("should carry the highlighted image to the new place", () => {
      expect(result!.new!.highlighted_image).toBe("/images/places/banner.jpg")
    })
  })

  describe("and the predecessor was only excluded from the automated ranking", () => {
    let result: ProcessEntitySceneResult | null

    beforeEach(() => {
      // Nothing else marks this place as curated: not highlighted, no ranking. If the exclusion
      // did not count as curation the row would rejoin the score the next time its creator
      // deployed, which is the same silent reversion the highlighted flag used to suffer.
      result = processContentEntityScene(
        contentEntitySceneMusicFestivalStage,
        [
          {
            ...curatedPredecessor,
            highlighted: false,
            highlighted_image: null,
            ranking: 0,
            exclude_from_ranking: true,
          },
        ],
        { creator }
      )
    })

    it("should carry the exclusion to the new place", () => {
      expect(result!.new!.exclude_from_ranking).toBe(true)
    })
  })

  describe("and the predecessor was published by another creator", () => {
    let result: ProcessEntitySceneResult | null

    beforeEach(() => {
      result = processContentEntityScene(
        contentEntitySceneMusicFestivalStage,
        [curatedPredecessor],
        { creator: "0x0000000000000000000000000000000000000001" }
      )
    })

    it("should not promote the new place into the highlighted shelf", () => {
      expect(result!.new!.highlighted).toBe(false)
    })

    it("should leave the new place at the default ranking", () => {
      expect(result!.new!.ranking).toBe(0)
    })
  })

  describe("and more than one curated predecessor was published by the same creator", () => {
    let result: ProcessEntitySceneResult | null

    beforeEach(() => {
      result = processContentEntityScene(
        contentEntitySceneMusicFestivalStage,
        [
          curatedPredecessor,
          { ...curatedPredecessor, id: "6f1f6a8e-2b47-4f0e-9b3a-6c9d0f2e8a11" },
        ],
        { creator }
      )
    })

    it("should not promote the new place into the highlighted shelf", () => {
      expect(result!.new!.highlighted).toBe(false)
    })

    it("should leave the new place at the default ranking", () => {
      expect(result!.new!.ranking).toBe(0)
    })
  })

  describe("and the deployment has no known creator", () => {
    let result: ProcessEntitySceneResult | null

    beforeEach(() => {
      result = processContentEntityScene(contentEntitySceneMusicFestivalStage, [
        curatedPredecessor,
      ])
    })

    it("should not promote the new place into the highlighted shelf", () => {
      expect(result!.new!.highlighted).toBe(false)
    })
  })
})

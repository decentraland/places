import { ContentEntityScene } from "decentraland-gatsby/dist/utils/api/Catalyst.types"

import { applyDeploymentDecision } from "./applyDeploymentDecision"
import {
  DeploymentDecision,
  GenesisCityDeploymentDecision,
  WorldDeploymentDecision,
} from "./deploymentDecision"
import { contentEntitySceneGenesisPlaza } from "../../../__data__/contentEntitySceneGenesisPlaza"
import { placeGenesisPlaza } from "../../../__data__/placeGenesisPlaza"
import PlaceModel from "../../Place/model"
import { deterministicPlaceId } from "../../Place/placeId"
import { DisabledReason, PlaceAttributes } from "../../Place/types"
import PlaceContentRatingModel from "../../PlaceContentRating/model"
import { PlaceContentRatingAttributes } from "../../PlaceContentRating/types"
import PlacePositionModel from "../../PlacePosition/model"
import WorldDeploymentPositionWatermarkModel from "../../WorldDeploymentPositionWatermark/model"
import WorldSceneUndeploymentModel from "../../WorldSceneUndeployment/model"
import CheckScenesModel from "../model"
import { CheckSceneLogsTypes } from "../types"

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe("when applying a deployment decision that creates a place", () => {
  const deploymentId = "bafkreiexampleentity"
  let contentEntityScene: ContentEntityScene
  let derivedId: string
  let newPlace: PlaceAttributes
  let overlappingPlace: PlaceAttributes
  let rating: PlaceContentRatingAttributes
  let result: Awaited<ReturnType<typeof applyDeploymentDecision>>
  let insertPlace: jest.SpyInstance
  let findByIds: jest.SpyInstance
  let disablePlaces: jest.SpyInstance
  let disableReplacedWorldPlaces: jest.SpyInstance
  let syncBasePosition: jest.SpyInstance
  let createLog: jest.SpyInstance
  let createRating: jest.SpyInstance

  function existingRow(disabled: boolean, reason: DisabledReason | null) {
    return {
      id: derivedId,
      disabled,
      disabled_reason: reason,
      world: newPlace.world,
      world_name: newPlace.world_name,
      base_position: newPlace.base_position,
    }
  }

  function genesisCityDecision(): GenesisCityDeploymentDecision {
    return {
      kind: "genesis-city",
      placesToProcess: { new: newPlace, rating, disabled: [overlappingPlace] },
      replacement: { candidates: [overlappingPlace] },
    }
  }

  function worldDecision(): WorldDeploymentDecision {
    return {
      kind: "world",
      placesToProcess: { new: newPlace, rating, disabled: [overlappingPlace] },
      replacement: {
        candidates: [overlappingPlace],
        includesTimestampTies: true,
        updatedPlace: null,
      },
      positionWatermark: {
        worldId: "example.dcl.eth",
        positions: ["0,0"],
        deployedAt: new Date(contentEntityScene.timestamp),
      },
    }
  }

  function apply(decision: DeploymentDecision) {
    return applyDeploymentDecision({
      contentEntityScene,
      contentServerUrl: "https://peer.decentraland.org",
      decision,
      deploymentId,
    })
  }

  beforeEach(() => {
    contentEntityScene = {
      ...contentEntitySceneGenesisPlaza,
      pointers: ["0,0"],
      metadata: {
        ...contentEntitySceneGenesisPlaza.metadata,
        tags: [],
        scene: { base: "0,0", parcels: ["0,0"] },
      },
    }
    derivedId = deterministicPlaceId(deploymentId)
    newPlace = {
      ...placeGenesisPlaza,
      id: derivedId,
      deployment_id: deploymentId,
      base_position: "0,0",
      positions: ["0,0"],
    }
    overlappingPlace = {
      ...placeGenesisPlaza,
      id: "6f1f6a8e-2b47-4f0e-9b3a-6c9d0f2e8a11",
      base_position: "0,0",
      positions: ["0,0"],
    }
    rating = {
      id: "0b0e3c53-58a4-4f0c-9a2d-0c7e3a6f5d21",
      entity_id: derivedId,
      original_rating: null,
      update_rating: newPlace.content_rating,
      moderator: null,
      comment: null,
      created_at: new Date(),
    }

    insertPlace = jest.spyOn(PlaceModel, "insertPlace")
    findByIds = jest.spyOn(PlaceModel, "findByIds")
    disablePlaces = jest.spyOn(PlaceModel, "disablePlaces").mockResolvedValue()
    disableReplacedWorldPlaces = jest
      .spyOn(PlaceModel, "disableReplacedWorldPlaces")
      .mockResolvedValue([])
    syncBasePosition = jest
      .spyOn(PlacePositionModel, "syncBasePosition")
      .mockResolvedValue(undefined as never)
    jest
      .spyOn(PlacePositionModel, "removePositions")
      .mockResolvedValue(undefined as never)
    createLog = jest
      .spyOn(CheckScenesModel, "createOne")
      .mockResolvedValue(undefined as never)
    jest
      .spyOn(CheckScenesModel, "createMany")
      .mockResolvedValue(undefined as never)
    createRating = jest
      .spyOn(PlaceContentRatingModel, "createOne")
      .mockResolvedValue(undefined as never)
    jest
      .spyOn(WorldDeploymentPositionWatermarkModel, "recordPositions")
      .mockResolvedValue()
    jest
      .spyOn(WorldSceneUndeploymentModel, "recordReplacements")
      .mockResolvedValue()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe("and no row holds the derived id", () => {
    beforeEach(async () => {
      insertPlace.mockResolvedValueOnce([{ id: derivedId }])

      result = await apply(genesisCityDecision())
    })

    it("should create the place under the derived id", () => {
      expect(result.placesToProcess?.new?.id).toBe(derivedId)
    })

    it("should log the deployment as a new place", () => {
      expect(createLog).toHaveBeenCalledWith(
        expect.objectContaining({ action: CheckSceneLogsTypes.NEW })
      )
    })

    it("should disable the places it replaces", () => {
      expect(disablePlaces).toHaveBeenCalledWith([overlappingPlace.id])
    })
  })

  describe("and an enabled row already holds the derived id", () => {
    beforeEach(() => {
      insertPlace.mockResolvedValueOnce([])
    })

    describe("and the deployment belongs to Genesis City", () => {
      beforeEach(async () => {
        findByIds.mockResolvedValueOnce([existingRow(false, null)])
        result = await apply(genesisCityDecision())
      })

      it("should report that nothing was processed", () => {
        expect(result).toEqual({ placesToProcess: null, placesToDisable: [] })
      })

      it("should log the deployment as avoided and nothing else", () => {
        expect(createLog.mock.calls).toEqual([
          [expect.objectContaining({ action: CheckSceneLogsTypes.AVOID })],
        ])
      })

      it("should not insert a second place", () => {
        expect(insertPlace).toHaveBeenCalledTimes(1)
      })

      it("should not record a content rating", () => {
        expect(createRating).not.toHaveBeenCalled()
      })

      it("should not touch the existing row's positions", () => {
        expect(syncBasePosition).not.toHaveBeenCalled()
      })

      it("should not disable any place", () => {
        expect(disablePlaces).not.toHaveBeenCalled()
      })
    })

    describe("and the deployment belongs to a world", () => {
      beforeEach(async () => {
        newPlace.world = true
        newPlace.world_name = "example.dcl.eth"
        newPlace.world_id = "example.dcl.eth"
        insertPlace.mockImplementationOnce(async (place) => [{ id: place.id }])

        result = await apply(worldDecision())
      })

      it("should create the place under a random id instead of skipping the deployment", () => {
        expect(result.placesToProcess?.new?.id).toMatch(UUID_V4)
        expect(result.placesToProcess?.new?.id).not.toBe(derivedId)
      })

      it("should not look at the row holding the derived id", () => {
        expect(findByIds).not.toHaveBeenCalled()
      })

      it("should attach the content rating to the id the place was created with", () => {
        expect(createRating).toHaveBeenCalledWith(
          expect.objectContaining({
            entity_id: result.placesToProcess?.new?.id,
          })
        )
      })

      it("should log the deployment as a new place", () => {
        expect(createLog).toHaveBeenCalledWith(
          expect.objectContaining({ action: CheckSceneLogsTypes.NEW })
        )
      })

      it("should replace the places it overlaps, ties included, as any accepted deployment does", () => {
        expect(disableReplacedWorldPlaces).toHaveBeenCalledWith(
          [overlappingPlace.id],
          new Date(contentEntityScene.timestamp),
          true
        )
      })
    })
  })

  describe("and a disabled row holds the derived id", () => {
    beforeEach(async () => {
      insertPlace.mockResolvedValueOnce([])
      findByIds.mockResolvedValueOnce([
        existingRow(true, DisabledReason.MODERATION),
      ])
      insertPlace.mockImplementationOnce(async (place) => [{ id: place.id }])

      result = await apply(genesisCityDecision())
    })

    it("should create the place under a different id", () => {
      expect(result.placesToProcess?.new?.id).toEqual(expect.any(String))
      expect(result.placesToProcess?.new?.id).not.toBe(derivedId)
    })

    it("should attach the content rating to the id the place was created with", () => {
      expect(createRating).toHaveBeenCalledWith(
        expect.objectContaining({
          entity_id: result.placesToProcess?.new?.id,
        })
      )
    })

    it("should sync the positions of the place that was created", () => {
      expect(syncBasePosition).toHaveBeenCalledWith(
        expect.objectContaining({ id: result.placesToProcess?.new?.id })
      )
    })

    it("should log the deployment as a new place", () => {
      expect(createLog).toHaveBeenCalledWith(
        expect.objectContaining({ action: CheckSceneLogsTypes.NEW })
      )
    })

    it("should disable only the places the deployment replaces", () => {
      expect(disablePlaces).toHaveBeenCalledWith([overlappingPlace.id])
    })
  })
})

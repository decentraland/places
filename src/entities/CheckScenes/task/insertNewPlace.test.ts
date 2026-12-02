import { insertNewPlace } from "./insertNewPlace"
import { placeGenesisPlaza } from "../../../__data__/placeGenesisPlaza"
import PlaceModel from "../../Place/model"
import { deterministicPlaceId } from "../../Place/placeId"
import { DisabledReason, PlaceAttributes } from "../../Place/types"

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe("when inserting a newly created place", () => {
  const attributes: Array<keyof PlaceAttributes> = ["title", "deployment_id"]
  let derivedId: string
  let place: PlaceAttributes
  let created: boolean
  let insertPlace: jest.SpyInstance
  let findByIds: jest.SpyInstance

  beforeEach(() => {
    derivedId = deterministicPlaceId("bafkreiexampleentity")
    place = {
      ...placeGenesisPlaza,
      id: derivedId,
      deployment_id: "bafkreiexampleentity",
      likes: 0,
      dislikes: 0,
      favorites: 0,
    }
    insertPlace = jest.spyOn(PlaceModel, "insertPlace")
    findByIds = jest.spyOn(PlaceModel, "findByIds")
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe("and no row holds the derived id", () => {
    beforeEach(async () => {
      insertPlace.mockResolvedValueOnce([{ id: derivedId }])

      created = await insertNewPlace(place, attributes)
    })

    it("should report the place as created", () => {
      expect(created).toBe(true)
    })

    it("should insert the place once under the derived id", () => {
      expect(insertPlace.mock.calls).toEqual([
        [expect.objectContaining({ id: derivedId }), attributes],
      ])
    })

    it("should not look the id up", () => {
      expect(findByIds).not.toHaveBeenCalled()
    })
  })

  describe("and an enabled row already holds the derived id of a world place", () => {
    beforeEach(async () => {
      place.world = true
      place.world_name = "example.dcl.eth"
      place.world_id = "example.dcl.eth"
      insertPlace.mockResolvedValueOnce([])
      insertPlace.mockImplementationOnce(async (inserted) => [
        { id: inserted.id },
      ])

      created = await insertNewPlace(place, attributes)
    })

    it("should report the place as created", () => {
      expect(created).toBe(true)
    })

    it("should give the place a random id, leaving the derived one to the row that holds it", () => {
      expect(place.id).not.toBe(derivedId)
      expect(place.id).toMatch(UUID_V4)
    })

    it("should insert the place a second time under the random id", () => {
      expect(insertPlace).toHaveBeenCalledTimes(2)
      expect(insertPlace).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: place.id }),
        attributes
      )
    })

    it("should not need to know the state of the row holding the derived id", () => {
      expect(findByIds).not.toHaveBeenCalled()
    })
  })

  describe("and the insert under the random id writes no row", () => {
    let failure: unknown

    beforeEach(async () => {
      insertPlace.mockResolvedValueOnce([])
      findByIds.mockResolvedValueOnce([
        {
          id: derivedId,
          disabled: true,
          disabled_reason: DisabledReason.OVERWRITTEN,
          world: false,
          world_name: null,
          base_position: place.base_position,
        },
      ])
      insertPlace.mockResolvedValueOnce([])

      failure = await insertNewPlace(place, attributes).catch(
        (error: unknown) => error
      )
    })

    it("should fail instead of reporting a place that was not created", () => {
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toContain(
        "Could not create a place for deployment bafkreiexampleentity"
      )
    })
  })

  describe("and an enabled row already holds the derived id of a Genesis City place", () => {
    beforeEach(async () => {
      insertPlace.mockResolvedValueOnce([])
      findByIds.mockResolvedValueOnce([
        {
          id: derivedId,
          disabled: false,
          disabled_reason: null,
          world: false,
          world_name: null,
          base_position: place.base_position,
        },
      ])

      created = await insertNewPlace(place, attributes)
    })

    it("should report that no place was created", () => {
      expect(created).toBe(false)
    })

    it("should look up the row holding the derived id", () => {
      expect(findByIds).toHaveBeenCalledWith([derivedId])
    })

    it("should not attempt a second insert", () => {
      expect(insertPlace).toHaveBeenCalledTimes(1)
    })

    it("should keep the derived id on the place", () => {
      expect(place.id).toBe(derivedId)
    })
  })

  describe.each([
    DisabledReason.OVERWRITTEN,
    DisabledReason.UNDEPLOYMENT,
    DisabledReason.OPT_OUT,
    DisabledReason.MODERATION,
  ])("and a row disabled with reason %s holds the derived id", (reason) => {
    beforeEach(async () => {
      insertPlace.mockResolvedValueOnce([])
      findByIds.mockResolvedValueOnce([
        {
          id: derivedId,
          disabled: true,
          disabled_reason: reason,
          world: false,
          world_name: null,
          base_position: place.base_position,
        },
      ])
      insertPlace.mockImplementationOnce(async (inserted) => [
        { id: inserted.id },
      ])

      created = await insertNewPlace(place, attributes)
    })

    it("should report the place as created", () => {
      expect(created).toBe(true)
    })

    it("should give the place a random id instead of the retired one", () => {
      expect(place.id).not.toBe(derivedId)
      expect(place.id).toMatch(UUID_V4)
    })

    it("should insert the place a second time under the random id", () => {
      expect(insertPlace).toHaveBeenCalledTimes(2)
      expect(insertPlace).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: place.id }),
        attributes
      )
    })

    it("should only ever write through inserts, leaving the retired row untouched", () => {
      expect(findByIds).toHaveBeenCalledTimes(1)
    })
  })
})

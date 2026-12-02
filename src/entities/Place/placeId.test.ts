import { deterministicPlaceId } from "./placeId"

const CID_V1 = "bafkreigaea5hghqlq2462z5ltdaeualenzjtm44xl3hhog4lxzoh7ooliy"
const CID_V0 = "QmWbYwyUd1ykLz6VXfFA8mQgoAuP1oyvx4ZUpHDTzhFmUS"

// These vectors are shared with the other services deriving place ids. Changing any of them
// means the services no longer agree on the id of a place.
describe("deterministicPlaceId", () => {
  describe("when the place belongs to Genesis City", () => {
    it("should derive the id from a v1 entity id", () => {
      expect(deterministicPlaceId(CID_V1)).toBe(
        "57e94cd3-cc34-5d6e-aba8-05da75a8ff81"
      )
    })

    it("should derive the id from a v0 entity id", () => {
      expect(deterministicPlaceId(CID_V0)).toBe(
        "9460b48d-f81c-5cbd-9f72-fc7b13aad6ca"
      )
    })

    it("should treat an absent world name as Genesis City", () => {
      expect(deterministicPlaceId(CID_V1, null)).toBe(
        deterministicPlaceId(CID_V1)
      )
    })

    it("should not fold the case of the entity id", () => {
      expect(deterministicPlaceId(CID_V0.toLowerCase())).not.toBe(
        deterministicPlaceId(CID_V0)
      )
    })
  })

  describe("when the place belongs to a world", () => {
    it("should lowercase the world name", () => {
      expect(deterministicPlaceId(CID_V1, "Harbour.DCL.eth")).toBe(
        "72da545e-167b-5188-8fe6-69ee1eaf141a"
      )
    })

    it("should lowercase a world name outside ASCII", () => {
      expect(deterministicPlaceId(CID_V1, "Ñandú.DCL.eth")).toBe(
        "fb9e3830-77d5-5ff8-bd74-c6588dded4a7"
      )
    })

    it("should derive the id from the world name and a v0 entity id", () => {
      expect(deterministicPlaceId(CID_V0, "harbour.dcl.eth")).toBe(
        "71ba31a9-b64f-5692-b85b-f3279f0f2db5"
      )
    })

    it("should differ from the Genesis City id of the same entity", () => {
      expect(deterministicPlaceId(CID_V1, "harbour.dcl.eth")).not.toBe(
        deterministicPlaceId(CID_V1)
      )
    })
  })
})

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchDeliveryCustomer, resolveCustomerAddress } from "./delivery-customers";
import { matchRouteZone } from "./route-master";

describe("delivery customers / 납품 root", () => {
  it("resolves official addresses", () => {
    assert.match(resolveCustomerAddress("BMC") ?? "", /손재로/);
    assert.match(resolveCustomerAddress("만도브로제") ?? "", /첨단대로/);
    assert.match(resolveCustomerAddress("현담산업") ?? "", /아산/);
    assert.match(resolveCustomerAddress("코아비스") ?? "", /연서면/);
    assert.equal(resolveCustomerAddress("한온시스템"), null);
  });

  it("forces 2호 for root metro customers even in 충청", () => {
    const zone = matchRouteZone({ locationName: "아산", customerName: "현담산업" });
    assert.equal(zone?.vehiclePolicy, "METRO_2HO");
    assert.equal(matchDeliveryCustomer("듀링플러스")?.vehicleHint, "2HO");
  });

  it("keeps 1호 for jeolla / gyeongsang root customers", () => {
    assert.equal(matchDeliveryCustomer("코아오토모티브")?.vehicleHint, "1HO");
    assert.equal(matchDeliveryCustomer("GMB")?.vehicleHint, "1HO");
    assert.equal(
      matchRouteZone({ customerName: "BMC", locationName: "" })?.vehiclePolicy,
      "LOCAL_1HO",
    );
  });

  it("maps short sheet name 코아오토 to 코아오토모티브 / 광주", () => {
    const hit = matchDeliveryCustomer("코아오토");
    assert.equal(hit?.name, "코아오토모티브");
    assert.equal(hit?.locationHint, "광주");
    assert.equal(matchDeliveryCustomer("코아오토(Y)")?.name, "코아오토모티브");
  });

  it("maps 한온시스템 to 광주 1호 권역", () => {
    const hit = matchDeliveryCustomer("한온시스템");
    assert.equal(hit?.name, "한온시스템");
    assert.equal(hit?.locationHint, "광주");
    assert.equal(hit?.vehicleHint, "1HO");
    assert.equal(hit?.address ?? "", "");
    assert.equal(matchDeliveryCustomer("한온")?.name, "한온시스템");
    assert.equal(
      matchRouteZone({ customerName: "한온시스템", locationName: "" })?.vehiclePolicy,
      "LOCAL_1HO",
    );
    // 엑셀에 다른 위치가 있으면 위치 권역을 우선한다.
    assert.equal(
      matchRouteZone({ customerName: "한온시스템", locationName: "아산" })?.vehiclePolicy,
      "METRO_2HO",
    );
  });
});

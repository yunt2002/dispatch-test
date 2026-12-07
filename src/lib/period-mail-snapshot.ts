import type { DeliveryExportRow } from "./delivery-schedule-model";

const fields = ["id", "deliveryDate", "customerName", "locationName", "productCode", "productName", "quantity", "boxCount", "palletCount", "charterFare", "deliveryAddress", "logistics", "recommendedVehicleJson", "selectedVehicleJson", "staff", "notes", "status"] as const;

/** Compare exactly the fields included in the period-mail preview. */
export function periodMailSnapshot(rows: DeliveryExportRow[]): string {
  return JSON.stringify(rows.map((row) => fields.map((field) => row[field] ?? null)));
}

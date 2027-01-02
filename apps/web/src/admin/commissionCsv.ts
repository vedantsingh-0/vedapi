import { dateLabel, type Booking } from "./schedule";

export type Entry = {
  version: number;
  kind: "FEE" | "PAYMENT" | "REVERSAL";
  amountPaise: number;
  actorId: string;
  method: string | null;
  reference: string | null;
  reason: string | null;
  reverses: number | null;
  createdAt: string;
};
export type Visit = Pick<
  Booking,
  "id" | "status" | "scheduledStart" | "physiotherapist" | "visitType"
> & {
  patientId: string;
  fee: number | null;
  commission?: number | null;
  paid?: number;
  due?: number | null;
  entries?: Entry[];
  version: number;
};
function csvCell(value: string) {
  // Quotes alone do not prevent Excel from evaluating formulas.
  const first = value
    .trimStart()
    .split("")
    .find((char) => char.charCodeAt(0) > 32);
  const text = first && "=+-@".includes(first) ? "'" + value : value;
  return '"' + text.replace(/"/g, '""') + '"';
}
export function commissionCsv(items: Visit[]) {
  const rows = [
    [
      "Visit date (IST)",
      "Booking ID",
      "Patient ID",
      "Physiotherapist",
      "Final fee (INR)",
      "Vedapi 20% (INR)",
      "Received (INR)",
      "Due (INR)",
      "Status",
    ],
  ];
  const value = (x?: number | null) => (x == null ? "" : (x / 100).toFixed(2));
  for (const visit of items) {
    rows.push([
      dateLabel(visit.scheduledStart),
      visit.id,
      visit.patientId,
      visit.physiotherapist.displayName,
      value(visit.fee),
      value(visit.commission),
      value(visit.paid),
      value(visit.due),
      visit.fee == null ? "Fee pending" : visit.due === 0 ? "Paid" : "Due",
    ]);
  }
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

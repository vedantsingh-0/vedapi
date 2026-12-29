// India uses a fixed UTC+05:30 offset. Store booking instants in UTC and
// compare the recurring availability to the local clock, not the server clock.
const OFFSET_MS = 330 * 60_000;
export function indiaDay(instant: Date): string {
  return new Date(instant.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}
export function indiaTime(instant: Date): string {
  return new Date(instant.getTime() + OFFSET_MS).toISOString().slice(11, 16);
}
export function homeStart(date: string, time: string): Date {
  return new Date(`${date.slice(0, 10)}T${time}:00+05:30`);
}
export function calendarDate(date: string): Date {
  return new Date(`${date.slice(0, 10)}T00:00:00.000Z`);
}

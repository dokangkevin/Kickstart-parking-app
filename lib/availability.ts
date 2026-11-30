import { Lot, Reservation } from "./types";

const activeStatuses = new Set<Reservation["status"]>(["upcoming", "active"]);

function vancouverParts(date: Date) {
  const values = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => values.find((part) => part.type === type)?.value || "";
  return { weekday: get("weekday"), minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

export function overlapsBusinessHours(start: Date, end: Date) {
  if (end <= start) return true;
  for (let cursor = start.getTime(); cursor < end.getTime(); cursor += 15 * 60_000) {
    const { weekday, minutes } = vancouverParts(new Date(cursor));
    if (!["Sat", "Sun"].includes(weekday) && minutes >= 9 * 60 && minutes < 17 * 60) return true;
  }
  const final = vancouverParts(new Date(end.getTime() - 1));
  return !["Sat", "Sun"].includes(final.weekday) && final.minutes >= 9 * 60 && final.minutes < 17 * 60;
}

export function remainingCapacity(lot: Lot, reservations: Reservation[], start: Date, end: Date) {
  const events: { at: number; change: number }[] = [];
  for (const reservation of reservations) {
    if (reservation.lotId !== lot.id || !activeStatuses.has(reservation.status)) continue;
    const reservationStart = new Date(reservation.start).getTime();
    const reservationEnd = new Date(reservation.end).getTime();
    if (reservationStart < end.getTime() && reservationEnd > start.getTime()) {
      events.push({ at: Math.max(reservationStart, start.getTime()), change: 1 });
      events.push({ at: Math.min(reservationEnd, end.getTime()), change: -1 });
    }
  }
  events.sort((a, b) => a.at - b.at || a.change - b.change);
  let occupied = 0, peak = 0;
  for (const event of events) { occupied += event.change; peak = Math.max(peak, occupied) }
  return Math.max(0, lot.capacity - peak);
}

export function checkAvailability(lot: Lot, reservations: Reservation[], start: Date, end: Date) {
  if (end <= start) return { available: false, remaining: 0, reason: "Departure must be after arrival." };
  if (overlapsBusinessHours(start, end)) return { available: false, remaining: 0, reason: "This parking lot is unavailable during business hours (weekdays, 9:00 AM–5:00 PM)." };
  const remaining = remainingCapacity(lot, reservations, start, end);
  return { available: remaining > 0, remaining, reason: remaining > 0 ? "" : "No spaces remain for the selected time." };
}


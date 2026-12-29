import type { colors, filters, repeats, views } from "./schema";

export type Clock = { startDate: string; endDate: string; startTime: string; endTime: string };
export type Schedule = Clock & { allDay: boolean; timeZone: string };
export type AvailabilityQuery = Schedule & { guestIds: string[]; excludeEventId?: string };
export type Availability = { busy: string[]; alternatives: Clock[] };
export type Color = keyof typeof colors;
export type Response = "accepted" | "pending" | "tentative" | "declined";
export type Draft = Schedule & {
  title: string;
  location: string;
  description: string;
  recurrence: keyof typeof repeats;
  repeatUntil: string;
  color: Color;
  availability: "busy" | "free";
  guestIds: string[];
};
export type Guest = { id: string; name: string; response: Response };
type Shared = Omit<Draft, "guestIds" | "description" | "repeatUntil" | "startTime" | "endTime"> & {
  id: string;
  revision: number;
  organizerId: string;
};
export type Occurrence = Shared & { startsAt: number; endsAt: number; response: Response | "organizer" };
export type Appointment = Shared &
  Omit<Draft, "guestIds"> & {
    organizerName: string;
    guests: Guest[];
    excludedDates: string[];
  };
export type EventList = { items: Occurrence[]; truncated: boolean };
export type ViewParams = {
  date: string;
  mode: keyof typeof views;
  zone: string;
  filter: keyof typeof filters;
  q: string;
  id: string;
  occurrence: string;
};
export type ViewRange = { from: string; to: string; title: string; key: string };
export type ScheduleAction = "accept" | "decline" | "tentative" | "cancel" | "skip";

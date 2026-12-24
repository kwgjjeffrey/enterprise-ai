import { request } from "@/lib/api";
import type { Appointment, Availability, AvailabilityQuery, Draft, Response } from "./types";

const base = "/api/calendar";
export const events = base + "/events";
export const eventPath = (id: string) => events + "/" + encodeURIComponent(id);
const write = <T>(url: string, method: string, data: unknown, signal?: AbortSignal) =>
  request<T>(url, {
    method,
    signal,
    body: JSON.stringify(data),
    headers: { "Content-Type": "application/json" },
    invalidate: false,
  });
export const createEvent = (input: Draft, requestId: string) =>
  write<Appointment>(events, "POST", { ...input, requestId });
export const editEvent = (event: Appointment, input: Draft) =>
  write<Appointment>(eventPath(event.id), "PUT", { ...input, expectedRevision: event.revision });
export const cancelEvent = (event: Appointment) =>
  write<{ id: string }>(eventPath(event.id), "DELETE", { expectedRevision: event.revision });
export const skipEvent = (event: Appointment, occurrenceDate: string) =>
  write<Appointment>(eventPath(event.id) + "/skip", "POST", { occurrenceDate, expectedRevision: event.revision });
export const reply = (event: Appointment, expectedResponse: Response, response: Response) =>
  write<Appointment>(eventPath(event.id) + "/respond", "POST", {
    expectedRevision: event.revision,
    expectedResponse,
    response,
  });
export const findTime = (input: AvailabilityQuery, signal?: AbortSignal) =>
  write<Availability>(base + "/availability", "POST", input, signal);

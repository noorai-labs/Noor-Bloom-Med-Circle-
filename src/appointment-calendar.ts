import type { Visit } from "./clinic";

export function calendarEvent(visit: Visit, time: string) {
  const pending = visit.status === "Requested";
  const summary = pending ? "Visit request" : "Appointment";
  const start = new Date(`${visit.date}T${time}:00+05:30`);
  const end = new Date(start.getTime() + 30 * 60000);
  const stamp = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const safeId = visit.id.replace(/[^a-zA-Z0-9_-]/g, "");
  const contents = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MedBloom//Appointments//EN",
    "BEGIN:VEVENT",
    "CLASS:PRIVATE",
    `UID:${safeId}@medbloom`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${summary}`,
    `STATUS:${pending ? "TENTATIVE" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
  const name = `medbloom-${safeId}.ics`;
  return {
    contents, name,
    event: {
      summary,
      status: pending ? "tentative" : "confirmed",
      visibility: "private",
      start: { dateTime: start.toISOString() },
      end: { dateTime: end.toISOString() },
    },
  };
}

export async function addGoogleEvent(token: string, event: ReturnType<typeof calendarEvent>["event"]) {
  const response = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  if (response.status === 401) return "expired";
  if (!response.ok) throw new Error("Calendar insert failed");
  return "added";
}

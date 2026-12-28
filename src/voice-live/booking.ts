export type SlotOption = {
  option: number;
  name: string;
  kind: "Doctor" | "Nurse";
  specialty: string;
  date: string;
  times: string[];
  services: string[];
};
export type SlotPick = { option: number; time: string; service: string };
export type Professional = {
  key: string;
  name: string;
  specialty: string;
  days: SlotOption[];
};

const TIME = /^(0?[1-9]|1[0-2]):[0-5]\d (AM|PM)$/;

function realDay(date: unknown): date is string {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return false;
  const day = new Date(date + "T12:00:00Z");
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(date);
}

const strings = (value: unknown, ok: (text: string) => boolean) =>
  Array.isArray(value)
    ? [...new Set(value.filter((v) => typeof v === "string" && ok(v)))]
    : [];

/** null means the message is unusable. An empty list means nothing is free. */
export function parseSlots(value: unknown): SlotOption[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<number>();
  const options: SlotOption[] = [];
  for (const o of value) {
    const times = strings(o?.times, (t) => TIME.test(t));
    const services = strings(o?.services, (s) => !!s.trim());
    if (
      !Number.isInteger(o?.option) ||
      seen.has(o.option) ||
      typeof o.name !== "string" ||
      !o.name.trim() ||
      (o.kind !== "Doctor" && o.kind !== "Nurse") ||
      !realDay(o.date) ||
      !times.length ||
      !services.length
    )
      continue;
    seen.add(o.option);
    options.push({
      option: o.option,
      name: o.name.trim(),
      kind: o.kind,
      specialty: typeof o.specialty === "string" ? o.specialty : "",
      date: o.date,
      times,
      services,
    });
  }
  return value.length && !options.length ? null : options;
}

export function groupSlots(options: SlotOption[]): Professional[] {
  const groups = new Map<string, Professional>();
  for (const o of options) {
    const key = [o.kind, o.name, o.specialty].join("|");
    const group = groups.get(key) ?? {
      key,
      name: o.name,
      specialty: o.specialty || o.kind,
      days: [],
    };
    // The server sends one option for each professional and day.
    if (!group.days.some((d) => d.date === o.date)) group.days.push(o);
    groups.set(key, group);
  }
  for (const g of groups.values())
    g.days.sort((a, b) => (a.date < b.date ? -1 : 1));
  return [...groups.values()];
}

export function longDay(date: unknown) {
  if (!realDay(date)) return "";
  const day = new Date(date + "T12:00:00");
  return (
    day.toLocaleDateString("en-IN", { weekday: "long" }) +
    ", " +
    day.getDate() +
    " " +
    day.toLocaleDateString("en-IN", { month: "long" })
  );
}

export function formatFee(offer: Record<string, unknown>) {
  if (typeof offer.feeMinor !== "number")
    return "Charges confirmed by the provider";
  const currency = String(offer.currency ?? "INR");
  return (
    (currency === "INR" ? "₹" : currency + " ") +
    (offer.feeMinor / 100).toFixed(offer.feeMinor % 100 ? 2 : 0)
  );
}

export function bookingMessage(status: string): {
  tone: "success" | "warning";
  text: string;
} {
  switch (status) {
    case "Confirmed":
      return {
        tone: "success",
        text: "Your appointment is confirmed. You can see the details in Visits.",
      };
    case "Requested":
      return {
        tone: "success",
        text: "Your request has been sent. Please see Visits for the reply.",
      };
    case "forbidden":
      return {
        tone: "warning",
        text: "This account cannot book visits. Please use a patient or family account.",
      };
    case "unavailable":
    case "stale_offer":
      return {
        tone: "warning",
        text: "This time is no longer free. Please choose another time.",
      };
    case "unknown":
    case "pending":
      return {
        tone: "warning",
        text: "We are still checking this request. Please see Visits for its status.",
      };
    default:
      return {
        tone: "warning",
        text: "The request could not be sent. Nothing was booked. Please try again.",
      };
  }
}

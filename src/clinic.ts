import { doctors, nurses, initialState, Profile, Role } from "./data";
import { defaultJoinWindow, type JoinWindow } from "./call-window";
export { doctors, nurses, brand } from "./data";
export type { Profile, Role, Provider } from "./data";
export const roles: Role[] = ["Patient", "Family", "Doctor", "Nurse", "Admin"];
export type VisitStatus =
  "Requested" | "Confirmed" | "In Progress" | "Completed" | "Cancelled";
export type Visit = {
  id: string;
  providerId: string;
  providerKind?: "Doctor" | "Nurse";
  date: string;
  time: string;
  service: string;
  frequency: string;
  address: string;
  reason: string;
  providerName?: string;
  status: VisitStatus;
  checklist: boolean[];
  notes: string;
  /** The patient missed the call and asked the doctor for a new time. */
  rescheduleRequested?: boolean;
};
export type Medicine = {
  id: string;
  name: string;
  dosage: string;
  time: string;
  times?: string[];
  frequency: string;
  duration: string;
  logs: Record<string, "Taken" | "Skipped">;
  active: boolean;
};
export type RecordItem = {
  id: string;
  name: string;
  category: string;
  date: string;
  detail: string;
  uri?: string;
  mime?: string;
  fileId?: string;
  provenance?: {
    source: string;
    authorId: string;
    createdAt: string;
    version: number;
    updatedAt?: string;
  };
};
export type Consultation = {
  id: string;
  visitId: string;
  providerId: string;
  text: string;
  prescription: string;
  followUp: string;
};
export type Activity = {
  id: string;
  title: string;
  body: string;
  date: string;
  read: boolean;
  visitId?: string;
};
export type Session = { role: Role; providerId: string; identifier: string };
export type ClinicState = {
  version: 2;
  profile: Profile & { address: string };
  onboarded: boolean;
  session: Session | null;
  visits: Visit[];
  medicines: Medicine[];
  records: RecordItem[];
  consultations: Consultation[];
  savedConsultationVisitIds?: string[];
  activities: Activity[];
  approved: string[];
  issues: { id: string; subject: string; resolved: boolean }[];
  sos: boolean;
  /** Sent by the server with each snapshot, never stored. Missing means the defaults. */
  joinWindow?: JoinWindow;
};
export function hasSavedConsultation(s: ClinicState, visitId: string) {
  return (
    s.consultations.some((note) => note.visitId === visitId) ||
    s.savedConsultationVisitIds?.includes(visitId) === true
  );
}
/** Its doctor may still give a started online visit a new time until notes are saved, so a call of a few seconds is not final. */
export const canMoveStarted = (s: ClinicState, visit: Visit) =>
  s.session?.role === "Doctor" &&
  visit.providerId === s.session.providerId &&
  visit.status === "In Progress" &&
  visit.service === "Online Consultation" &&
  !hasSavedConsultation(s, visit.id);
export const providers = [...doctors, ...nurses];
let sequence = 0;
export const id = (prefix: string) =>
  prefix + "-" + Date.now() + "-" + ++sequence;
export const dayKey = (date = new Date()) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate())
  );
};
export const nextDays = (count = 14) =>
  Array.from({ length: count }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() + i + 1);
    return dayKey(date);
  });
export const formatDate = (date: string) =>
  new Date(date + "T12:00:00").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export const times = [
  "09:00 AM",
  "10:00 AM",
  "11:30 AM",
  "02:00 PM",
  "04:30 PM",
];
export const providerFor = (visit: Visit) =>
  providers.find((p) => p.id === visit.providerId) || {
    id: visit.providerId,
    name: visit.providerName?.trim() || "Assigned care professional",
    specialty: "Care team",
    experience: 0,
    initials: "CP",
    color: "#E1ECE2",
    rating: "",
    fee: 0,
    about: "",
    skills: "",
  };
export const nursing = (providerId: string) => providerId.startsWith("n");
export const nursingVisit = (
  visit: Pick<Visit, "providerId" | "providerKind">,
) =>
  visit.providerKind
    ? visit.providerKind === "Nurse"
    : nursing(visit.providerId);
export const terminal = (v: Visit) =>
  ["Completed", "Cancelled"].includes(v.status);
const MINUTE = 60_000;
// Visit times are India time wherever this runs.
const INDIA_OFFSET = 330 * MINUTE;
const visitDay = (visit: Pick<Visit, "date">) => Date.parse(visit.date + "T00:00:00+05:30");
export const visitStart = (visit: Pick<Visit, "date" | "time">) =>
  visitDay(visit) + slotMinutes(visit.time) * MINUTE;
/** The current minute in India, written the way visits store it. */
export function indiaSlot(now = new Date()) {
  const [date, clock] = new Date(now.getTime() + INDIA_OFFSET).toISOString().split("T");
  const hour = +clock.slice(0, 2);
  return {
    date,
    time: String(hour % 12 || 12).padStart(2, "0") + clock.slice(2, 5) + (hour < 12 ? " AM" : " PM"),
  };
}
/** Pass state.joinWindow, so the app shows the times the server enforces. */
export const visitJoinable = (visit: Visit, now = new Date(), window = defaultJoinWindow) =>
  now.getTime() < visitStart(visit) + window.late * MINUTE;
/** The window closed and the two people were never in the call together: the server moves a visit to In Progress when they are. */
export const callMissed = (visit: Visit, now = new Date(), window = defaultJoinWindow) =>
  visit.service === "Online Consultation" &&
  visit.status === "Confirmed" &&
  !visitJoinable(visit, now, window);
export const newTimeRequested = (visit: Visit) =>
  visit.status === "Confirmed" && !!visit.rescheduleRequested;
export function upcomingVisit(visit: Visit, now = new Date(), window = defaultJoinWindow) {
  return !terminal(visit) && (visitJoinable(visit, now, window) ||
    (visit.status === "In Progress" && now.getTime() < visitDay(visit) + 1440 * MINUTE));
}
// Expects visits in time order. A visit that has started counts only when nothing follows it.
export function nextVisit(visits: Visit[], now = new Date(), window = defaultJoinWindow) {
  const upcoming = visits.filter((visit) => upcomingVisit(visit, now, window));
  return upcoming.find((visit) => visitStart(visit) > now.getTime()) ?? upcoming[0];
}
const VISIT_MINUTES = 30;
/** "Start now" uses any minute, so visits on the same day can overlap without sharing a start time. */
// shortcut: compares one day only, so a clash across midnight is missed. Compare full times if doctors work past midnight.
export const slotsOverlap = (a: string, b: string) =>
  Math.abs(slotMinutes(a) - slotMinutes(b)) < VISIT_MINUTES;
export const overlapMessage = (time: string) =>
  "You have another visit at " + time + ". Move or finish it before starting this one.";

const doseCounts = {
  "Once daily": 1,
  "Twice daily": 2,
  "Three times daily": 3,
  "As needed": 0,
} as const;
type Frequency = keyof typeof doseCounts;
// Only wording with one clear meaning. Anything else gets no schedule and is left to the person.
const frequencyWording = new Map<string, Frequency>([
  ["once daily", "Once daily"],
  ["once a day", "Once daily"],
  ["daily", "Once daily"],
  ["every night", "Once daily"],
  ["twice daily", "Twice daily"],
  ["twice a day", "Twice daily"],
  ["bd", "Twice daily"],
  ["bid", "Twice daily"],
  ["three times daily", "Three times daily"],
  ["three times a day", "Three times daily"],
  ["thrice daily", "Three times daily"],
  ["thrice a day", "Three times daily"],
  ["tds", "Three times daily"],
  ["tid", "Three times daily"],
  ["as needed", "As needed"],
  ["prn", "As needed"],
]);
export const noReminders = "Reminders aren't available for this schedule.";

export const knownFrequency = (text = "") =>
  frequencyWording.get(text.trim().toLowerCase().replace(/\./g, "").replace(/\s+/g, " "));

export function doseCount(frequency: string) {
  const known = knownFrequency(frequency);
  return known ? doseCounts[known] : 0;
}

export function doseTimes(medicine: Medicine): string[] {
  if (!doseCount(medicine.frequency ?? "")) return [];
  return medicine.times ?? (medicine.time ? [medicine.time] : []);
}

export function doseKey(date: string, time: string, medicine: Medicine) {
  return !time || time === medicine.time ? date : date + "@" + time;
}

export function scheduledDoses(medicines: Medicine[], date: string) {
  return medicines.filter((medicine) => medicine.active).flatMap((medicine) =>
    doseTimes(medicine).map((time) => ({
      ...medicine, time, status: medicine.logs?.[doseKey(date, time, medicine)],
    })),
  );
}

export function validateDoseTimes(frequency: string, times: string[]) {
  if (Array.isArray(times) && times.length && !knownFrequency(frequency))
    throw new Error(noReminders + " Choose once, twice or three times daily, or save it without times.");
  if (!Array.isArray(times) || times.length !== doseCount(frequency) ||
      times.some((time) => typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) ||
      new Set(times).size !== times.length)
    throw new Error("Enter a distinct, valid 24-hour time (HH:MM) for each scheduled dose.");
}
export function createState(): ClinicState {
  return {
    version: 2,
    profile: { ...initialState.profile, address: "24, Green Park, Bengaluru" },
    onboarded: false,
    session: null,
    visits: [
      {
        id: "visit-welcome",
        providerId: "1",
        date: nextDays()[0],
        time: "10:00 AM",
        service: "Home Visit",
        frequency: "One visit",
        address: "24, Green Park, Bengaluru",
        reason: "Routine follow-up",
        status: "Confirmed",
        checklist: [false, false, false, false],
        notes: "",
      },
    ],
    medicines: initialState.medications.map((m) => ({
      ...m,
      logs: {},
      active: true,
    })),
    records: initialState.reports,
    consultations: [],
    activities: [
      {
        id: "welcome",
        title: "Welcome to your care space",
        body: "Your local demo is ready. Explore booking, visits and care updates.",
        date: new Date().toISOString(),
        read: false,
      },
    ],
    approved: providers.map((p) => p.id),
    issues: [],
    sos: false,
  };
}
export function migrate(raw: unknown): ClinicState {
  const base = createState();
  if (!raw || typeof raw !== "object") return base;
  const old = raw as Record<string, unknown>;
  if (old.version === 2) {
    if (
      !Array.isArray(old.visits) ||
      !Array.isArray(old.medicines) ||
      !Array.isArray(old.records)
    )
      throw new Error("Saved demo data is invalid.");
    return {
      ...base,
      ...old,
      profile: { ...base.profile, ...(old.profile as Profile) },
    } as ClinicState;
  }
  const previous = raw as typeof initialState;
  return {
    ...base,
    profile: { ...base.profile, ...previous.profile },
    records: previous.reports || base.records,
    visits: (previous.appointments || []).map((v) => ({
      id: v.id,
      providerId: providers.find((p) => p.name === v.provider)?.id || "1",
      date: v.date,
      time: v.time,
      service: v.type,
      frequency: "One visit",
      address: base.profile.address,
      reason: "Imported demo appointment",
      status: v.status,
      checklist: [false, false, false, false],
      notes: "",
    })),
    medicines: (previous.medications || initialState.medications).map((m) => ({
      ...m,
      logs:
        m.status === "Taken" || m.status === "Skipped"
          ? { [dayKey()]: m.status }
          : {},
      active: true,
    })),
    consultations: (previous.notes || []).map((n) => ({
      ...n,
      providerId: "1",
      visitId: "",
    })),
    sos: previous.sos || false,
  };
}
export type Action =
  | { type: "session"; session: Session | null }
  | { type: "profile"; profile: Partial<ClinicState["profile"]>; onboarding?: boolean }
  | {
      type: "book";
      visit: Omit<Visit, "id" | "status" | "checklist" | "notes">;
    }
  | { type: "status"; visitId: string; status: VisitStatus }
  | { type: "reschedule"; visitId: string; date: string; time: string }
  | { type: "requestReschedule"; visitId: string }
  | { type: "startNow"; visitId: string }
  | { type: "check"; visitId: string; index: number }
  | { type: "visitNote"; visitId: string; text: string }
  | {
      type: "consult";
      visitId: string;
      text: string;
      prescription: string;
      followUp: string;
      medicine?: Omit<Medicine, "id" | "logs" | "active">;
    }
  | { type: "medicine"; medicine: Omit<Medicine, "id" | "logs" | "active"> }
  | {
      type: "dose";
      medicineId: string;
      time?: string;
      date?: string;
      status: "Taken" | "Skipped" | "Pending";
    }
  | { type: "archiveMedicine"; medicineId: string }
  | { type: "record"; record: Omit<RecordItem, "id"> }
  | { type: "deleteRecord"; recordId: string }
  | { type: "read"; activityId?: string }
  | { type: "approve"; providerId: string }
  | { type: "issue"; subject: string }
  | { type: "resolve"; issueId: string }
  | { type: "sos"; active: boolean };
const createActivity = (
  s: ClinicState,
  title: string,
  body: string,
  visitId?: string,
  makeId: (prefix: string) => string = id,
) => ({
  ...s,
  activities: [
    {
      id: makeId("event"),
      title,
      body,
      visitId,
      date: new Date().toISOString(),
      read: false,
    },
    ...s.activities,
  ],
});
export const canRead = (s: ClinicState) =>
  !!s.session && (s.session.role !== "Family" || s.profile.consent);
export function visibleVisits(s: ClinicState) {
  if (!canRead(s)) return [];
  return [...s.visits]
    .filter(
      (v) =>
        !["Doctor", "Nurse"].includes(s.session!.role) ||
        v.providerId === s.session!.providerId,
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        slotMinutes(a.time) - slotMinutes(b.time),
    );
}
export function slotMinutes(time: string) {
  const match = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(time);
  if (!match) return 0;
  return ((+match[1] % 12) + (match[3] === "PM" ? 12 : 0)) * 60 + +match[2];
}
function requireAccess(s: ClinicState, allowed: Role[]) {
  if (!s.session || !allowed.includes(s.session.role) || !canRead(s))
    throw new Error("This action is not available for your current role.");
}
function ownVisit(s: ClinicState, visitId: string) {
  const visit = s.visits.find((v) => v.id === visitId);
  if (!visit) throw new Error("Visit not found.");
  if (
    ["Doctor", "Nurse"].includes(s.session?.role || "") &&
    visit.providerId !== s.session?.providerId
  )
    throw new Error("This visit belongs to another care professional.");
  return visit;
}
export function ageFromBirthDate(
  value: string,
  today = new Date(),
): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.toISOString().slice(0, 10) !== value) return null;
  const beforeBirthday =
    today.getMonth() + 1 < month ||
    (today.getMonth() + 1 === month && today.getDate() < day);
  const age = today.getFullYear() - year - Number(beforeBirthday);
  return age >= 1 && age <= 120 ? age : null;
}

export function validateProfile(
  name: string,
  age: string,
):
  { valid: true; name: string; age: string } | { valid: false; error: string } {
  const trimmedName = name.trim();
  const trimmedAge = age.trim();
  const hasDigitsInName = /\d/.test(trimmedName);
  const nameInvalid = !trimmedName || hasDigitsInName;

  const isWholeNumber = /^\d+$/.test(trimmedAge);
  const numericAge = isWholeNumber ? Number(trimmedAge) : NaN;
  const ageInvalid =
    !isWholeNumber ||
    !Number.isInteger(numericAge) ||
    numericAge < 1 ||
    numericAge > 120;

  if (nameInvalid && ageInvalid) {
    return {
      valid: false,
      error: "Enter a valid full name (no digits) and age from 1 to 120.",
    };
  }
  if (!trimmedName) {
    return { valid: false, error: "Enter your full name." };
  }
  if (hasDigitsInName) {
    return { valid: false, error: "Full name cannot contain numbers." };
  }
  if (ageInvalid) {
    return { valid: false, error: "Enter a whole-number age from 1 to 120." };
  }
  return { valid: true, name: trimmedName, age: String(numericAge) };
}

export function transition(
  s: ClinicState,
  a: Action,
  makeId: (prefix: string) => string = id,
): ClinicState {
  const activity = (
    state: ClinicState,
    title: string,
    body: string,
    visitId?: string,
  ) => createActivity(state, title, body, visitId, makeId);
  if (a.type === "session") return { ...s, session: a.session };
  if (a.type === "profile") {
    requireAccess(s, ["Patient"]);
    const profile = { ...s.profile, ...a.profile };
    const dateOfBirth = a.profile.dateOfBirth ?? s.profile.dateOfBirth;
    const age = dateOfBirth ? ageFromBirthDate(dateOfBirth) : null;
    if (dateOfBirth && age === null)
      throw new Error("Enter a valid date of birth for an age from 1 to 120.");
    const check = validateProfile(
      profile.name,
      age === null ? profile.age : String(age),
    );
    if (!check.valid) throw new Error(check.error);
    return activity(
      {
        ...s,
        profile: {
          ...profile,
          dateOfBirth,
          name: check.name,
          age: check.age,
        },
        onboarded: a.onboarding || s.onboarded,
      },
      "Profile updated",
      profile.consent
        ? "Family access is enabled."
        : "Family access is disabled.",
    );
  }
  if (a.type === "read")
    return {
      ...s,
      activities: s.activities.map((n) =>
        !a.activityId || n.id === a.activityId ? { ...n, read: true } : n,
      ),
    };
  if (a.type === "issue") {
    if (!a.subject.trim()) throw new Error("Describe the issue first.");
    return activity(
      {
        ...s,
        issues: [
          { id: makeId("issue"), subject: a.subject, resolved: false },
          ...s.issues,
        ],
      },
      "Support request created",
      a.subject,
    );
  }
  if (a.type === "approve" || a.type === "resolve") {
    requireAccess(s, ["Admin"]);
    return a.type === "approve"
      ? {
          ...s,
          approved: s.approved.includes(a.providerId)
            ? s.approved.filter((p) => p !== a.providerId)
            : [...s.approved, a.providerId],
        }
      : {
          ...s,
          issues: s.issues.map((i) =>
            i.id === a.issueId ? { ...i, resolved: true } : i,
          ),
        };
  }
  if (a.type === "book") {
    requireAccess(s, ["Patient", "Family"]);
    if (!s.approved.includes(a.visit.providerId))
      throw new Error("This professional is not accepting new bookings.");
    if (!nextDays(30).includes(a.visit.date) || !times.includes(a.visit.time))
      throw new Error("Select an available future date and time.");
    if (!a.visit.reason.trim())
      throw new Error("Tell your care team the reason for this visit.");
    if (a.visit.service !== "Online Consultation" && !a.visit.address.trim())
      throw new Error("Add your home visit address.");
    if (
      s.visits.some(
        (v) =>
          v.providerId === a.visit.providerId &&
          v.date === a.visit.date &&
          v.time === a.visit.time &&
          !terminal(v),
      )
    )
      throw new Error("This time is already booked. Please choose another.");
    const visit: Visit = {
      ...a.visit,
      id: makeId("visit"),
      status: nursingVisit(a.visit) ? "Requested" : "Confirmed",
      checklist: [false, false, false, false],
      notes: "",
    };
    return activity(
      { ...s, visits: [...s.visits, visit] },
      visit.status === "Requested"
        ? "Care request sent"
        : "Appointment confirmed",
      providerFor(visit).name +
        " · " +
        formatDate(visit.date) +
        " · " +
        visit.time,
      visit.id,
    );
  }
  if (
    ["status", "reschedule", "requestReschedule", "startNow", "check", "visitNote", "consult"].includes(a.type)
  ) {
    const action = a as Extract<Action, { visitId: string }>;
    const v = ownVisit(s, action.visitId);
    if (a.type === "status") {
      requireAccess(
        s,
        a.status === "Cancelled"
          ? ["Patient", "Family", "Admin"]
          : ["Doctor", "Nurse", "Admin"],
      );
      const allowed: Record<VisitStatus, VisitStatus[]> = {
        Requested: ["Confirmed", "Cancelled"],
        Confirmed: ["In Progress", "Cancelled"],
        "In Progress": ["Completed"],
        Completed: [],
        Cancelled: [],
      };
      if (!allowed[v.status].includes(a.status))
        throw new Error("This visit cannot move to that status.");
      if (
        a.status === "Completed" &&
        nursingVisit(v) &&
        (!v.checklist.every(Boolean) || !v.notes.trim())
      )
        throw new Error("Complete the care checklist and visit notes first.");
      if (
        a.status === "Completed" &&
        !nursingVisit(v) &&
        !hasSavedConsultation(s, v.id)
      )
        throw new Error("Save consultation notes before completing the visit.");
      return activity(
        {
          ...s,
          visits: s.visits.map((item) =>
            item.id === v.id ? { ...item, status: a.status } : item,
          ),
        },
        "Visit " + a.status.toLowerCase(),
        providerFor(v).name + " · " + formatDate(v.date),
        v.id,
      );
    }
    if (a.type === "reschedule") {
      requireAccess(s, ["Patient", "Family", "Doctor", "Admin"]);
      const restarting = canMoveStarted(s, v);
      if (!["Requested", "Confirmed"].includes(v.status) && !restarting)
        throw new Error("Only upcoming visits can be rescheduled.");
      if (!nextDays(30).includes(a.date) || !times.includes(a.time))
        throw new Error("Choose an available future date and time.");
      if (
        s.visits.some(
          (item) =>
            item.id !== v.id &&
            item.providerId === v.providerId &&
            item.date === a.date &&
            item.time === a.time &&
            !terminal(item),
        )
      )
        throw new Error("That slot is already booked.");
      return activity(
        {
          ...s,
          visits: s.visits.map((item) =>
            item.id === v.id
              ? {
                  ...item, date: a.date, time: a.time, rescheduleRequested: undefined,
                  status: restarting ? "Confirmed" : item.status,
                }
              : item,
          ),
        },
        "Appointment rescheduled",
        formatDate(a.date) + " · " + a.time,
        v.id,
      );
    }
    if (a.type === "requestReschedule") {
      requireAccess(s, ["Patient", "Family"]);
      if (v.status !== "Confirmed" || !callMissed(v, undefined, s.joinWindow))
        throw new Error("You can ask for a new time only after a confirmed online visit was missed.");
      if (v.rescheduleRequested)
        throw new Error("Your doctor already has this request.");
      return activity(
        {
          ...s,
          visits: s.visits.map((item) =>
            item.id === v.id ? { ...item, rescheduleRequested: true } : item,
          ),
        },
        "New time requested",
        providerFor(v).name + " · " + formatDate(v.date) + " · " + v.time,
        v.id,
      );
    }
    if (a.type === "startNow") {
      requireAccess(s, ["Doctor"]);
      if ((v.status !== "Confirmed" || v.service !== "Online Consultation") && !canMoveStarted(s, v))
        throw new Error("Only a confirmed online consultation can be started now.");
      const { early, late } = s.joinWindow ?? defaultJoinWindow;
      const minutesIn = (Date.now() - visitStart(v)) / MINUTE;
      if (minutesIn >= -early && minutesIn < late)
        throw new Error("This consultation is already open. Join it instead.");
      const slot = indiaSlot();
      const busy = s.visits.find(
        (item) =>
          item.id !== v.id &&
          item.providerId === v.providerId &&
          item.date === slot.date &&
          !terminal(item) &&
          slotsOverlap(item.time, slot.time),
      );
      if (busy) throw new Error(overlapMessage(busy.time));
      return activity(
        {
          ...s,
          visits: s.visits.map((item) =>
            item.id === v.id
              ? { ...item, ...slot, status: "Confirmed", rescheduleRequested: undefined }
              : item,
          ),
        },
        "Your doctor is ready now",
        providerFor(v).name + " · " + formatDate(slot.date) + " · " + slot.time,
        v.id,
      );
    }
    if (a.type === "check" || a.type === "visitNote") {
      requireAccess(s, ["Nurse"]);
      if (v.status !== "In Progress")
        throw new Error("Start the visit before updating care tasks.");
      if (a.type === "check" && (a.index < 0 || a.index > 3))
        throw new Error("Invalid care task.");
      return {
        ...s,
        visits: s.visits.map((item) =>
          item.id !== v.id
            ? item
            : a.type === "visitNote"
              ? { ...item, notes: a.text }
              : {
                  ...item,
                  checklist: item.checklist.map((value, i) =>
                    i === a.index ? !value : value,
                  ),
                },
        ),
      };
    }
    if (a.type === "consult") {
      requireAccess(s, ["Doctor"]);
      if (v.status !== "In Progress" || !a.text.trim())
        throw new Error("Start this visit and add consultation notes.");
      if (hasSavedConsultation(s, v.id))
        throw new Error(
          "Consultation notes have already been saved for this visit.",
        );
      if (a.followUp && !nextDays(30).includes(a.followUp))
        throw new Error("Choose a follow-up date within the next 30 days.");
      let next = {
        ...s,
        consultations: [
          {
            id: makeId("note"),
            visitId: v.id,
            providerId: v.providerId,
            text: a.text,
            prescription: a.prescription,
            followUp: a.followUp,
          },
          ...s.consultations,
        ],
      };
      if (a.medicine) {
        validateMedicine(a.medicine);
        next = {
          ...next,
          medicines: [
            { ...a.medicine, id: makeId("med"), logs: {}, active: true },
            ...next.medicines,
          ],
        };
      }
      return activity(
        next,
        "Your care plan is ready",
        "Consultation notes" +
          (a.medicine ? (a.medicine.time ? ", a medicine reminder" : ", a medicine") : "") +
          (a.followUp ? " and a follow-up recommendation" : "") +
          " added by " +
          providerFor(v).name +
          ".",
        v.id,
      );
    }
  }
  if (
    a.type === "medicine" ||
    a.type === "dose" ||
    a.type === "archiveMedicine"
  ) {
    requireAccess(s, ["Patient", "Family"]);
    if (a.type === "medicine") {
      validateMedicine(a.medicine);
      return activity(
        {
          ...s,
          medicines: [
            { ...a.medicine, id: makeId("med"), logs: {}, active: true },
            ...s.medicines,
          ],
        },
        a.medicine.time ? "Medicine reminder added" : "Medicine added",
        a.medicine.name + " · " + (a.medicine.times?.join(", ") || a.medicine.time || a.medicine.frequency),
      );
    }
    if (a.type === "archiveMedicine")
      return {
        ...s,
        medicines: s.medicines.map((m) =>
          m.id === a.medicineId ? { ...m, active: false } : m,
        ),
      };
    return {
      ...s,
      medicines: s.medicines.map((m) => {
        if (m.id !== a.medicineId) return m;
        const times = doseTimes(m);
        const time = a.time ?? times[0] ?? "";
        if ((times.length ? !times.includes(time) : time !== "") ||
            !["Taken", "Skipped", "Pending"].includes(a.status))
          throw new Error("Invalid medicine dose.");
        const date = a.date ?? dayKey();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            Math.abs(Date.parse(date) - Date.parse(dayKey())) > 86400000 ||
            !Number.isFinite(Date.parse(date)))
          throw new Error("Invalid dose date.");
        const key = doseKey(date, time, m);
        const logs = { ...m.logs };
        if (a.status === "Pending") delete logs[key];
        else logs[key] = a.status;
        return { ...m, logs };
      }),
    };
  }
  if (a.type === "record" || a.type === "deleteRecord") {
    requireAccess(s, ["Patient", "Admin"]);
    return a.type === "record"
      ? activity(
          {
            ...s,
            records: [{ ...a.record, id: makeId("record") }, ...s.records],
          },
          "Document added",
          a.record.name,
        )
      : { ...s, records: s.records.filter((r) => r.id !== a.recordId) };
  }
  if (a.type === "sos") {
    requireAccess(s, ["Patient", "Family"]);
    return activity(
      { ...s, sos: a.active },
      a.active ? "Demo SOS activated" : "Demo SOS ended",
      "Simulation only. No external contact or service was triggered.",
    );
  }
  return s;
}
function validateMedicine(m: Omit<Medicine, "id" | "logs" | "active">) {
  const times = m.times ?? (m.time ? [m.time] : []);
  validateDoseTimes(m.frequency, times);
  if (
    !m.name.trim() ||
    !m.dosage.trim() ||
    !m.frequency.trim() || m.time !== (times[0] ?? "")
  )
    throw new Error(
      "Enter the prescribed medicine, dosage and a valid 24-hour time (HH:MM).",
    );
}

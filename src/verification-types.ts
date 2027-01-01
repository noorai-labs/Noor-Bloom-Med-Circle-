export type VerificationKind = "Patient" | "Doctor" | "Nurse";
export const verificationDay = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
export type VerificationStatus =
  "Submitted" | "Needs information" | "Approved" | "Rejected" | "Suspended";
export type VerificationDetails = {
  fullName: string;
  country: "India";
  authority: string;
  registrationNumber: string;
  qualification: string;
  consent: boolean;
  specialty?: string;
  clinicCoordinates?: string;
  publicPhotoUrl?: string;
  yearsExperience?: string;
  patientsSeen?: string;
  reportedRating?: string;
  languages?: string[];
  modes?: string[];
  organizationId?: string;
  organizationName?: string;
};
export type VerificationApplication = {
  id: string;
  userId: string;
  kind: VerificationKind;
  status: VerificationStatus;
  revision: number;
  details: VerificationDetails;
  organization?: { id: string; name: string; code?: string } | null;
  reason: string;
  validUntil: string;
  submittedAt: string;
  updatedAt: string;
  documents: { id: string; name: string; mime: string }[];
};
/** An approval stops counting on its end date, as on the server. */
export const verificationExpired = (
  application: Pick<VerificationApplication, "status" | "validUntil">,
  today = verificationDay(),
) => application.status === "Approved" && application.validUntil <= today;
export type VerificationSnapshot = {
  applications: VerificationApplication[];
  reviewer: boolean;
};
export type VerificationSubmission = {
  kind: VerificationKind;
  revision: number;
  details: VerificationDetails;
  documents: string[];
};
export type VerificationDecision = {
  id: string;
  revision: number;
  status: VerificationStatus;
  reason: string;
  identityReference: string;
  registrationReference: string;
  validUntil: string;
};

export function parseClinicCoordinates(value: unknown) {
  if (typeof value !== "string") return null;
  const parts = value.split(",").map((part) => part.trim());
  if (
    parts.length !== 2 ||
    parts.some((part) => !/^[+-]?\d+(?:\.\d+)?$/.test(part))
  )
    return null;
  const [latitude, longitude] = parts.map(Number);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : null;
}

export function parsePublicPhotoUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return;
  try {
    const url = new URL(value.trim());
    if (url.protocol === "https:" && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    return;
  }
}

export const doctorStats = [
  { key: "yearsExperience", label: "Years of experience", max: 80, decimal: false },
  { key: "patientsSeen", label: "Patients seen", max: 10000000, decimal: false },
  { key: "reportedRating", label: "Rating out of 5", max: 5, decimal: true },
] as const;

export function parseDoctorStat(
  value: unknown,
  { max, decimal }: (typeof doctorStats)[number],
): number | null {
  if (value === undefined || (typeof value === "string" && !value.trim())) return null;
  const pattern = decimal ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/;
  if (typeof value !== "string" || !pattern.test(value.trim())) return NaN;
  const number = Number(value);
  return number <= max ? number : NaN;
}

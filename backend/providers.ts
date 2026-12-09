import { verificationDay } from "../src/verification-types";

export class ProviderError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type ProviderKind = "Doctor" | "Nurse" | "Caregiver";

type VerificationRow = {
  id: string;
  user_id: string;
  kind: ProviderKind;
  status: string;
  valid_until: string;
  details: string;
  updated_at: string;
};

export type PublicProvider = {
  id: string;
  name: string;
  kind: ProviderKind;
  qualification: string;
  registrationNumber: string;
  authority: string;
  specialty: string;
  languages: string[];
  modes: string[];
  city?: string;
  distanceKm?: number;
  verified: boolean;
};

const EARTH_RADIUS_KM = 6371;
const toRad = (deg: number) => (deg * Math.PI) / 180;

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const dist = 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
  return Math.round(dist * 10) / 10;
}

function recommendationScore(p: PublicProvider): number {
  let score = 0;
  if (p.specialty) score += 2;
  if (p.languages.length > 0) score += 2;
  if (p.modes.length > 0) score += 2;
  if (p.city) score += 1;
  if (p.distanceKm !== undefined) {
    score += Math.max(0, 5 - p.distanceKm / 5);
  }
  return score;
}

export async function providerRoute(
  request: Request,
  env: { DB: D1Database },
  user: string,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/v1/providers") {
    throw new ProviderError(404, "Endpoint not found.");
  }
  if (request.method !== "GET") {
    throw new ProviderError(405, "Method not allowed.");
  }

  const kindParam = url.searchParams.get("kind");
  if (
    kindParam &&
    kindParam !== "Doctor" &&
    kindParam !== "Nurse" &&
    kindParam !== "Caregiver"
  ) {
    throw new ProviderError(
      400,
      "Choose a valid provider kind (Doctor, Nurse, or Caregiver).",
    );
  }

  const specialtyParam = url.searchParams.get("specialty")?.trim();
  if (specialtyParam && specialtyParam.length > 100) {
    throw new ProviderError(
      400,
      "Specialty search filter must be 100 characters or fewer.",
    );
  }

  const languageParam = url.searchParams.get("language")?.trim();
  if (languageParam && languageParam.length > 50) {
    throw new ProviderError(
      400,
      "Language filter must be 50 characters or fewer.",
    );
  }

  const modeParam = url.searchParams.get("mode")?.trim();
  if (modeParam && !["in-person", "video", "all"].includes(modeParam)) {
    throw new ProviderError(
      400,
      "Choose a valid consultation mode (in-person, video, or all).",
    );
  }

  const cityParam = url.searchParams.get("city")?.trim();
  if (cityParam && cityParam.length > 80) {
    throw new ProviderError(
      400,
      "City filter must be 80 characters or fewer.",
    );
  }

  const latStr = url.searchParams.get("lat");
  const lngStr = url.searchParams.get("lng");
  let patientLat: number | null = null;
  let patientLng: number | null = null;
  if ((latStr !== null) !== (lngStr !== null)) {
    throw new ProviderError(
      400,
      "Provide valid latitude and longitude coordinates.",
    );
  }
  if (latStr !== null && lngStr !== null) {
    const lat = Number(latStr);
    const lng = Number(lngStr);
    if (
      !latStr.trim() ||
      !lngStr.trim() ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      throw new ProviderError(
        400,
        "Provide valid latitude and longitude coordinates.",
      );
    }
    patientLat = lat;
    patientLng = lng;
  }

  let radiusKm = 25;
  const radiusStr = url.searchParams.get("radiusKm");
  if (radiusStr !== null) {
    const parsed = Number(radiusStr);
    if (!radiusStr.trim() || !Number.isFinite(parsed) || parsed <= 0 || parsed > 500) {
      throw new ProviderError(
        400,
        "Radius must be a positive number up to 500 km.",
      );
    }
    radiusKm = parsed;
  }

  const sortParam = url.searchParams.get("sort")?.trim() || "recent";
  if (!["recent", "nearby", "recommended"].includes(sortParam)) {
    throw new ProviderError(
      400,
      "Choose a valid sort order (recent, nearby, or recommended).",
    );
  }
  if (sortParam === "nearby" && (patientLat === null || patientLng === null)) {
    throw new ProviderError(
      400,
      "Nearby sorting requires latitude and longitude coordinates.",
    );
  }

  let limit = 20;
  const limitStr = url.searchParams.get("limit");
  if (limitStr !== null) {
    const parsed = Number(limitStr);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
      throw new ProviderError(
        400,
        "Limit must be an integer between 1 and 50.",
      );
    }
    limit = parsed;
  }

  let offset = 0;
  const offsetStr = url.searchParams.get("offset");
  if (offsetStr !== null) {
    const parsed = Number(offsetStr);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new ProviderError(
        400,
        "Offset must be a non-negative integer.",
      );
    }
    offset = parsed;
  }

  const today = verificationDay();
  let query =
    "SELECT id, user_id, kind, status, valid_until, details, updated_at FROM verification_applications WHERE status = 'Approved' AND valid_until > ? AND kind IN ('Doctor', 'Nurse', 'Caregiver')";
  const bindings: unknown[] = [today];

  if (kindParam) {
    query += " AND kind = ?";
    bindings.push(kindParam);
  }

  query += " ORDER BY updated_at DESC, id ASC";

  const rows = await env.DB.prepare(query)
    .bind(...bindings)
    .all<VerificationRow>();

  const allProviders: PublicProvider[] = [];

  for (const row of rows.results) {
    let details: Record<string, unknown> = {};
    try {
      details = JSON.parse(row.details || "{}");
    } catch {
      details = {};
    }

    const qualification =
      typeof details.qualification === "string"
        ? details.qualification.trim()
        : "";
    const specialty =
      typeof details.specialty === "string" && details.specialty.trim()
        ? details.specialty.trim()
        : qualification ||
          (row.kind === "Doctor"
            ? "General Medicine"
            : row.kind === "Nurse"
              ? "Nursing Care"
              : "Home Caregiving");

    const languages =
      Array.isArray(details.languages) &&
      details.languages.every((l) => typeof l === "string") &&
      details.languages.length
        ? (details.languages as string[]).map((l) => l.trim()).filter(Boolean)
        : [];

    const modes =
      Array.isArray(details.modes) &&
      details.modes.every((m) => typeof m === "string") &&
      details.modes.length
        ? (details.modes as string[]).map((m) => m.trim()).filter(Boolean)
        : [];

    const city =
      typeof details.city === "string" && details.city.trim()
        ? details.city.trim()
        : undefined;

    let distanceKm: number | undefined;
    if (
      patientLat !== null &&
      patientLng !== null &&
      typeof details.latitude === "number" &&
      Number.isFinite(details.latitude) &&
      typeof details.longitude === "number" &&
      Number.isFinite(details.longitude)
    ) {
      distanceKm = haversineKm(
        patientLat,
        patientLng,
        details.latitude,
        details.longitude,
      );
    }

    const provider: PublicProvider = {
      id: row.user_id,
      name:
        typeof details.fullName === "string" && details.fullName.trim()
          ? details.fullName.trim()
          : row.kind === "Doctor"
            ? "Dr. Provider"
            : row.kind === "Nurse"
              ? "Nurse Provider"
              : "Caregiver Provider",
      kind: row.kind,
      qualification,
      registrationNumber:
        typeof details.registrationNumber === "string"
          ? details.registrationNumber.trim()
          : "",
      authority:
        typeof details.authority === "string" ? details.authority.trim() : "",
      specialty,
      languages,
      modes,
      ...(city ? { city } : {}),
      ...(distanceKm !== undefined ? { distanceKm } : {}),
      verified: true,
    };

    if (specialtyParam) {
      const q = specialtyParam.toLowerCase();
      const match =
        provider.specialty.toLowerCase().includes(q) ||
        provider.qualification.toLowerCase().includes(q);
      if (!match) continue;
    }

    if (languageParam) {
      const q = languageParam.toLowerCase();
      const match = provider.languages.some((l) => l.toLowerCase() === q);
      if (!match) continue;
    }

    if (modeParam && modeParam !== "all") {
      if (!provider.modes.includes(modeParam)) continue;
    }

    if (cityParam) {
      if (!provider.city || !provider.city.toLowerCase().includes(cityParam.toLowerCase())) {
        continue;
      }
    }

    if (patientLat !== null && patientLng !== null) {
      if (provider.distanceKm === undefined || provider.distanceKm > radiusKm) {
        continue;
      }
    }

    allProviders.push(provider);
  }

  if (sortParam === "nearby") {
    allProviders.sort(
      (a, b) =>
        (a.distanceKm ?? Number.POSITIVE_INFINITY) -
          (b.distanceKm ?? Number.POSITIVE_INFINITY) ||
        a.id.localeCompare(b.id),
    );
  } else if (sortParam === "recommended") {
    allProviders.sort(
      (a, b) =>
        recommendationScore(b) - recommendationScore(a) ||
        (a.distanceKm ?? Number.POSITIVE_INFINITY) -
          (b.distanceKm ?? Number.POSITIVE_INFINITY) ||
        a.id.localeCompare(b.id),
    );
  }

  const nearby = [...allProviders]
    .filter((p) => p.distanceKm !== undefined)
    .sort((a, b) => a.distanceKm! - b.distanceKm! || a.id.localeCompare(b.id))
    .slice(0, 5);

  const recommended = [...allProviders]
    .sort(
      (a, b) =>
        recommendationScore(b) - recommendationScore(a) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 5);

  const total = allProviders.length;
  const providers = allProviders.slice(offset, offset + limit);
  const hasMore = offset + providers.length < total;

  return Response.json({
    providers,
    nearby,
    recommended,
    pagination: {
      total,
      limit,
      offset,
      hasMore,
    },
  });
}

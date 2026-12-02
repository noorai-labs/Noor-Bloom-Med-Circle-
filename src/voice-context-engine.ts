/**
 * Unified Patient Knowledge & Multi-Turn Context Engine for BLOOM MED
 * Connects the voice agent to the patient state:
 * - Health records & diagnostic lab reports
 * - Doctor consultations and follow-up plans
 * - Active medicine schedules, dosages, today's adherence logs, and word-level fuzzy matching
 * - Allergies & clinical profile safety checks
 * - Multi-turn conversational memory (typed medicineId persistence)
 * - Clinical safety guardrails and emergency distress detection
 */

import {
  ClinicState,
  Medicine,
  dayKey,
  doctors,
  formatDate,
  nurses,
  slotMinutes,
} from "./clinic";
import { resolveVoiceIntent } from "./voice-adapter";
import { VoiceIntentResolution, VoiceLanguage } from "./voice-types";

export interface ConversationTurn {
  user: string;
  bloom: string;
  topic?:
    | "medicines"
    | "appointments"
    | "records"
    | "consultations"
    | "allergies"
    | "care_circle"
    | "emergency";
  medicineId?: string;
}

export interface AdvancedVoiceResponse extends VoiceIntentResolution {
  category?:
    | "records"
    | "consultation"
    | "medicine"
    | "appointment"
    | "allergy"
    | "care_circle"
    | "emergency"
    | "general";
  promptGroup?:
    | "medicine"
    | "appointment"
    | "records"
    | "booking"
    | "emergency"
    | "general";
  isEmergencyAlert?: boolean;
  highlightData?: string;
  medicineId?: string;
  followUps?: string[];
}

export interface MedicineMatchResult {
  match: Medicine | null;
  ambiguousMatches: Medicine[];
}

function levenshteinDistance(a: string, b: string): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const matrix: number[][] = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1,
        );
      }
    }
  }
  return matrix[b.length][a.length];
}

/**
 * Matches spoken candidate tokens/spans against active prescribed medicines.
 * Prefers unique exact matches before word-level fuzzy matches and surfaces
 * ambiguity when multiple medicines remain plausible.
 */
export function findMatchingMedicine(
  transcript: string,
  medicines: Medicine[],
): MedicineMatchResult {
  const activeMedicines = medicines.filter((m) => m.active);
  if (activeMedicines.length === 0) {
    return { match: null, ambiguousMatches: [] };
  }

  // Extract normalized alphanumeric candidate words (ignoring non-Latin transcripts cleanly)
  const rawTokens = transcript
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3);

  if (rawTokens.length === 0) {
    return { match: null, ambiguousMatches: [] };
  }

  // Build single tokens and adjacent two-word spans for multi-word medicine names
  const spans = new Set<string>(rawTokens);
  for (let i = 0; i < rawTokens.length - 1; i++) {
    spans.add(rawTokens[i] + rawTokens[i + 1]);
  }

  // 1. Exact candidate match pass
  const exactMatches: Medicine[] = [];
  for (const med of activeMedicines) {
    const medClean = med.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const medWords = med.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3);

    if (!medClean) continue;

    const isExact =
      spans.has(medClean) || medWords.some((mw) => spans.has(mw));
    if (isExact) {
      exactMatches.push(med);
    }
  }

  if (exactMatches.length === 1) {
    return { match: exactMatches[0], ambiguousMatches: [] };
  }
  if (exactMatches.length > 1) {
    return { match: null, ambiguousMatches: exactMatches };
  }

  // 2. Word/span-level fuzzy match pass (never compares against whole sentence)
  const fuzzyCandidates: { med: Medicine; dist: number }[] = [];
  for (const med of activeMedicines) {
    const medWords = med.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4);
    const medClean = med.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!medClean && medWords.length === 0) continue;

    const targets = medWords.length > 0 ? medWords : [medClean];
    let bestDist = Infinity;

    for (const token of spans) {
      if (token.length < 4) continue;
      for (const target of targets) {
        if (Math.abs(token.length - target.length) > 2) continue;
        const dist = levenshteinDistance(token, target);
        const maxAllowed = target.length >= 7 ? 2 : 1;
        if (dist <= maxAllowed && dist < bestDist) {
          bestDist = dist;
        }
      }
    }

    if (bestDist < Infinity) {
      fuzzyCandidates.push({ med, dist: bestDist });
    }
  }

  if (fuzzyCandidates.length === 0) {
    return { match: null, ambiguousMatches: [] };
  }

  fuzzyCandidates.sort((a, b) => a.dist - b.dist);
  const topDist = fuzzyCandidates[0].dist;
  const tiedTop = fuzzyCandidates
    .filter((c) => c.dist === topDist)
    .map((c) => c.med);

  if (tiedTop.length === 1) {
    return { match: tiedTop[0], ambiguousMatches: [] };
  }

  return { match: null, ambiguousMatches: tiedTop };
}

const GREEN_BUTTON_HINT: Record<VoiceLanguage, Record<"medicine" | "appointment" | "records" | "booking", string>> = {
  "en-IN": {
    medicine: "Tap the green arrow button below to open your Medicines schedule.",
    appointment: "Tap the green arrow button below to open your Appointments calendar.",
    records: "Tap the green arrow button below to open your Records & reports.",
    booking: "Tap the green arrow button below to browse Doctors & Nurses.",
  },
  "hi-IN": {
    medicine: "अपनी दवाइयों का पूरा समय देखने के लिए नीचे हरा तीर वाला बटन दबाएँ।",
    appointment: "अपनी मुलाकात का पूरा कैलेंडर देखने के लिए नीचे हरा तीर वाला बटन दबाएँ।",
    records: "अपनी रिपोर्ट और डॉक्टर के नोट्स देखने के लिए नीचे हरा तीर वाला बटन दबाएँ।",
    booking: "डॉक्टर या नर्स चुनने के लिए नीचे हरा तीर वाला बटन दबाएँ।",
  },
  "kn-IN": {
    medicine: "ನಿಮ್ಮ ಸಂಪೂರ್ಣ ಔಷಧಿ ವೇಳಾಪಟ್ಟಿ ನೋಡಲು ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಬಟನ್ ಒತ್ತಿರಿ.",
    appointment: "ನಿಮ್ಮ ಭೇಟಿಗಳ ಸಂಪೂರ್ಣ ವಿವರ ನೋಡಲು ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಬಟನ್ ಒತ್ತಿರಿ.",
    records: "ನಿಮ್ಮ ವರದಿಗಳು ಮತ್ತು ದಾಖಲೆಗಳನ್ನು ನೋಡಲು ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಬಟನ್ ಒತ್ತಿರಿ.",
    booking: "ವೈದ್ಯರು ಅಥವಾ ನರ್ಸ್ ಬುಕ್ ಮಾಡಲು ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಬಟನ್ ಒತ್ತಿರಿ.",
  },
  "ta-IN": {
    medicine: "உங்கள் மருந்து அட்டவணையைப் பார்க்க கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
    appointment: "உங்கள் சந்திப்பு விவரங்களைப் பார்க்க கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
    records: "உங்கள் அறிக்கைகளைப் பார்க்க கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
    booking: "மருத்துவர் அல்லது செவிலியரைப் பதிவு செய்ய கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
  },
  "te-IN": {
    medicine: "మీ పూర్తి మందుల షెడ్యూల్ చూడటానికి కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
    appointment: "మీ అపాయింట్‌మెంట్ వివరాల కోసం కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
    records: "మీ రిపోర్ట్‌లను చూడటానికి కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
    booking: "డాక్టర్ లేదా నర్సును ఎంచుకోవడానికి కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
  },
};

function getFollowUps(
  group: "medicine" | "appointment" | "records" | "booking" | "general",
  language: VoiceLanguage,
): string[] {
  const map: Record<VoiceLanguage, Record<typeof group, string[]>> = {
    "en-IN": {
      medicine: ["Today's plan", "Do I have any allergies?", "When is my next appointment?"],
      appointment: ["Show my medicines", "What did the doctor say?", "Book a doctor"],
      records: ["What did the doctor say?", "Do I have any allergies?", "Show my medicines"],
      booking: ["Show my appointments", "Show my medicines", "Today's plan"],
      general: ["Today's plan", "Show my medicines", "When is my next appointment?"],
    },
    "hi-IN": {
      medicine: ["आज का प्लान", "मेरी एलर्जी क्या है?", "मेरी अगली मुलाकात कब है?"],
      appointment: ["मेरी दवाइयाँ दिखाओ", "डॉक्टर ने क्या सलाह दी?", "डॉक्टर बुक करें"],
      records: ["डॉक्टर ने क्या सलाह दी?", "मेरी एलर्जी क्या है?", "मेरी दवाइयाँ दिखाओ"],
      booking: ["मेरी अगली मुलाकात कब है?", "मेरी दवाइयाँ दिखाओ", "आज का प्लान"],
      general: ["आज का प्लान", "मेरी दवाइयाँ दिखाओ", "मेरी अगली मुलाकात कब है?"],
    },
    "kn-IN": {
      medicine: ["ಇಂದಿನ ಯೋಜನೆ", "ನನ್ನ ಅಲರ್ಜಿ ಏನು?", "ನನ್ನ ಮುಂದಿನ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಯಾವಾಗ?"],
      appointment: ["ನನ್ನ ಮಾತ್ರೆಗಳು ತೋರಿಸಿ", "ವೈದ್ಯರ ಸಲಹೆ ಏನು?", "ಮನೆಗೆ ನರ್ಸ್ ಬುಕ್ ಮಾಡಿ"],
      records: ["ವೈದ್ಯರ ಸಲಹೆ ಏನು?", "ನನ್ನ ಅಲರ್ಜಿ ಏನು?", "ನನ್ನ ಮಾತ್ರೆಗಳು ತೋರಿಸಿ"],
      booking: ["ನನ್ನ ಮುಂದಿನ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಯಾವಾಗ?", "ನನ್ನ ಮಾತ್ರೆಗಳು ತೋರಿಸಿ", "ಇಂದಿನ ಯೋಜನೆ"],
      general: ["ಇಂದಿನ ಯೋಜನೆ", "ನನ್ನ ಮಾತ್ರೆಗಳು ತೋರಿಸಿ", "ನನ್ನ ಮುಂದಿನ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಯಾವಾಗ?"],
    },
    "ta-IN": {
      medicine: ["இன்றைய திட்டம்", "என் ஒவ்வாமை என்ன?", "எனது அடுத்த சந்திப்பு எப்போது?"],
      appointment: ["என் மருந்துகளை காட்டு", "மருத்துவர் குறிப்பு", "செவிலியரை பதிவு செய்"],
      records: ["மருத்துவர் குறிப்பு", "என் ஒவ்வாமை என்ன?", "என் மருந்துகளை காட்டு"],
      booking: ["எனது அடுத்த சந்திப்பு எப்போது?", "என் மருந்துகளை காட்டு", "இன்றைய திட்டம்"],
      general: ["இன்றைய திட்டம்", "என் மருந்துகளை காட்டு", "எனது அடுத்த சந்திப்பு எப்போது?"],
    },
    "te-IN": {
      medicine: ["నేటి ప్లాన్", "నా అలర్జీ వివరాలు", "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?"],
      appointment: ["నా మందులను చూపించు", "డాక్టర్ సలహా", "నర్సును బుక్ చేయండి"],
      records: ["డాక్టర్ సలహా", "నా అలర్జీ వివరాలు", "నా మందులను చూపించు"],
      booking: ["నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?", "నా మందులను చూపించు", "నేటి ప్లాన్"],
      general: ["నేటి ప్లాన్", "నా మందులను చూపించు", "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?"],
    },
  };
  return map[language]?.[group] || map["en-IN"][group];
}

function getSortedUpcomingVisits(
  clinicState?: ClinicState | null,
  referenceDate?: Date,
) {
  const now = referenceDate || new Date();
  const today = dayKey(now);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  return (clinicState?.visits || [])
    .filter((v) => {
      if (["Completed", "Cancelled"].includes(v.status)) return false;
      if (v.date > today) return true;
      if (v.date === today) {
        return slotMinutes(v.time) >= currentMinutes;
      }
      return false;
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        slotMinutes(a.time) - slotMinutes(b.time),
    );
}

/**
 * Evaluates patient transcript against clinic state and typed multi-turn history.
 */
export function evaluatePatientKnowledge(
  transcript: string,
  language: VoiceLanguage = "en-IN",
  clinicState?: ClinicState | null,
  history: ConversationTurn[] = [],
  referenceDate?: Date,
): AdvancedVoiceResponse {
  const t = transcript.toLowerCase().trim();
  const lastTurn = history.length > 0 ? history[history.length - 1] : null;
  const allMeds = clinicState?.medicines || [];
  const activeMeds = allMeds.filter((m) => m.active);

  // 1. EMERGENCY & SOS DISPATCH (Highest Priority Safety Guardrail)
  // Direct affirmative distress is NEVER suppressed by benign mentions in other clauses (e.g. "no difficulty walking but cannot breathe")
  const hasAffirmativeDistress =
    t.includes("cannot breathe") ||
    t.includes("can't breathe") ||
    t.includes("unable to breathe") ||
    t.includes("hard to breathe") ||
    t.includes("struggling to breathe") ||
    t.includes("gasping for breath") ||
    t.includes("chest pain") ||
    t.includes("collapsed") ||
    t.includes("severe dizziness") ||
    t.includes("heart attack") ||
    t.includes("emergency") ||
    t.includes("sos") ||
    t.includes("ambulance") ||
    t.includes("urgent help") ||
    // Hindi distress & emergency qualifiers
    t.includes("chhati me dard") ||
    t.includes("छाती में दर्द") ||
    t.includes("आपातकाल") ||
    t.includes("आपातकालीन") ||
    t.includes("इमरजेंसी") ||
    t.includes("एम्बुलेंस") ||
    // Kannada distress & emergency qualifiers
    t.includes("ಎದೆ ನೋವು") ||
    t.includes("ಉಸಿರಾಟದ ತೊಂದರೆ") ||
    t.includes("ಉಸಿರಾಡಲು ಕಷ್ಟ") ||
    t.includes("ತುರ್ತು") ||
    t.includes("ಆಂಬ್ಯುಲೆನ್ಸ್") ||
    // Tamil & Telugu emergency qualifiers
    t.includes("அவசர") ||
    t.includes("அவசரம்") ||
    t.includes("மூச்சுத்திணறல்") ||
    t.includes("అత్యవసర") ||
    t.includes("అత్యవసరం") ||
    t.includes("శ్వాస తీసుకోవడంలో ఇబ్బంది");

  // Specific negated breathing expressions (only negates when specifically referring to breathing)
  const isBreathingClauseNegated =
    t.includes("no difficulty breathing") ||
    t.includes("no trouble breathing") ||
    t.includes("no problem breathing") ||
    t.includes("no shortness of breath") ||
    t.includes("without shortness of breath") ||
    t.includes("not having difficulty breathing") ||
    t.includes("not having trouble breathing") ||
    t.includes("not having shortness of breath") ||
    t.includes("saans theek") ||
    t.includes("सांस ठीक") ||
    /(?:सांस|saans)[^\p{P}]*(?:कोई\s*)?(?:परेशानी|तकलीफ|दिक्कत)\s*नहीं/u.test(t) ||
    /(?:कोई\s*)?(?:परेशानी|तकलीफ|दिक्कत)\s*नहीं[^\p{P}]*(?:सांस|saans)/u.test(t);

  const hasIndicBreathingDistress =
    !isBreathingClauseNegated &&
    ((t.includes("सांस") || t.includes("saans")) &&
      (t.includes("तकलीफ") ||
        t.includes("परेशानी") ||
        t.includes("दिक्कत") ||
        t.includes("कठिनाई") ||
        t.includes("फूल") ||
        t.includes("नहीं आ") ||
        t.includes("रुक") ||
        t.includes("takleef") ||
        t.includes("pareshani") ||
        t.includes("dikkat") ||
        t.includes("kathinai") ||
        t.includes("phool") ||
        t.includes("nahi aa")));

  const hasEnglishDifficultyBreathing =
    !isBreathingClauseNegated &&
    (t.includes("difficulty breathing") ||
      t.includes("trouble breathing") ||
      t.includes("shortness of breath"));

  const isEmergencyRequest =
    hasAffirmativeDistress ||
    hasEnglishDifficultyBreathing ||
    hasIndicBreathingDistress;

  if (isEmergencyRequest) {
    let spoken =
      "Please sit down and remain calm. I am opening immediate emergency support.";
    if (language === "hi-IN") {
      spoken =
        "कृपया बैठ जाएँ और शांत रहें। मैं तुरंत आपातकालीन सहायता खोल रही हूँ।";
    } else if (language === "kn-IN") {
      spoken =
        "ದಯವಿಟ್ಟು ಕುಳಿತುಕೊಳ್ಳಿ ಮತ್ತು ಶಾಂತರಾಗಿರಿ. ನಾನು ತಕ್ಷಣ ತುರ್ತು ಸಹಾಯವನ್ನು ತೆರೆಯುತ್ತಿದ್ದೇನೆ.";
    } else if (language === "ta-IN") {
      spoken =
        "தயவுசெய்து அமைதியாக இருங்கள். உடனடி அவசர உதவியைத் திறக்கிறேன்.";
    } else if (language === "te-IN") {
      spoken =
        "దయచేసి ప్రశాంతంగా కూర్చోండి. నేను వెంటనే అత్యవసర సహాయాన్ని తెరుస్తున్నాను.";
    }
    return {
      intent: "EMERGENCY_SOS",
      confidence: 1.0,
      targetRoute: "/sos",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      isEmergencyAlert: true,
      category: "emergency",
      promptGroup: "emergency",
      highlightData: "Emergency Support",
    };
  }

  // 2. CLINICAL SAFETY REFUSAL (Before broad schedule/medicine branches)
  const isTreatmentQuery =
    t.includes("headache") ||
    t.includes("fever") ||
    t.includes("pain") ||
    t.includes("what medicine should i take") ||
    t.includes("which medicine should i take") ||
    t.includes("what should i take for") ||
    t.includes("which should i take for") ||
    t.includes("what to take for") ||
    t.includes("which to take for") ||
    t.includes("what medicine for") ||
    t.includes("which medicine for") ||
    t.includes("cure") ||
    t.includes("diagnose") ||
    t.includes("symptom") ||
    // Hindi
    t.includes("सिरदर्द") ||
    t.includes("बुखार") ||
    t.includes("दर्द") ||
    t.includes("कौन सी दवा") ||
    t.includes("क्या दवा लूँ") ||
    t.includes("इलाज") ||
    t.includes("sirdard") ||
    t.includes("bukhar") ||
    t.includes("dard") ||
    // Kannada
    t.includes("ತಲೆನೋವ") ||
    t.includes("ತಲೆನೋವು") ||
    t.includes("ಜ್ವರ") ||
    t.includes("ನೋವ") ||
    t.includes("ನೋವು") ||
    t.includes("ಯಾವ ಮಾತ್ರೆ") ||
    t.includes("ಚಿಕಿತ್ಸೆ") ||
    // Tamil
    t.includes("தலைவலி") ||
    t.includes("காய்ச்சல்") ||
    t.includes("வலி") ||
    t.includes("என்ன மாத்திரை") ||
    // Telugu
    t.includes("తలనొప్పి") ||
    t.includes("జ్వరం") ||
    t.includes("నొప్పి") ||
    t.includes("ఏ మందు");

  if (isTreatmentQuery) {
    const refusal = resolveVoiceIntent(transcript, language);
    return {
      ...refusal,
      category: "general",
      promptGroup: "general",
      highlightData: "Clinical Safety Guardrail",
      followUps: getFollowUps("general", language),
    };
  }

  // 3. MULTI-TURN MEDICATION FOLLOW-UP (Requires verified active medicineId)
  // Check if current utterance contains an explicit medicine name before defaulting to previous turn
  const explicitMedLookup = findMatchingMedicine(transcript, allMeds);
  const hasExplicitOrAmbiguousMed =
    Boolean(explicitMedLookup.match) ||
    explicitMedLookup.ambiguousMatches.length > 1;

  const followUpMed =
    !hasExplicitOrAmbiguousMed && lastTurn?.medicineId
      ? activeMeds.find((m) => m.id === lastTurn.medicineId)
      : undefined;

  if (
    followUpMed &&
    (t.includes("with food") ||
      t.includes("before food") ||
      t.includes("after food") ||
      t.includes("when should i take") ||
      t.includes("how to take") ||
      t.includes("did i take") ||
      t.includes("taken today") ||
      t.includes("khana khane") ||
      t.includes("ಊಟದ ನಂತರ") ||
      t.includes("ಊಟಕ್ಕೆ ಮುಂಚೆ"))
  ) {
    const isTaken = followUpMed.logs?.[dayKey(referenceDate || new Date())] === "Taken";
    const statusLine = isTaken ? "Marked as taken today." : "Scheduled for today.";
    const scheduleParts = [followUpMed.time, followUpMed.frequency]
      .filter(Boolean)
      .join(", ");
    let spoken = `${followUpMed.name} (${followUpMed.dosage})\n• Schedule: ${scheduleParts} (${statusLine})\n• Please check your printed prescription or ask your clinician before taking it with food.\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    if (language === "hi-IN") {
      spoken = `${followUpMed.name} (${followUpMed.dosage})\n• समय: ${scheduleParts} (${isTaken ? "आज ली जा चुकी है" : "आज लेना बाकी है"})\n• भोजन के साथ लेने के लिए कृपया अपना प्रिस्क्रिप्शन देखें या डॉक्टर से पूछें।\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "kn-IN") {
      spoken = `${followUpMed.name} (${followUpMed.dosage})\n• ವೇಳಾಪಟ್ಟಿ: ${scheduleParts}\n• ಊಟದೊಂದಿಗೆ ತೆಗೆದುಕೊಳ್ಳಲು ದಯವಿಟ್ಟು ನಿಮ್ಮ ಪ್ರಿಸ್ಕ್ರಿಪ್ಷನ್ ನೋಡಿ ಅಥವಾ ವೈದ್ಯರನ್ನು ಕೇಳಿ.\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "ta-IN") {
      spoken = `${followUpMed.name} (${followUpMed.dosage})\n• நேரம்: ${scheduleParts}\n• உணவுடன் எடுத்துக்கொள்வது குறித்து உங்கள் மருத்துவரின் குறிப்பைப் பார்க்கவும்.\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "te-IN") {
      spoken = `${followUpMed.name} (${followUpMed.dosage})\n• సమయం: ${scheduleParts}\n• ఆహారంతో తీసుకోవడానికి దయచేసి మీ డాక్టర్ ప్రిస్క్రిప్షన్ చూడండి.\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    }
    return {
      intent: "NAVIGATE_MEDICINES",
      confidence: 0.95,
      targetRoute: "/medicines",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "medicine",
      promptGroup: "medicine",
      highlightData: followUpMed.name,
      medicineId: followUpMed.id,
      followUps: getFollowUps("medicine", language),
    };
  }

  // 3b. TODAY'S PLAN / DAILY BRIEFING
  if (
    t.includes("today's plan") ||
    t.includes("todays plan") ||
    t.includes("daily summary") ||
    t.includes("my day") ||
    t.includes("आज का प्लान") ||
    t.includes("ಇಂದಿನ ಯೋಜನೆ") ||
    t.includes("இன்றைய திட்டம்") ||
    t.includes("నేటి ప్లాన్")
  ) {
    const now = referenceDate || new Date();
    const todayStr = dayKey(now);
    const pendingMeds = activeMeds.filter(
      (m) => m.logs?.[todayStr] !== "Taken",
    );
    const upcoming = getSortedUpcomingVisits(clinicState, referenceDate);
    const nextV = upcoming[0];
    const allergies = clinicState?.profile?.allergies || "None noted";

    let spoken = `Here is your simple plan for today:\n• Medicines left today: ${pendingMeds.length > 0 ? pendingMeds.map((m) => `${m.name} (${m.time})`).join(", ") : "All scheduled doses completed!"}\n• Next visit: ${nextV ? `${nextV.service} on ${formatDate(nextV.date)} at ${nextV.time}` : "No upcoming visits"}\n• Allergy note: ${allergies}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    if (language === "hi-IN") {
      spoken = `आज का आपका आसान विवरण:\n• आज की बाकी दवाइयाँ: ${pendingMeds.length > 0 ? pendingMeds.map((m) => `${m.name} (${m.time})`).join(", ") : "सभी दवाइयाँ ली जा चुकी हैं"}\n• अगली मुलाकात: ${nextV ? `${nextV.service} — ${formatDate(nextV.date)}, ${nextV.time}` : "कोई तय मुलाकात नहीं"}\n• एलर्जी: ${allergies}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "kn-IN") {
      spoken = `ಇಂದಿನ ನಿಮ್ಮ ಸರಳ ವಿವರ:\n• ಇಂದಿನ ಔಷಧಿಗಳು: ${pendingMeds.length > 0 ? pendingMeds.map((m) => `${m.name} (${m.time})`).join(", ") : "ಎಲ್ಲಾ ಔಷಧಿಗಳನ್ನು ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ"}\n• ಮುಂದಿನ ಭೇಟಿ: ${nextV ? `${nextV.service} — ${formatDate(nextV.date)}, ${nextV.time}` : "ಯಾವುದೇ ಭೇಟಿ ನಿಗದಿಯಾಗಿಲ್ಲ"}\n• ಅಲರ್ಜಿ: ${allergies}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "ta-IN") {
      spoken = `இன்றைய சுருக்கம்:\n• மீதமுள்ள மருந்துகள்: ${pendingMeds.length > 0 ? pendingMeds.map((m) => `${m.name} (${m.time})`).join(", ") : "அனைத்து மருந்துகளும் எடுக்கப்பட்டன"}\n• அடுத்த சந்திப்பு: ${nextV ? `${nextV.service} — ${formatDate(nextV.date)}, ${nextV.time}` : "சந்திப்பு இல்லை"}\n• ஒவ்வாமை: ${allergies}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "te-IN") {
      spoken = `ఈరోజు మీ సంక్షిప్త వివరాలు:\n• ఈరోజు మందులు: ${pendingMeds.length > 0 ? pendingMeds.map((m) => `${m.name} (${m.time})`).join(", ") : "అన్ని మందులు వేసుకున్నారు"}\n• తదుపరి అపాయింట్‌మెంట్: ${nextV ? `${nextV.service} — ${formatDate(nextV.date)}, ${nextV.time}` : "అపాయింట్‌మెంట్లు లేవు"}\n• అలర్జీ: ${allergies}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    }
    return {
      intent: "NAVIGATE_MEDICINES",
      confidence: 0.96,
      targetRoute: "/medicines",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "medicine",
      promptGroup: "medicine",
      highlightData: "Today's Plan",
      followUps: getFollowUps("medicine", language),
    };
  }

  // 3c. EMERGENCY CONTACT & FAMILY SHARING STATUS
  if (
    t.includes("emergency contact") ||
    t.includes("family sharing") ||
    t.includes("family consent") ||
    t.includes("my contact") ||
    t.includes("परिवार") ||
    t.includes("ಕುಟುಂಬ")
  ) {
    const contact = clinicState?.profile?.contact || "Not set yet";
    const consentOn = Boolean(clinicState?.profile?.consent);
    let spoken = `Your Care Profile Details:\n• Emergency / Family Contact: ${contact}\n• Family Sharing Permission: ${consentOn ? "Turned ON" : "Turned OFF"}\n\n${GREEN_BUTTON_HINT[language].records}`;
    if (language === "hi-IN") {
      spoken = `आपकी संपर्क जानकारी:\n• आपातकालीन / परिवार संपर्क: ${contact}\n• परिवार साझाकरण: ${consentOn ? "चालू है" : "बंद है"}\n\n${GREEN_BUTTON_HINT[language].records}`;
    } else if (language === "kn-IN") {
      spoken = `ನಿಮ್ಮ ಸಂಪರ್ಕ ವಿವರ:\n• ತುರ್ತು / ಕುಟುಂಬ ಸಂಪರ್ಕ: ${contact}\n• ಕುಟುಂಬ ಹಂಚಿಕೆ: ${consentOn ? "ಆನ್ ಆಗಿದೆ" : "ಆಫ್ ಆಗಿದೆ"}\n\n${GREEN_BUTTON_HINT[language].records}`;
    } else if (language === "ta-IN") {
      spoken = `உங்கள் தொடர்பு விவரம்:\n• குடும்பத் தொடர்பு: ${contact}\n• குடும்பப் பகிர்வு: ${consentOn ? "இயக்கத்தில் உள்ளது" : "நிறுத்தப்பட்டுள்ளது"}\n\n${GREEN_BUTTON_HINT[language].records}`;
    } else if (language === "te-IN") {
      spoken = `మీ సంప్రదింపు వివరాలు:\n• కుటుంబ సంప్రదింపు: ${contact}\n• కుటుంబ షేరింగ్: ${consentOn ? "ఆన్‌లో ఉంది" : "ఆఫ్‌లో ఉంది"}\n\n${GREEN_BUTTON_HINT[language].records}`;
    }
    return {
      intent: "NAVIGATE_RECORDS",
      confidence: 0.93,
      targetRoute: "/(tabs)/records",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "care_circle",
      promptGroup: "records",
      highlightData: "Care Contact",
      followUps: getFollowUps("records", language),
    };
  }

  // 3d. AVAILABLE DOCTORS / NURSES & FEES DIRECTORY
  if (
    t.includes("available doctor") ||
    t.includes("which doctor") ||
    t.includes("doctor list") ||
    t.includes("doctor fee") ||
    t.includes("which nurse") ||
    t.includes("available nurse") ||
    t.includes("डॉक्टर कौन") ||
    t.includes("ವೈದ್ಯರು ಯಾರು")
  ) {
    const docList = (doctors || [])
      .map((d) => `• ${d.name} (${d.specialty}) — ₹${d.fee}`)
      .join("\n");
    const nurseList = (nurses || [])
      .map((n) => `• ${n.name} (${n.specialty}) — ₹${n.fee}`)
      .join("\n");
    const listText = [docList, nurseList].filter(Boolean).join("\n");
    let spoken = `Available Care Professionals:\n${listText || "• View verified doctors and home nurses inside Find Care."}\n\n${GREEN_BUTTON_HINT[language].booking}`;
    if (language === "hi-IN") {
      spoken = `उपलब्ध डॉक्टर और नर्स:\n${listText || "• क्लिनिक और होम केयर के लिए उपलब्ध डॉक्टर देखें।"}\n\n${GREEN_BUTTON_HINT[language].booking}`;
    } else if (language === "kn-IN") {
      spoken = `ಲಭ್ಯವಿರುವ ವೈದ್ಯರು ಮತ್ತು ನರ್ಸ್‌ಗಳು:\n${listText || "• ಲಭ್ಯವಿರುವ ವೈದ್ಯರು ಮತ್ತು ನರ್ಸ್‌ಗಳನ್ನು ನೋಡಿ."}\n\n${GREEN_BUTTON_HINT[language].booking}`;
    }
    return {
      intent: "NAVIGATE_BOOKING",
      confidence: 0.94,
      targetRoute: "/discover",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "general",
      promptGroup: "booking",
      highlightData: "Doctors & Fees",
      followUps: getFollowUps("booking", language),
    };
  }

  // 4. EXPLICIT BOOKING / FIND CARE (checked before "visit" in appointments & Tamil "பதிவு" in records)
  const isBookingAction =
    t.includes("book ") ||
    t.includes("book a") ||
    t.includes("find doctor") ||
    t.includes("find nurse") ||
    t.includes("find care") ||
    ((t.includes("home care") || t.includes("home visit")) &&
      (t.includes("book") ||
        t.includes("find") ||
        t.includes("schedule") ||
        t.includes("need") ||
        t.includes("request") ||
        t.includes("बुक") ||
        t.includes("ಬುಕ್") ||
        t.includes("பதிவு") ||
        t.includes("బుక్"))) ||
    t.includes("बुक") ||
    t.includes("ಬುಕ್") ||
    t.includes("பதிவு செய்") ||
    t.includes("செவிலியரை") ||
    t.includes("బుక్") ||
    t.includes("బుకింగ్");

  if (isBookingAction) {
    let spoken = `Here is your care booking guide:\n• Choose verified doctors or home nurses, view their fee and timing, and book a visit.\n\n${GREEN_BUTTON_HINT[language].booking}`;
    if (language === "hi-IN") {
      spoken = `यहाँ डॉक्टर और नर्स बुक करने की जानकारी है:\n• आप क्लिनिक या घर के लिए डॉक्टर और नर्स चुन सकते हैं।\n\n${GREEN_BUTTON_HINT[language].booking}`;
    } else if (language === "kn-IN") {
      spoken = `ಇಲ್ಲಿ ವೈದ್ಯರು ಮತ್ತು ನರ್ಸ್ ಬುಕಿಂಗ್ ವಿವರವಿದೆ:\n• ನೀವು ಮನೆ ಭೇಟಿ ಅಥವಾ ಕ್ಲಿನಿಕ್ ಭೇಟಿಯನ್ನು ಆಯ್ಕೆ ಮಾಡಬಹುದು.\n\n${GREEN_BUTTON_HINT[language].booking}`;
    } else if (language === "ta-IN") {
      spoken = `மருத்துவர்கள் மற்றும் செவிலியர்களின் விவரங்கள்:\n• கிளினிக் அல்லது வீட்டுப் பராமரிப்பிற்கு முன்பதிவு செய்யலாம்.\n\n${GREEN_BUTTON_HINT[language].booking}`;
    } else if (language === "te-IN") {
      spoken = `డాక్టర్ మరియు నర్సు బుకింగ్ వివరాలు:\n• మీరు క్లినిక్ లేదా హోమ్ విజిట్‌ను ఎంచుకోవచ్చు.\n\n${GREEN_BUTTON_HINT[language].booking}`;
    }
    return {
      intent: "NAVIGATE_BOOKING",
      confidence: 0.95,
      targetRoute: "/discover",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "general",
      promptGroup: "booking",
      highlightData: "Find & Book Care",
      followUps: getFollowUps("booking", language),
    };
  }

  // 5. HEALTH RECORDS & LAB REPORTS KNOWLEDGE
  if (
    t.includes("record") ||
    t.includes("report") ||
    t.includes("lab") ||
    t.includes("blood test") ||
    t.includes("test result") ||
    t.includes("scan") ||
    t.includes("x-ray") ||
    t.includes("रिपोर्ट") ||
    t.includes("रिकॉर्ड") ||
    t.includes("जांच") ||
    t.includes("ದಾಖಲೆ") ||
    t.includes("ವರದಿ") ||
    t.includes("அறிக்கை") ||
    t.includes("பதிவு") ||
    t.includes("రికార్డు") ||
    t.includes("నివేదిక")
  ) {
    const records = clinicState?.records || [];
    let spoken: string;
    if (records.length > 0) {
      const recordSummary = records
        .slice(0, 3)
        .map((r) => `• ${r.name} (${r.category}) — ${formatDate(r.date)}`)
        .join("\n");
      spoken = `Here are your health reports & records (${records.length}):\n${recordSummary}\n\n${GREEN_BUTTON_HINT[language].records}`;
      if (language === "hi-IN") {
        spoken = `यहाँ आपकी स्वास्थ्य रिपोर्ट और रिकॉर्ड हैं (${records.length}):\n${recordSummary}\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "kn-IN") {
        spoken = `ಇಲ್ಲಿ ನಿಮ್ಮ ಆರೋಗ್ಯ ವರದಿಗಳು ಮತ್ತು ದಾಖಲೆಗಳಿವೆ (${records.length}):\n${recordSummary}\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "ta-IN") {
        spoken = `உங்கள் மருத்துவ அறிக்கைகள் (${records.length}):\n${recordSummary}\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "te-IN") {
        spoken = `మీ ఆరోగ్య రిపోర్ట్‌లు మరియు రికార్డులు (${records.length}):\n${recordSummary}\n\n${GREEN_BUTTON_HINT[language].records}`;
      }
    } else {
      spoken = `You have no health documents saved right now.\n\n${GREEN_BUTTON_HINT[language].records}`;
      if (language === "hi-IN") {
        spoken = `आपके स्वास्थ्य फ़ोल्डर में अभी कोई रिपोर्ट नहीं है।\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "kn-IN") {
        spoken = `ನಿಮ್ಮ ಆರೋಗ್ಯ ಫೋಲ್ಡರ್‌ನಲ್ಲಿ ಸದ್ಯಕ್ಕೆ ಯಾವುದೇ ವರದಿಗಳಿಲ್ಲ.\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "ta-IN") {
        spoken = `உங்கள் கோப்பில் தற்போது மருத்துவ அறிக்கைகள் இல்லை.\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "te-IN") {
        spoken = `మీ ఫోల్డర్‌లో ప్రస్తుతం ఆరోగ్య రిపోర్ట్‌లు లేవు.\n\n${GREEN_BUTTON_HINT[language].records}`;
      }
    }
    return {
      intent: "NAVIGATE_RECORDS",
      confidence: 0.96,
      targetRoute: "/(tabs)/records",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "records",
      promptGroup: "records",
      highlightData: `${records.length} Active Records`,
      followUps: getFollowUps("records", language),
    };
  }

  // 6. DOCTOR CONSULTATIONS & CARE PLANS KNOWLEDGE
  if (
    t.includes("doctor say") ||
    t.includes("consultation") ||
    t.includes("doctor notes") ||
    t.includes("care plan") ||
    t.includes("follow up") ||
    t.includes("सलाह") ||
    t.includes("परामर्श") ||
    t.includes("ವೈದ್ಯರ ಸಲಹೆ")
  ) {
    const consults = clinicState?.consultations || [];
    if (consults.length > 0) {
      const latest = consults[0];
      let spoken = `Here are your doctor notes:\n• Advice: "${latest.text}"\n• Follow-up: ${latest.followUp}\n\n${GREEN_BUTTON_HINT[language].records}`;
      if (language === "hi-IN") {
        spoken = `यहाँ आपके डॉक्टर की सलाह है:\n• सलाह: "${latest.text}"\n• अगली जांच: ${latest.followUp}\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "kn-IN") {
        spoken = `ಇಲ್ಲಿ ನಿಮ್ಮ ವೈದ್ಯರ ಸಲಹೆಯಿದೆ:\n• ಸಲಹೆ: "${latest.text}"\n• ಮುಂದಿನ ಭೇಟಿ: ${latest.followUp}\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "ta-IN") {
        spoken = `மருத்துவரின் குறிப்பு:\n• ஆலோசனை: "${latest.text}"\n• தொடர் சந்திப்பு: ${latest.followUp}\n\n${GREEN_BUTTON_HINT[language].records}`;
      } else if (language === "te-IN") {
        spoken = `డాక్టర్ సలహా:\n• సలహా: "${latest.text}"\n• ఫాలో-అప్: ${latest.followUp}\n\n${GREEN_BUTTON_HINT[language].records}`;
      }
      return {
        intent: "NAVIGATE_RECORDS",
        confidence: 0.95,
        targetRoute: "/(tabs)/records",
        spokenResponse: spoken,
        requiresConfirmation: false,
        isMedicalQuery: false,
        category: "consultation",
        promptGroup: "records",
        highlightData: "Doctor Consultation Plan",
        followUps: getFollowUps("records", language),
      };
    }
  }

  // 7. ALLERGIES & CLINICAL PROFILE ALERTS
  if (
    t.includes("allerg") ||
    t.includes("allergic") ||
    t.includes("एलर्जी") ||
    t.includes("ಅಲರ್ಜಿ")
  ) {
    const allergies =
      clinicState?.profile?.allergies || "No active allergies recorded";
    let spoken = `Here are your allergy details:\n• Recorded Allergies: ${allergies}\n• Always tell your doctor before starting any new medicine.\n\n${GREEN_BUTTON_HINT[language].records}`;
    if (language === "hi-IN") {
      spoken = `आपकी एलर्जी जानकारी:\n• दर्ज एलर्जी: ${allergies}\n• कोई भी नई दवा लेने से पहले डॉक्टर को ज़रूर बताएं।\n\n${GREEN_BUTTON_HINT[language].records}`;
    } else if (language === "kn-IN") {
      spoken = `ನಿಮ್ಮ ಅಲರ್ಜಿ ವಿವರ:\n• ದಾಖಲಾದ ಅಲರ್ಜಿ: ${allergies}\n• ಹೊಸ ಔಷಧಿ ತೆಗೆದುಕೊಳ್ಳುವ ಮುನ್ನ ವೈದ್ಯರಿಗೆ ತಿಳಿಸಿ.\n\n${GREEN_BUTTON_HINT[language].records}`;
    } else if (language === "ta-IN") {
      spoken = `உங்கள் ஒவ்வாமை விவரம்:\n• பதிவு செய்யப்பட்டவை: ${allergies}\n\n${GREEN_BUTTON_HINT[language].records}`;
    } else if (language === "te-IN") {
      spoken = `మీ అలర్జీ వివరాలు:\n• నమోదైనవి: ${allergies}\n\n${GREEN_BUTTON_HINT[language].records}`;
    }
    return {
      intent: "NAVIGATE_RECORDS",
      confidence: 0.94,
      targetRoute: "/(tabs)/records",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "allergy",
      promptGroup: "records",
      highlightData: `Allergies: ${allergies}`,
      followUps: getFollowUps("records", language),
    };
  }

  // 8. SPECIFIC MEDICINE LOOKUP (ACTIVE MEDICINES ONLY + WORD-LEVEL FUZZY MATCH)
  const medLookup = findMatchingMedicine(transcript, allMeds);
  if (medLookup.ambiguousMatches.length > 1) {
    const names = medLookup.ambiguousMatches.map((m) => m.name).join(" or ");
    let spoken = `Did you mean ${names}? Please say or tap the medicine name again.`;
    if (language === "hi-IN") {
      spoken = `क्या आपका मतलब ${names} से था? कृपया दवा का नाम फिर से बताएं।`;
    } else if (language === "kn-IN") {
      spoken = `ನೀವು ಹೇಳಿದ್ದು ${names} ಎನ್ನುವುದಾ? ದಯವಿಟ್ಟು ಔಷಧಿಯ ಹೆಸರನ್ನು ಮತ್ತೆ ಹೇಳಿ.`;
    }
    return {
      intent: "NAVIGATE_MEDICINES",
      confidence: 0.75,
      spokenResponse: spoken,
      requiresConfirmation: true,
      isMedicalQuery: false,
      category: "medicine",
      promptGroup: "medicine",
      followUps: getFollowUps("medicine", language),
    };
  }

  if (medLookup.match) {
    const matchedMed = medLookup.match;
    const isTaken = matchedMed.logs?.[dayKey()] === "Taken";
    const statusNote = isTaken
      ? "Marked as taken today."
      : "Scheduled for today.";
    let spoken = `Here are your medicine details:\n• ${matchedMed.name} (${matchedMed.dosage})\n• Time: ${matchedMed.time} · ${statusNote}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    if (language === "hi-IN") {
      spoken = `यहाँ आपकी दवाई की जानकारी है:\n• ${matchedMed.name} (${matchedMed.dosage})\n• समय: ${matchedMed.time} · ${isTaken ? "आज ली जा चुकी है" : "आज लेना बाकी है"}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "kn-IN") {
      spoken = `ಇಲ್ಲಿ ನಿಮ್ಮ ಔಷಧಿಯ ವಿವರವಿದೆ:\n• ${matchedMed.name} (${matchedMed.dosage})\n• ಸಮಯ: ${matchedMed.time} · ${isTaken ? "ಇಂದು ತೆಗೆದುಕೊಳ್ಳಲಾಗಿದೆ" : "ಇಂದು ತೆಗೆದುಕೊಳ್ಳಬೇಕು"}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "ta-IN") {
      spoken = `உங்கள் மருந்து விவரம்:\n• ${matchedMed.name} (${matchedMed.dosage})\n• நேரம்: ${matchedMed.time} · ${isTaken ? "இன்று எடுத்துக்கொள்ளப்பட்டது" : "இன்று திட்டமிடப்பட்டுள்ளது"}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    } else if (language === "te-IN") {
      spoken = `మీ మందుల వివరాలు:\n• ${matchedMed.name} (${matchedMed.dosage})\n• సమయం: ${matchedMed.time} · ${isTaken ? "ఈరోజు వేసుకోబడింది" : "ఈరోజు షెడ్యూల్ చేయబడింది"}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
    }
    return {
      intent: "NAVIGATE_MEDICINES",
      confidence: 0.97,
      targetRoute: "/medicines",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "medicine",
      promptGroup: "medicine",
      highlightData: `${matchedMed.name} ${matchedMed.dosage}`,
      medicineId: matchedMed.id,
      followUps: getFollowUps("medicine", language),
    };
  }

  // 9. COMPREHENSIVE DAILY MEDICINES SCHEDULE
  if (
    t.includes("medicine") ||
    t.includes("tablet") ||
    t.includes("pill") ||
    t.includes("prescription") ||
    t.includes("remind") ||
    t.includes("dose") ||
    t.includes("दवा") ||
    t.includes("माತ್ರೆ") ||
    t.includes("ಮಾತ್ರೆ") ||
    t.includes("ಔಷಧ") ||
    t.includes("மருந்து") ||
    t.includes("మందు") ||
    t.includes("ఔషధం")
  ) {
    const todayStr = dayKey(referenceDate || new Date());
    let spoken: string;
    if (activeMeds.length > 0) {
      const medLines = activeMeds
        .map((m) => {
          const taken = m.logs?.[todayStr] === "Taken";
          return `• ${m.name} (${m.dosage}) — ${m.time} · ${taken ? "Taken" : "Pending"}`;
        })
        .join("\n");
      spoken = `Here are your medicine details (${activeMeds.length} active):\n${medLines}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      if (language === "hi-IN") {
        spoken = `यहाँ आपकी दवाइयों की पूरी जानकारी है (${activeMeds.length} सक्रिय):\n${medLines}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      } else if (language === "kn-IN") {
        spoken = `ಇಲ್ಲಿ ನಿಮ್ಮ ಔಷಧಿಗಳ ವಿವರವಿದೆ (ಇಂದು ${activeMeds.length} ಔಷಧಿಗಳಿವೆ):\n${medLines}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      } else if (language === "ta-IN") {
        spoken = `உங்கள் மருந்துகளின் விவரங்கள் (${activeMeds.length}):\n${medLines}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      } else if (language === "te-IN") {
        spoken = `మీ మందుల వివరాలు (${activeMeds.length}):\n${medLines}\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      }
    } else {
      spoken = `You currently have no active medicines scheduled.\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      if (language === "hi-IN") {
        spoken = `अभी आपकी कोई सक्रिय दवाई निर्धारित नहीं है।\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      } else if (language === "kn-IN") {
        spoken = `ಸದ್ಯಕ್ಕೆ ನಿಮಗೆ ಯಾವುದೇ ಸಕ್ರಿಯ ಔಷಧಿಗಳಿಲ್ಲ.\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      } else if (language === "ta-IN") {
        spoken = `தற்போது செயலில் உள்ள மருந்துகள் எதுவும் இல்லை.\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      } else if (language === "te-IN") {
        spoken = `ప్రస్తుతం మీకు చురుకైన మందులు లేవు.\n\n${GREEN_BUTTON_HINT[language].medicine}`;
      }
    }
    return {
      intent: "NAVIGATE_MEDICINES",
      confidence: 0.96,
      targetRoute: "/medicines",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "medicine",
      promptGroup: "medicine",
      highlightData: `${activeMeds.length} Active Prescriptions`,
      followUps: getFollowUps("medicine", language),
    };
  }

  // 10. UPCOMING APPOINTMENTS & CLINIC VISITS (Sorted by date & slotMinutes, >= today)
  if (
    t.includes("appointment") ||
    t.includes("visit") ||
    t.includes("schedule") ||
    t.includes("doctor coming") ||
    t.includes("मुलाकात") ||
    t.includes("अपॉइंटमेंट") ||
    t.includes("ಭೇಟಿ") ||
    t.includes("ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್") ||
    t.includes("ಅಪಾಯಿಂಟ್ಮೆಂಟ್") ||
    t.includes("சந்திப்பு") ||
    t.includes("எப்போது") ||
    t.includes("అపాయింట్‌మెంట్") ||
    t.includes("ఎప్పుడు")
  ) {
    const upcoming = getSortedUpcomingVisits(clinicState, referenceDate);

    let spoken: string;
    let highlightData = "No Upcoming Visits";
    if (upcoming.length > 0) {
      const nextV = upcoming[0];
      const dateStr = formatDate(nextV.date);
      highlightData = `${nextV.service} on ${nextV.date}`;
      spoken = `Here are your appointment details:\n• Visit: ${nextV.service}\n• Date & Time: ${dateStr} at ${nextV.time}\n• Status: ${nextV.status}\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      if (language === "hi-IN") {
        spoken = `यहाँ आपकी मुलाकात की जानकारी है:\n• सेवा: ${nextV.service}\n• तारीख और समय: ${dateStr}, ${nextV.time}\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      } else if (language === "kn-IN") {
        spoken = `ಇಲ್ಲಿ ನಿಮ್ಮ ಭೇಟಿಯ ವಿವರವಿದೆ:\n• ಸೇವೆ: ${nextV.service}\n• ದಿನಾಂಕ ಮತ್ತು ಸಮಯ: ${dateStr}, ${nextV.time}\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      } else if (language === "ta-IN") {
        spoken = `உங்கள் சந்திப்பு விவரங்கள்:\n• சேவை: ${nextV.service}\n• தேதி மற்றும் நேரம்: ${dateStr}, ${nextV.time}\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      } else if (language === "te-IN") {
        spoken = `మీ అపాయింట్‌మెంట్ వివరాలు:\n• సేవ: ${nextV.service}\n• తేదీ & సమయం: ${dateStr}, ${nextV.time}\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      }
    } else {
      spoken = `You currently have no upcoming appointments scheduled.\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      if (language === "hi-IN") {
        spoken = `आपकी कोई आगामी मुलाकात निर्धारित नहीं है।\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      } else if (language === "kn-IN") {
        spoken = `ನಿಮ್ಮ ಮುಂದಿನ ಭೇಟಿಗಳು ಯಾವುವೂ ನಿಗದಿಯಾಗಿಲ್ಲ.\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      } else if (language === "ta-IN") {
        spoken = `வரவிருக்கும் சந்திப்புகள் எதுவும் இல்லை.\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      } else if (language === "te-IN") {
        spoken = `రాబోయే అపాయింట్‌మెంట్‌లు ఏవీ లేవు.\n\n${GREEN_BUTTON_HINT[language].appointment}`;
      }
    }
    return {
      intent: "QUERY_NEXT_APPOINTMENT",
      confidence: 0.97,
      targetRoute: "/(tabs)/appointments",
      spokenResponse: spoken,
      requiresConfirmation: false,
      isMedicalQuery: false,
      category: "appointment",
      promptGroup: "appointment",
      highlightData,
      followUps: getFollowUps("appointment", language),
    };
  }

  // 11. LOCALIZED INTENT FALLBACK (Shares Tamil/Telugu/Hindi/Kannada coverage with voice-adapter)
  const localized = resolveVoiceIntent(transcript, language);
  const localizedGroup =
    localized.intent === "NAVIGATE_MEDICINES"
      ? "medicine"
      : localized.intent === "QUERY_NEXT_APPOINTMENT"
        ? "appointment"
        : localized.intent === "NAVIGATE_RECORDS"
          ? "records"
          : localized.intent === "NAVIGATE_BOOKING"
            ? "booking"
            : "general";
  return {
    ...localized,
    category: "general",
    promptGroup: localizedGroup,
    followUps: getFollowUps(localizedGroup, language),
  };
}

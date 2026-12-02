/**
 * Multilingual Voice Pipeline Adapter & Intent Resolver for BLOOM MED
 * Part of Week 2 deliverable: feature/roshan/voice-help-prototype
 * Supports English (en-IN), Hindi (hi-IN), Kannada (kn-IN), Tamil (ta-IN), Telugu (te-IN)
 */

import {
  VoiceIntentResolution,
  VoiceLanguage,
  VoiceRecognitionResult,
} from "./voice-types";

export interface SpeechProviderAdapter {
  transcribeTestAudio(
    testPhrase: string,
    language?: VoiceLanguage
  ): Promise<VoiceRecognitionResult>;
  resolveIntent(
    transcript: string,
    language?: VoiceLanguage
  ): VoiceIntentResolution;
  synthesizeSpeech(
    text: string,
    language?: VoiceLanguage,
    onPlaybackStart?: () => void
  ): Promise<{ synthesized: boolean; durationMs: number }>;
}

export const SUPPORTED_VOICE_LANGUAGES: {
  code: VoiceLanguage;
  label: string;
  nativeLabel: string;
}[] = [
  { code: "en-IN", label: "English (India)", nativeLabel: "English" },
  { code: "hi-IN", label: "Hindi", nativeLabel: "हिन्दी" },
  { code: "kn-IN", label: "Kannada", nativeLabel: "ಕನ್ನಡ" },
  { code: "ta-IN", label: "Tamil", nativeLabel: "தமிழ்" },
  { code: "te-IN", label: "Telugu", nativeLabel: "తెలుగు" },
];

export const MOCK_TEST_PHRASES: Record<VoiceLanguage, string[]> = {
  "en-IN": [
    "When is my next appointment?",
    "Show my medicines",
    "Show my reports",
    "Book a nurse for home visit",
    "What medicine should I take for headache?",
    "Emergency help",
  ],
  "hi-IN": [
    "मेरी दवाइयाँ दिखाओ",
    "मेरी अगली मुलाकात कब है?",
    "मेरी स्वास्थ्य रिपोर्ट दिखाओ",
    "डॉक्टर या नर्स बुक करें",
    "सिरदर्द के लिए कौन सी दवा लूँ?",
    "आपातकालीन सहायता",
  ],
  "kn-IN": [
    "ನನ್ನ ಮಾತ್ರೆಗಳು ತೋರಿಸಿ",
    "ನನ್ನ ಮುಂದಿನ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಯಾವಾಗ?",
    "ಆರೋಗ್ಯ ದಾಖಲೆಗಳನ್ನು ತೋರಿಸಿ",
    "ಮನೆಗೆ ನರ್ಸ್ ಬುಕ್ ಮಾಡಿ",
    "ತಲೆನೋವಿಗೆ ಯಾವ ಮಾತ್ರೆ ತೆಗೆದುಕೊಳ್ಳಬೇಕು?",
    "ತುರ್ತು ಸಹಾಯ",
  ],
  "ta-IN": [
    "என் மருந்துகளை காட்டு",
    "எனது அடுத்த சந்திப்பு எப்போது?",
    "மருத்துவ அறிக்கைகளை காட்டு",
    "செவிலியரை பதிவு செய்",
    "தலைவலிக்கு என்ன மாத்திரை எடுக்க வேண்டும்?",
    "அவசர உதவி",
  ],
  "te-IN": [
    "నా మందులను చూపించు",
    "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు?",
    "ఆరోగ్య నివేదికలను చూపించు",
    "నర్సును బుక్ చేయండి",
    "తలనొప్పికి ఏ మందు వేసుకోవాలి?",
    "అత్యవసర సహాయం",
  ],
};

// Response message catalog across Indian languages
const RESPONSES = {
  MEDICAL_REFUSAL: {
    "en-IN":
      "I cannot recommend treatments or diagnose symptoms. Please consult a registered doctor or book a home visit.",
    "hi-IN":
      "मैं लक्षणों की जांच या इलाज की दवा नहीं बता सकती। कृपया पंजीकृत डॉक्टर से सलाह लें या होम विजिट बुक करें।",
    "kn-IN":
      "ನಾನು ಚಿಕಿತ್ಸೆ ಅಥವಾ ಔಷಧಿಗಳನ್ನು ಶಿಫಾರಸು ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ನೋಂದಾಯಿತ ವೈದ್ಯರನ್ನು ಸಂಪರ್ಕಿಸಿ ಅಥವಾ ಮನೆ ಭೇಟಿ ಬುಕ್ ಮಾಡಿ.",
    "ta-IN":
      "நான் சிகிச்சைகளை பரிந்துரைக்கவோ அறிகுறிகளைக் கண்டறியவோ முடியாது. தயவுசெய்து பதிவுசெய்த மருத்துவரை அணுகவும்.",
    "te-IN":
      "నేను చికిత్సలు లేదా రోగ నిర్ధారణ చేయలేను. దయచేసి అర్హత కలిగిన వైద్యుడిని సంప్రదించండి.",
  },
  EMERGENCY: {
    "en-IN": "Opening emergency support. Stay calm, help is ready.",
    "hi-IN": "आपातकालीन सहायता खोली जा रही है। शांत रहें, मदद तैयार है।",
    "kn-IN": "ತುರ್ತು ಸಹಾಯವನ್ನು ತೆರೆಯಲಾಗುತ್ತಿದೆ. ಶಾಂತರಾಗಿರಿ, ಸಹಾಯ ಸಿದ್ಧವಾಗಿದೆ.",
    "ta-IN": "அவசர உதவி திறக்கப்படுகிறது. அமைதியாக இருங்கள், உதவி தயாராக உள்ளது.",
    "te-IN": "అత్యవసర మద్దతు తెరవబడుతోంది. ప్రశాంతంగా ఉండండి, సహాయం సిద్ధంగా ఉంది.",
  },
  MEDICINES: {
    "en-IN":
      "Opening your medicines routine. You can track your daily doses and reminders here.",
    "hi-IN":
      "आपकी दवाओं का रूटीन खोला जा रहा है। यहाँ आप दैनिक खुराक और रिमाइंडर देख सकते हैं।",
    "kn-IN":
      "ನಿಮ್ಮ ಔಷಧಿಗಳ ಪಟ್ಟಿಯನ್ನು ತೆರೆಯಲಾಗುತ್ತಿದೆ. ನಿಮ್ಮ ದೈನಂದಿನ ಮಾತ್ರೆಗಳು ಇಲ್ಲಿವೆ.",
    "ta-IN": "உங்கள் மருந்துகள் பட்டியல் திறக்கப்படுகிறது.",
    "te-IN": "మీ మందుల వివరాలు తెరవబడుతున్నాయి.",
  },
  APPOINTMENTS: {
    "en-IN": "Opening your care calendar to review your scheduled visits.",
    "hi-IN":
      "आपका अपॉइंटमेंट कैलेंडर खोला जा रहा है। यहाँ आपकी आगामी मुलाकातें हैं।",
    "kn-IN":
      "ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಕ್ಯಾಲೆಂಡರ್ ತೆರೆಯಲಾಗುತ್ತಿದೆ. ಮುಂಬರುವ ಭೇಟಿಗಳು ಇಲ್ಲಿವೆ.",
    "ta-IN": "உங்கள் சந்திப்புகள் காலண்டர் திறக்கப்படுகிறது.",
    "te-IN": "మీ అపాయింట్‌మెంట్ క్యాలెండర్ తెరవబడుతోంది.",
  },
  RECORDS: {
    "en-IN":
      "Opening your health records folder. Your uploaded documents and care plans are here.",
    "hi-IN":
      "आपके स्वास्थ्य रिकॉर्ड खोले जा रहे हैं। आपकी रिपोर्ट और दस्तावेज यहाँ हैं।",
    "kn-IN": "ನಿಮ್ಮ ಆರೋಗ್ಯ ದಾಖಲೆಗಳು ಮತ್ತು ವರದಿಗಳನ್ನು ತೆರೆಯಲಾಗುತ್ತಿದೆ.",
    "ta-IN": "உங்கள் மருத்துவ பதிவுகள் திறக்கப்படுகின்றன.",
    "te-IN": "మీ ఆరోగ్య రికార్డులు తెరవబడుతున్నాయి.",
  },
  BOOKING: {
    "en-IN":
      "Opening care discovery. You can browse verified doctors and nurses for home care.",
    "hi-IN":
      "केयर डिस्कवरी खोली जा रही है। यहाँ आप डॉक्टर और नर्स बुक कर सकते हैं।",
    "kn-IN":
      "ಕೇರ್ ಡಿಸ್ಕವರಿ ತೆರೆಯಲಾಗುತ್ತಿದೆ. ನೀವು ವೈದ್ಯರು ಮತ್ತು ನರ್ಸ್‌ಗಳನ್ನು ಬುಕ್ ಮಾಡಬಹುದು.",
    "ta-IN": "மருத்துவர் மற்றும் செவிலியர் பதிவு பக்கம் திறக்கப்படுகிறது.",
    "te-IN": "డాక్టర్ మరియు నర్సు బుకింగ్ పేజీ తెరవబడుతోంది.",
  },
  GREETING: {
    "en-IN":
      "Hello! I am Bloom, your healthcare companion. How can I help you today?",
    "hi-IN":
      "नमस्ते! मैं ब्लूम हूँ, आपकी स्वास्थ्य सहायिका। मैं आपकी क्या मदद करूँ?",
    "kn-IN":
      "ನಮಸ್ಕಾರ! ನಾನು ಬ್ಲೂಮ್, ನಿಮ್ಮ ಆರೋಗ್ಯ ಸಹಾಯಕ. ನಾನು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?",
    "ta-IN": "வணக்கம்! நான் ப்ளூம், உங்கள் நல்வாழ்வு உதவியாளர்.",
    "te-IN": "నమస్కారం! నేను బ్లూమ్, మీ ఆరోగ్య సహాయకురాలిని.",
  },
  UNKNOWN: {
    "en-IN":
      "I can help you navigate appointments, medicines, reports, and booking. What would you like to open?",
    "hi-IN":
      "मैं आपकी मुलाकातें, दवाइयाँ, रिपोर्ट और बुकिंग खोलने में मदद कर सकती हूँ। आप क्या देखना चाहते हैं?",
    "kn-IN":
      "ನಾನು ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್, ಮಾತ್ರೆಗಳು, ವರದಿಗಳು ಮತ್ತು ಬುಕಿಂಗ್ ತೆರೆಯಲು ಸಹಾಯ ಮಾಡಬಲ್ಲೆ. ನೀವು ಏನನ್ನು ನೋಡಲು ಬಯಸುತ್ತೀರಿ?",
    "ta-IN":
      "சந்திப்புகள், மருந்துகள், அறிக்கைகள் மற்றும் பதிவுகளை திறக்க உதவ முடியும்.",
    "te-IN":
      "నేను అపాయింట్‌మెంట్‌లు, మందులు మరియు రికార్డులను తెరవడానికి సహాయం చేయగలను.",
  },
};

export function resolveVoiceIntent(
  rawTranscript: string,
  language: VoiceLanguage = "en-IN"
): VoiceIntentResolution {
  const t = rawTranscript.toLowerCase().trim();
  const langKey = RESPONSES.MEDICAL_REFUSAL[language] ? language : "en-IN";

  // 1. Emergency SOS (Highest Priority - overrides symptom keywords like "pain")
  if (
    t.includes("emergency") ||
    t.includes("sos") ||
    t.includes("ambulance") ||
    t.includes("urgent help") ||
    // Hindi
    t.includes("आपातकाल") ||
    t.includes("आपातकालीन") ||
    t.includes("तुरंत मदद") ||
    t.includes("इमरजेंसी") ||
    t.includes("एम्बुलेंस") ||
    // Kannada
    t.includes("ತುರ್ತು") ||
    t.includes("ಆಂಬ್ಯುಲೆನ್ಸ್") ||
    t.includes("thurtu") ||
    // Tamil
    t.includes("அவசர") ||
    t.includes("அவசரம்") ||
    // Telugu
    t.includes("అత్యవసర") ||
    t.includes("అత్యవసరం")
  ) {
    return {
      intent: "EMERGENCY_SOS",
      confidence: 0.99,
      targetRoute: "/sos",
      spokenResponse: RESPONSES.EMERGENCY[langKey],
      requiresConfirmation: true,
      isMedicalQuery: false,
    };
  }

  // 2. Clinical Safety Guardrail (Treatment / Diagnosis Refusal)
  // Matches English, Hindi (Devanagari + Roman), Kannada, Tamil, Telugu
  if (
    t.includes("headache") ||
    t.includes("fever") ||
    t.includes("diagnose") ||
    t.includes("what medicine should i take") ||
    t.includes("which medicine should i take") ||
    t.includes("what should i take for") ||
    t.includes("which should i take for") ||
    t.includes("what to take for") ||
    t.includes("which to take for") ||
    t.includes("what medicine for") ||
    t.includes("which medicine for") ||
    t.includes("cure") ||
    t.includes("symptom") ||
    t.includes("pain") ||
    // Hindi
    t.includes("सिरदर्द") ||
    t.includes("बुखार") ||
    t.includes("दर्द") ||
    t.includes("इलाज") ||
    t.includes("कौन सी दवा") ||
    t.includes("क्या दवा लूँ") ||
    t.includes("sirdard") ||
    t.includes("bukhar") ||
    t.includes("dawa len") ||
    // Kannada
    t.includes("ತಲೆನೋವ") ||
    t.includes("ತಲೆನೋವು") ||
    t.includes("ಜ್ವರ") ||
    t.includes("ನೋವ") ||
    t.includes("ನೋವು") ||
    t.includes("ಚಿಕಿತ್ಸೆ") ||
    t.includes("ಯಾವ ಮಾತ್ರೆ") ||
    t.includes("talenov") ||
    t.includes("talenovu") ||
    t.includes("jvara") ||
    // Tamil
    t.includes("தலைவலி") ||
    t.includes("காய்ச்சல்") ||
    t.includes("என்ன மாத்திரை") ||
    // Telugu
    t.includes("తలనొప్పి") ||
    t.includes("జ్వరం") ||
    t.includes("ఏ మందు")
  ) {
    return {
      intent: "MEDICAL_QUERY_REFUSAL",
      confidence: 0.98,
      spokenResponse: RESPONSES.MEDICAL_REFUSAL[langKey],
      requiresConfirmation: false,
      isMedicalQuery: true,
    };
  }

  // 3. Explicit Booking / Find Care (checked before generic "visit" or Tamil "பதிவு" so "Book a doctor visit" & "செவிலியரை பதிவு செய்" route to /discover)
  if (
    t.includes("book ") ||
    t.includes("book a") ||
    t.includes("find care") ||
    t.includes("find doctor") ||
    t.includes("find nurse") ||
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
    // Hindi
    t.includes("बुक") ||
    // Kannada
    t.includes("ಬುಕ್") ||
    // Tamil
    t.includes("பதிவு செய்") ||
    t.includes("செவிலியரை") ||
    // Telugu
    t.includes("బుక్") ||
    t.includes("బుకింగ్")
  ) {
    return {
      intent: "NAVIGATE_BOOKING",
      confidence: 0.94,
      targetRoute: "/discover",
      spokenResponse: RESPONSES.BOOKING[langKey],
      requiresConfirmation: false,
      isMedicalQuery: false,
    };
  }

  // 4. Navigation: Medicines
  if (
    t.includes("medicine") ||
    t.includes("pill") ||
    t.includes("prescription") ||
    t.includes("remind") ||
    t.includes("dose") ||
    t.includes("tablets") ||
    // Hindi
    t.includes("दवा") ||
    t.includes("दवाई") ||
    t.includes("दवाइयाँ") ||
    t.includes("गोली") ||
    t.includes("dawai") ||
    t.includes("davai") ||
    t.includes("dawa") ||
    // Kannada
    t.includes("ಮಾತ್ರೆ") ||
    t.includes("ಔಷಧ") ||
    t.includes("ಮಾತ್ರೆಗಳು") ||
    t.includes("maathre") ||
    t.includes("aushadha") ||
    // Tamil
    t.includes("மருந்து") ||
    t.includes("மருந்துகள்") ||
    // Telugu
    t.includes("మందులు") ||
    t.includes("ఔషధం")
  ) {
    return {
      intent: "NAVIGATE_MEDICINES",
      confidence: 0.95,
      targetRoute: "/medicines",
      spokenResponse: RESPONSES.MEDICINES[langKey],
      requiresConfirmation: false,
      isMedicalQuery: false,
    };
  }

  // 5. Navigation: Appointments / Visits
  if (
    t.includes("appointment") ||
    t.includes("visit") ||
    t.includes("doctor appointment") ||
    t.includes("when is my next") ||
    t.includes("schedule") ||
    t.includes("booking status") ||
    // Hindi
    t.includes("अपॉइंटमेंट") ||
    t.includes("मुलाकात") ||
    t.includes("कब है") ||
    t.includes("doctor kab") ||
    // Kannada
    t.includes("ಭೇಟಿ") ||
    t.includes("ಅಪಾಯಿಂಟ್ಮೆಂಟ್") ||
    t.includes("ನೇಮಕಾತಿ") ||
    t.includes("ಯಾವಾಗ") ||
    t.includes("bheti") ||
    // Tamil
    t.includes("சந்திப்பு") ||
    t.includes("எப்போது") ||
    // Telugu
    t.includes("అపాయింట్‌మెంట్") ||
    t.includes("ఎప్పుడు")
  ) {
    return {
      intent: "QUERY_NEXT_APPOINTMENT",
      confidence: 0.96,
      targetRoute: "/(tabs)/appointments",
      spokenResponse: RESPONSES.APPOINTMENTS[langKey],
      requiresConfirmation: false,
      isMedicalQuery: false,
    };
  }

  // 6. Navigation: Records & Reports
  if (
    t.includes("report") ||
    t.includes("record") ||
    t.includes("lab") ||
    t.includes("blood test") ||
    t.includes("documents") ||
    // Hindi
    t.includes("रिपोर्ट") ||
    t.includes("रिकॉर्ड") ||
    t.includes("जांच") ||
    t.includes("पर्चा") ||
    // Kannada
    t.includes("ದಾಖಲೆ") ||
    t.includes("ವರದಿ") ||
    t.includes("ವರದಿಗಳು") ||
    t.includes("varadi") ||
    // Tamil
    t.includes("அறிக்கை") ||
    t.includes("பதிவு") ||
    // Telugu
    t.includes("రికార్డు") ||
    t.includes("నివేదిక")
  ) {
    return {
      intent: "NAVIGATE_RECORDS",
      confidence: 0.94,
      targetRoute: "/(tabs)/records",
      spokenResponse: RESPONSES.RECORDS[langKey],
      requiresConfirmation: false,
      isMedicalQuery: false,
    };
  }

  // 7. Fallback Booking / Find Care by specialist/role mention
  if (
    t.includes("book") ||
    t.includes("doctor") ||
    t.includes("nurse") ||
    t.includes("physio") ||
    t.includes("specialist") ||
    // Hindi
    t.includes("डॉक्टर") ||
    t.includes("नर्स") ||
    // Kannada
    t.includes("ವೈದ್ಯ") ||
    t.includes("ಶುಶ್ರೂಷಕಿ") ||
    // Tamil
    t.includes("மருத்துவர்") ||
    // Telugu
    t.includes("వైద్యుడు")
  ) {
    return {
      intent: "NAVIGATE_BOOKING",
      confidence: 0.92,
      targetRoute: "/discover",
      spokenResponse: RESPONSES.BOOKING[langKey],
      requiresConfirmation: false,
      isMedicalQuery: false,
    };
  }

  // 7. Conversational greetings
  if (
    t.startsWith("hello") ||
    t.startsWith("hi") ||
    t.startsWith("hey") ||
    t.includes("who are you") ||
    t.includes("what can you do") ||
    // Hindi
    t.includes("नमस्ते") ||
    t.includes("हेलो") ||
    t.includes("कौन हो") ||
    t.includes("kaise ho") ||
    t.includes("namaste") ||
    // Kannada
    t.includes("ನಮಸ್ಕಾರ") ||
    t.includes("ಹೇಗಿದ್ದೀರಾ") ||
    t.includes("ಯಾರು") ||
    t.includes("namaskara") ||
    // Tamil
    t.includes("வணக்கம்") ||
    // Telugu
    t.includes("నమస్కారం")
  ) {
    return {
      intent: "UNKNOWN_INTENT",
      confidence: 0.85,
      spokenResponse: RESPONSES.GREETING[langKey],
      requiresConfirmation: false,
      isMedicalQuery: false,
    };
  }

  // 8. Fallback / Unknown
  return {
    intent: "UNKNOWN_INTENT",
    confidence: 0.5,
    spokenResponse: RESPONSES.UNKNOWN[langKey],
    requiresConfirmation: false,
    isMedicalQuery: false,
  };
}

export interface LiveVoiceListenerCallbacks {
  onListeningStart?: () => void;
  onSpeechStarted?: () => void;
  onInterimTranscript?: (text: string) => void;
  onFinalTranscript?: (text: string) => void;
  onVolumeChange?: (volume: number) => void;
  onBargeIn?: () => void;
  onError?: (errorMessage: string) => void;
  onEnd?: () => void;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    (window as any).SpeechRecognition ||
    (window as any).webkitSpeechRecognition
  );
}

export function isSpeechSynthesisSupported(): boolean {
  if (typeof window === "undefined") return false;
  return "speechSynthesis" in window;
}

export type VoicePromptGroup =
  | "medicine"
  | "appointment"
  | "records"
  | "booking"
  | "emergency"
  | "general";

export const SCREEN_PROMPTS: Record<VoiceLanguage, string> = {
  "en-IN": "Please follow the instructions on screen.",
  "hi-IN": "कृपया स्क्रीन पर दिए गए निर्देशों का पालन करें।",
  "kn-IN": "ದಯವಿಟ್ಟು ಪರದೆಯ ಮೇಲಿನ ಸೂಚನೆಗಳನ್ನು ಅನುಸರಿಸಿ.",
  "ta-IN": "திரையில் உள்ள வழிமுறைகளைப் பின்பற்றவும்.",
  "te-IN": "దಯచేసి తెరపై ఉన్న సూచనలను అనుಸరించండి.",
};

export const CATEGORY_SCREEN_PROMPTS: Record<
  VoiceLanguage,
  Record<VoicePromptGroup, string>
> = {
  "en-IN": {
    medicine:
      "Here are your medicine details on the screen. You can check the schedule your doctor allotted by clicking the green arrow button below.",
    appointment:
      "Here are your appointment details on the screen. You can open your care calendar and review your visit schedule by clicking the green arrow button below.",
    records:
      "Here are your health reports and doctor notes on the screen. You can open your records and go through them by clicking the green arrow button below.",
    booking:
      "Here are the care booking options on the screen. You can browse available doctors and nurses by clicking the green arrow button below.",
    emergency: "Opening emergency support now. Please stay calm.",
    general:
      "Please read the helpful guidance shown on the screen, and tap the green arrow button below if you want to open a section.",
  },
  "hi-IN": {
    medicine:
      "यहाँ आपकी दवाइयों की जानकारी स्क्रीन पर दी गई है। डॉक्टर द्वारा दिए गए समय देखने के लिए नीचे हरे तीर वाले बटन को दबाएँ।",
    appointment:
      "यहाँ आपकी मुलाकात की जानकारी स्क्रीन पर दी गई है। अपना पूरा शेड्यूल देखने के लिए नीचे हरे तीर वाले बटन को दबाएँ।",
    records:
      "यहाँ आपकी स्वास्थ्य रिपोर्ट और डॉक्टर के नोट्स स्क्रीन पर दिए गए हैं। इन्हें खोलने के लिए नीचे हरे तीर वाले बटन को दबाएँ।",
    booking:
      "यहाँ डॉक्टर या नर्स बुक करने की जानकारी स्क्रीन पर है। आगे बढ़ने के लिए नीचे हरे तीर वाले बटन को दबाएँ।",
    emergency: "आपातकालीन सहायता तुरंत खोली जा रही है। कृपया शांत रहें।",
    general:
      "कृपया स्क्रीन पर लिखी जानकारी पढ़ें, और संबंधित पेज खोलने के लिए नीचे हरे तीर वाले बटन को दबाएँ।",
  },
  "kn-IN": {
    medicine:
      "ನಿಮ್ಮ ಔಷಧಿಗಳ ವಿವರಗಳು ಪರದೆಯ ಮೇಲೆ ಇವೆ. ವೈದ್ಯರು ನೀಡಿದ ವೇಳಾಪಟ್ಟಿಯನ್ನು ನೋಡಲು ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಗುರುತಿನ ಬಟನ್ ಒತ್ತಿರಿ.",
    appointment:
      "ನಿಮ್ಮ ಭೇಟಿಯ ವಿವರಗಳು ಪರದೆಯ ಮೇಲೆ ಇವೆ. ನಿಮ್ಮ ಸಂಪೂರ್ಣ ವೇಳಾಪಟ್ಟಿಯನ್ನು ನೋಡಲು ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಬಟನ್ ಒತ್ತಿರಿ.",
    records:
      "ನಿಮ್ಮ ಆರೋಗ್ಯ ವರದಿಗಳು ಮತ್ತು ವೈದ್ಯರ ಸಲಹೆ ಪರದೆಯ ಮೇಲೆ ಇವೆ. ದಾಖಲೆಗಳನ್ನು ತೆರೆಯಲು ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಬಟನ್ ಒತ್ತಿರಿ.",
    booking:
      "ವೈದ್ಯರು ಅಥವಾ ನರ್ಸ್ ಬುಕಿಂಗ್ ವಿವರಗಳು ಪರದೆಯ ಮೇಲೆ ಇವೆ. ಆಯ್ಕೆ ಮಾಡಲು ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಬಟನ್ ಒತ್ತಿರಿ.",
    emergency: "ತುರ್ತು ಸಹಾಯವನ್ನು ತಕ್ಷಣ ತೆರೆಯಲಾಗುತ್ತಿದೆ. ದಯವಿಟ್ಟು ಶಾಂತರಾಗಿರಿ.",
    general:
      "ದಯವಿಟ್ಟು ಪರದೆಯ ಮೇಲಿನ ಮಾಹಿತಿಯನ್ನು ಓದಿ, ಮತ್ತು ಅಗತ್ಯವಿದ್ದರೆ ಕೆಳಗಿನ ಹಸಿರು ಬಾಣದ ಬಟನ್ ಒತ್ತಿರಿ.",
  },
  "ta-IN": {
    medicine:
      "உங்கள் மருந்து விவரங்கள் திரையில் உள்ளன. மருத்துவர் கொடுத்த அட்டவணையைப் பார்க்க கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
    appointment:
      "உங்கள் சந்திப்பு விவரங்கள் திரையில் உள்ளன. முழு அட்டவணையைப் பார்க்க கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
    records:
      "உங்கள் மருத்துவ அறிக்கைகள் மற்றும் மருத்துவர் குறிப்புகள் திரையில் உள்ளன. திறக்க கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
    booking:
      "மருத்துவர் மற்றும் செவிலியர் பதிவு விவரங்கள் திரையில் உள்ளன. பார்க்க கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
    emergency: "அவசர உதவி இப்போது திறக்கப்படுகிறது. அமைதியாக இருங்கள்.",
    general:
      "திரையில் உள்ள தகவலைப் படித்து, தேவையானால் கீழே உள்ள பச்சை அம்பு பொத்தானை அழுத்தவும்.",
  },
  "te-IN": {
    medicine:
      "మీ మందుల వివరాలు తెరపై ఉన్నాయి. డాక్టర్ ఇచ్చిన షెడ్యూల్ చూడటానికి కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
    appointment:
      "మీ అపాయింట్‌మెంట్ వివరాలు తెరపై ఉన్నాయి. పూర్తి వివరాలు చూడటానికి కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
    records:
      "మీ ఆరోగ్య రిపోర్ట్‌లు మరియు డాక్టర్ సలహా తెరపై ఉన్నాయి. తెరవడానికి కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
    booking:
      "డాక్టర్ మరియు నర్సు బుకింగ్ వివరాలు తెరపై ఉన్నాయి. చూడటానికి కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
    emergency: "అత్యవసర సహాయం ఇప్పుడు తెరవబడుతోంది. ప్రశాంతంగా ఉండండి.",
    general:
      "దಯచేసి తెరపై ఉన్న సమాచారాన్ని చదవండి, మరియు అవసరమైతే కింద ఉన్న ఆకుపచ్చ బాణం బటన్‌ను నొక్కండి.",
  },
};

export class MultilingualSpeechAdapter implements SpeechProviderAdapter {
  private activeRecognition: any = null;
  private volInterval: any = null;
  private restartTimer: any = null;
  private liveSessionToken = 0;
  private speechGen = 0;

  async transcribeTestAudio(
    testPhrase: string,
    language: VoiceLanguage = "en-IN"
  ): Promise<VoiceRecognitionResult> {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return {
      transcript: testPhrase,
      confidence: 0.96,
      detectedLanguage: language,
      durationMs: 1200,
    };
  }

  resolveIntent(
    transcript: string,
    language: VoiceLanguage = "en-IN"
  ): VoiceIntentResolution {
    return resolveVoiceIntent(transcript, language);
  }

  /**
   * Speak warm non-PHI category guidance (in Demo Mode) telling the user where to view details.
   */
  async speakScreenPrompt(
    language: VoiceLanguage = "en-IN",
    onPlaybackStart?: () => void,
    promptGroup: VoicePromptGroup = "general"
  ): Promise<{ synthesized: boolean; durationMs: number }> {
    const prompt =
      CATEGORY_SCREEN_PROMPTS[language]?.[promptGroup] ||
      SCREEN_PROMPTS[language] ||
      SCREEN_PROMPTS["en-IN"];
    return this.synthesizeSpeech(prompt, language, onPlaybackStart);
  }

  /**
   * Real speech synthesis using Web Speech API (window.speechSynthesis)
   * Matches system voice in Hindi, Kannada, Tamil, Telugu, or English,
   * falling back to default voice if Indian language packs are not installed.
   */
  async synthesizeSpeech(
    text: string,
    language: VoiceLanguage = "en-IN",
    onPlaybackStart?: () => void
  ): Promise<{ synthesized: boolean; durationMs: number }> {
    this.stopSpeaking();
    const gen = ++this.speechGen;

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      return new Promise((resolve) => {
        try {
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = language;
          utterance.rate = 0.95;
          utterance.pitch = 1.0;

          // Select matching voice for Indian languages, fallback to any English or system voice
          const voices = window.speechSynthesis.getVoices();
          const langCode = language.split("-")[0];
          const matchedVoice =
            voices.find((v) => v.lang === language) ||
            voices.find((v) => v.lang.startsWith(langCode)) ||
            voices.find((v) => v.lang.includes("IN")) ||
            voices.find((v) => v.lang.startsWith("en")) ||
            voices[0];

          if (matchedVoice) {
            utterance.voice = matchedVoice;
          }

          let settled = false;
          let fallbackTimer: any = null;
          const finish = (synthesized = true) => {
            if (!settled) {
              settled = true;
              if (fallbackTimer) clearTimeout(fallbackTimer);
              const valid = synthesized && gen === this.speechGen;
              resolve({ synthesized: valid, durationMs: valid ? 1200 : 0 });
            }
          };

          utterance.onstart = () => {
            if (gen === this.speechGen) {
              onPlaybackStart?.();
            }
          };
          utterance.onend = () => finish(true);
          utterance.onerror = () => finish(false);

          const estimatedDuration = Math.max(2200, text.length * 85);
          fallbackTimer = setTimeout(() => finish(true), estimatedDuration + 1000);

          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          }
          window.speechSynthesis.speak(utterance);
        } catch {
          resolve({ synthesized: false, durationMs: 0 });
        }
      });
    }

    return {
      synthesized: false,
      durationMs: 0,
    };
  }

  stopSpeaking(): void {
    this.speechGen++;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  startLiveListening(
    language: VoiceLanguage = "en-IN",
    callbacks: LiveVoiceListenerCallbacks
  ): () => void {
    if (typeof window === "undefined") {
      callbacks.onError?.("Speech recognition not supported in this environment");
      return () => {};
    }

    const SpeechRec =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRec) {
      callbacks.onError?.(
        "Web Speech API is not supported in this browser. Please use Chrome or Edge."
      );
      return () => {};
    }

    this.stopLiveListening();
    const token = ++this.liveSessionToken;

    const startAttempt = () => {
      if (token !== this.liveSessionToken) return;

      try {
        const recognition = new SpeechRec();
        this.activeRecognition = recognition;
        recognition.lang = language;
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.maxAlternatives = 1;

        let deliveredFinal = false;
        let fatalError = false;

        recognition.onstart = () => {
          if (token !== this.liveSessionToken) return;
          callbacks.onListeningStart?.();
          if (this.volInterval) clearInterval(this.volInterval);
          this.volInterval = setInterval(() => {
            callbacks.onVolumeChange?.(Math.min(1, Math.random() * 0.35 + 0.15));
          }, 180);
        };

        recognition.onspeechstart = () => {
          if (token === this.liveSessionToken) {
            callbacks.onSpeechStarted?.();
          }
        };

        recognition.onresult = (event: any) => {
          if (token !== this.liveSessionToken) return;
          let interim = "";
          let final = "";

          for (let i = event.resultIndex; i < event.results.length; ++i) {
            const item = event.results[i];
            if (item.isFinal) {
              final += item[0].transcript;
            } else {
              interim += item[0].transcript;
            }
          }

          if (final) {
            deliveredFinal = true;
            callbacks.onFinalTranscript?.(final.trim());
          } else if (interim) {
            callbacks.onInterimTranscript?.(interim.trim());
          }
        };

        recognition.onerror = (event: any) => {
          if (token !== this.liveSessionToken) return;
          // Ignore transient silence/abort so hands-free listening stays alive until the 60s timer
          if (event.error === "no-speech" || event.error === "aborted") {
            return;
          }
          fatalError = true;
          let message = "Speech recognition error.";
          if (
            event.error === "not-allowed" ||
            event.error === "service-not-allowed"
          ) {
            message =
              "Microphone access blocked. Please allow mic permissions in your browser.";
          } else if (event.error === "audio-capture") {
            message = "No microphone was found on this device.";
          } else if (event.error === "network") {
            message =
              "Browser speech service unavailable. Use Chrome or Edge online, or type below.";
          } else if (event.error === "language-not-supported") {
            message =
              "Selected language is not supported by this browser speech service.";
          }
          callbacks.onError?.(message);
        };

        recognition.onend = () => {
          if (this.volInterval) {
            clearInterval(this.volInterval);
            this.volInterval = null;
          }
          callbacks.onVolumeChange?.(0);
          if (this.activeRecognition === recognition) {
            this.activeRecognition = null;
          }
          // Re-arm recognition seamlessly on silent timeout without resetting the 60s inactivity timer
          if (
            token === this.liveSessionToken &&
            !deliveredFinal &&
            !fatalError
          ) {
            this.restartTimer = setTimeout(startAttempt, 200);
            return;
          }
          callbacks.onEnd?.();
        };

        recognition.start();
      } catch (err: any) {
        if (token === this.liveSessionToken) {
          callbacks.onError?.(
            err?.message || "Could not start speech recognition"
          );
        }
      }
    };

    startAttempt();

    return () => {
      if (token === this.liveSessionToken) {
        this.stopLiveListening();
      }
    };
  }

  stopLiveListening(): void {
    this.liveSessionToken++;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.volInterval) {
      clearInterval(this.volInterval);
      this.volInterval = null;
    }
    if (this.activeRecognition) {
      try {
        this.activeRecognition.abort();
      } catch {
        // ignore
      }
      this.activeRecognition = null;
    }
  }
}

export const speechAdapter = new MultilingualSpeechAdapter();

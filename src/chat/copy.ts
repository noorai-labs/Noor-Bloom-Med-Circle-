import type { VoiceLanguage } from "../voice-types";

type Screens =
  | "home"
  | "appointments"
  | "medicines"
  | "records"
  | "discover"
  | "profile"
  | "support";

export type ChatCopy = {
  history: string;
  newChat: string;
  cancel: string;
  noHistory: string;
  keptFor: (days: number) => string;
  historyFailed: string;
  checkConnection: string;
  today: string;
  yesterday: string;
  older: string;
  openNow: string;
  largeText: string;
  deleteChat: string;
  deleteAll: string;
  deleteOneBody: string;
  deleteAllBody: string;
  deleteConfirm: string;
  deleteFailed: string;
  untitled: string;
  earlier: string;
  stop: string;
  thinking: string;
  retry: string;
  stopped: string;
  failed: string;
  notAllowed: string;
  callActive: string;
  busy: string;
  offline: string;
  declined: string;
  turnOn: string;
  tooLong: string;
  emergency: string;
  call112: string;
  sos: string;
  open: Record<Screens, string>;
  offerTitle: string;
  feeUnknown: string;
  confirm: string;
  sending: string;
  requested: string;
  confirmed: string;
  expired: string;
  slotGone: string;
  needsAddress: string;
  addAddress: string;
  confirmFailed: string;
  voice: string;
  interrupted: string;
  consentTitle: string;
  consentBody: (providers: string, days: number) => string;
  agree: string;
  notNow: string;
  voiceTitle: string;
  voiceBody: (days?: number) => string;
  voiceSave: string;
  voiceSkip: string;
  voiceOn: string;
  voiceOff: string;
  change: string;
  voiceSaving: string;
  turnOff: string;
  voiceTurnedOff: string;
  voiceTurnOffFailed: string;
};

export const COPY: Record<VoiceLanguage, ChatCopy> = {
  "en-IN": {
    history: "Chat history",
    newChat: "New chat",
    cancel: "Cancel",
    noHistory: "No saved chats yet.",
    keptFor: (days) =>
      `Chats are saved for ${days} days after the last message.`,
    historyFailed: "Could not load your chats.",
    checkConnection: "Check your connection.",
    today: "Today",
    yesterday: "Yesterday",
    older: "Earlier",
    openNow: "Open now",
    largeText: "Large text",
    deleteChat: "Delete chat",
    deleteAll: "Delete all chats",
    deleteOneBody: "This chat will be deleted. This cannot be undone.",
    deleteAllBody:
      "All your Bloom AI chats in this care space will be deleted, including saved voice text. This cannot be undone.",
    deleteConfirm: "Delete",
    deleteFailed: "Could not delete. Try again.",
    untitled: "Voice chat",
    earlier: "Show earlier messages",
    thinking: "Bloom is thinking…",
    stop: "Stop reply",
    retry: "Retry",
    stopped: "Reply stopped.",
    failed: "The reply did not finish.",
    notAllowed: "This reply was stopped. Check your access to this care space.",
    callActive: "A Bloom call is using this chat. End the call, then retry.",
    busy: "Bloom is still finishing another reply.",
    offline: "Bloom AI is offline. This answer is from your phone.",
    declined: "Bloom AI is off. Answers come from your phone.",
    turnOn: "Turn on",
    tooLong: "Keep your message under 1,000 characters.",
    emergency:
      "This may be an emergency. Call 112 now, or go to the nearest hospital. If you can, stay with someone.",
    call112: "Call 112",
    sos: "Open Emergency SOS",
    open: {
      home: "Open Home",
      appointments: "Open Care Calendar",
      medicines: "Open Medicines",
      records: "Open Records",
      discover: "Open Find Care",
      profile: "Open Profile",
      support: "Open Support",
    },
    offerTitle: "Check this visit request",
    feeUnknown: "Charges confirmed by the provider",
    confirm: "Confirm request",
    sending: "Sending…",
    requested: "Request sent. Check your care calendar for its status.",
    confirmed: "Visit confirmed.",
    expired: "This offer has expired. Ask Bloom for a new time.",
    slotGone: "This time is no longer available. Ask Bloom for another.",
    needsAddress: "Add your home address first, then confirm.",
    addAddress: "Add address",
    confirmFailed: "Could not send the request. Try again.",
    voice: "From a voice call",
    interrupted: "Interrupted",
    consentTitle: "Before you chat with Bloom AI",
    consentBody: (providers, days) =>
      `Your messages, and the care details needed to answer them, are processed by ${providers}. Conversations are saved for ${days} days after the last message. You can delete them at any time. Bloom cannot give medical advice.`,
    agree: "Agree and continue",
    notNow: "Not now",
    voiceTitle: "Save conversation text?",
    voiceBody: (days) =>
      `If you save it, what you and Bloom say appears as text in your chat history, and Bloom can use recent messages in the call. ${days ? `It is kept for ${days} days after the last message, and you` : "You"} can delete it at any time. Audio is not recorded. The call works either way.`,
    voiceSave: "Save text",
    voiceSkip: "Don't save text",
    voiceOn: "Conversation text: saved",
    voiceOff: "Conversation text: not saved",
    change: "Change",
    voiceSaving: "Saving conversation text.",
    turnOff: "Turn off",
    voiceTurnedOff:
      "Text is no longer being saved for this call. Earlier text stays in your chat history until you delete it.",
    voiceTurnOffFailed:
      "Could not turn off saving. Try again, or end the call.",
  },
  "hi-IN": {
    history: "पुरानी बातचीत",
    newChat: "नई बातचीत",
    cancel: "रद्द करें",
    noHistory: "अभी कोई सहेजी हुई बातचीत नहीं है।",
    keptFor: (days) =>
      `बातचीत आखिरी संदेश के बाद ${days} दिन तक सहेजी जाती है।`,
    historyFailed: "बातचीत लोड नहीं हो सकी।",
    checkConnection: "अपना इंटरनेट देखें।",
    today: "आज",
    yesterday: "कल",
    older: "इससे पहले",
    openNow: "अभी खुली है",
    largeText: "बड़े अक्षर",
    deleteChat: "बातचीत हटाएँ",
    deleteAll: "सारी बातचीत हटाएँ",
    deleteOneBody: "यह बातचीत हट जाएगी। इसे वापस नहीं लाया जा सकता।",
    deleteAllBody:
      "इस केयर स्पेस में ब्लूम AI के साथ आपकी सारी बातचीत हट जाएगी, सहेजा हुआ वॉइस टेक्स्ट भी। इसे वापस नहीं लाया जा सकता।",
    deleteConfirm: "हटाएँ",
    deleteFailed: "हटाया नहीं जा सका। फिर कोशिश करें।",
    untitled: "वॉइस बातचीत",
    earlier: "पुराने संदेश दिखाएँ",
    thinking: "Bloom सोच रही है…",
    stop: "जवाब रोकें",
    retry: "फिर कोशिश करें",
    stopped: "जवाब रोक दिया गया।",
    failed: "जवाब पूरा नहीं हो सका।",
    notAllowed: "यह जवाब रोक दिया गया। इस केयर स्पेस की अपनी अनुमति जाँचें।",
    callActive:
      "इस बातचीत में ब्लूम कॉल चल रही है। कॉल खत्म करके फिर कोशिश करें।",
    busy: "ब्लूम अभी दूसरा जवाब पूरा कर रहा है।",
    offline: "ब्लूम AI ऑफ़लाइन है। यह जवाब आपके फ़ोन से है।",
    declined: "ब्लूम AI बंद है। जवाब आपके फ़ोन से मिल रहे हैं।",
    turnOn: "चालू करें",
    tooLong: "संदेश 1,000 अक्षरों से छोटा रखें।",
    emergency:
      "यह आपात स्थिति हो सकती है। अभी 112 पर कॉल करें या नज़दीकी अस्पताल जाएँ। हो सके तो किसी के साथ रहें।",
    call112: "112 पर कॉल करें",
    sos: "आपातकालीन SOS खोलें",
    open: {
      home: "होम खोलें",
      appointments: "केयर कैलेंडर खोलें",
      medicines: "दवाइयाँ खोलें",
      records: "रिकॉर्ड खोलें",
      discover: "डॉक्टर और नर्स खोजें",
      profile: "प्रोफ़ाइल खोलें",
      support: "सहायता खोलें",
    },
    offerTitle: "मुलाकात का यह अनुरोध जाँचें",
    feeUnknown: "शुल्क की पुष्टि डॉक्टर या नर्स करेंगे",
    confirm: "अनुरोध भेजें",
    sending: "भेजा जा रहा है…",
    requested: "अनुरोध भेज दिया गया। स्थिति केयर कैलेंडर में देखें।",
    confirmed: "मुलाकात पक्की हो गई।",
    expired: "इस प्रस्ताव का समय खत्म हो गया। ब्लूम से नया समय पूछें।",
    slotGone: "यह समय अब उपलब्ध नहीं है। ब्लूम से दूसरा समय पूछें।",
    needsAddress: "पहले अपने घर का पता जोड़ें, फिर अनुरोध भेजें।",
    addAddress: "पता जोड़ें",
    confirmFailed: "अनुरोध नहीं भेजा जा सका। फिर कोशिश करें।",
    voice: "वॉइस कॉल से",
    interrupted: "बीच में रुका",
    consentTitle: "ब्लूम AI से बात करने से पहले",
    consentBody: (providers, days) =>
      `आपके संदेश और जवाब देने के लिए ज़रूरी देखभाल की जानकारी ${providers} के ज़रिए प्रोसेस होती है। बातचीत आखिरी संदेश के बाद ${days} दिन तक सहेजी जाती है। आप इसे कभी भी हटा सकते हैं। ब्लूम डॉक्टरी सलाह नहीं दे सकता।`,
    agree: "सहमत हूँ, आगे बढ़ें",
    notNow: "अभी नहीं",
    voiceTitle: "बातचीत का टेक्स्ट सहेजें?",
    voiceBody: (days) =>
      `सहेजने पर आपकी और ब्लूम की बातें टेक्स्ट के रूप में पुरानी बातचीत में दिखेंगी, और ब्लूम कॉल में हाल के संदेशों का उपयोग कर सकेगा। ${days ? `यह आखिरी संदेश के बाद ${days} दिन तक रहता है। ` : ""}आप इसे कभी भी हटा सकते हैं। ऑडियो रिकॉर्ड नहीं होता। कॉल दोनों तरह से चलेगी।`,
    voiceSave: "टेक्स्ट सहेजें",
    voiceSkip: "टेक्स्ट न सहेजें",
    voiceOn: "बातचीत का टेक्स्ट: सहेजा जाएगा",
    voiceOff: "बातचीत का टेक्स्ट: नहीं सहेजा जाएगा",
    change: "बदलें",
    voiceSaving: "बातचीत का टेक्स्ट सहेजा जा रहा है।",
    turnOff: "बंद करें",
    voiceTurnedOff:
      "इस कॉल का टेक्स्ट अब नहीं सहेजा जा रहा। पहले का टेक्स्ट हटाने तक पुरानी बातचीत में रहेगा।",
    voiceTurnOffFailed:
      "सहेजना बंद नहीं हो सका। फिर कोशिश करें या कॉल खत्म करें।",
  },
  "te-IN": {
    history: "పాత సంభాషణలు",
    newChat: "కొత్త సంభాషణ",
    cancel: "రద్దు చేయండి",
    noHistory: "సేవ్ చేసిన సంభాషణలు ఇంకా లేవు.",
    keptFor: (days) =>
      `చివరి సందేశం తర్వాత ${days} రోజుల వరకు సంభాషణలు సేవ్ అవుతాయి.`,
    historyFailed: "సంభాషణలు లోడ్ కాలేదు.",
    checkConnection: "మీ ఇంటర్నెట్‌ను చూసుకోండి.",
    today: "ఈరోజు",
    yesterday: "నిన్న",
    older: "అంతకు ముందు",
    openNow: "ఇప్పుడు తెరిచి ఉంది",
    largeText: "పెద్ద అక్షరాలు",
    deleteChat: "సంభాషణను తొలగించండి",
    deleteAll: "అన్ని సంభాషణలను తొలగించండి",
    deleteOneBody: "ఈ సంభాషణ తొలగిపోతుంది. దీన్ని తిరిగి తీసుకురాలేరు.",
    deleteAllBody:
      "ఈ కేర్ స్పేస్‌లో బ్లూమ్ AIతో మీ సంభాషణలన్నీ, సేవ్ చేసిన వాయిస్ టెక్స్ట్‌తో సహా తొలగిపోతాయి. వాటిని తిరిగి తీసుకురాలేరు.",
    deleteConfirm: "తొలగించండి",
    deleteFailed: "తొలగించలేకపోయాం. మళ్లీ ప్రయత్నించండి.",
    untitled: "వాయిస్ సంభాషణ",
    earlier: "పాత సందేశాలు చూపించండి",
    thinking: "Bloom ఆలోచిస్తోంది…",
    stop: "సమాధానం ఆపండి",
    retry: "మళ్లీ ప్రయత్నించండి",
    stopped: "సమాధానం ఆపబడింది.",
    failed: "సమాధానం పూర్తి కాలేదు.",
    notAllowed: "ఈ సమాధానం ఆపబడింది. ఈ కేర్ స్పేస్‌కు మీ అనుమతిని చూసుకోండి.",
    callActive:
      "ఈ సంభాషణలో బ్లూమ్ కాల్ నడుస్తోంది. కాల్ ముగించి మళ్లీ ప్రయత్నించండి.",
    busy: "బ్లూమ్ ఇంకా మరో సమాధానాన్ని పూర్తి చేస్తోంది.",
    offline: "బ్లూమ్ AI ఆఫ్‌లైన్‌లో ఉంది. ఈ సమాధానం మీ ఫోన్ నుండి వచ్చింది.",
    declined: "బ్లూమ్ AI ఆఫ్‌లో ఉంది. సమాధానాలు మీ ఫోన్ నుండి వస్తాయి.",
    turnOn: "ఆన్ చేయండి",
    tooLong: "సందేశాన్ని 1,000 అక్షరాల లోపు ఉంచండి.",
    emergency:
      "ఇది అత్యవసర పరిస్థితి కావచ్చు. వెంటనే 112కు కాల్ చేయండి లేదా దగ్గరలోని ఆసుపత్రికి వెళ్లండి. వీలైతే ఎవరితోనైనా ఉండండి.",
    call112: "112కు కాల్ చేయండి",
    sos: "అత్యవసర SOS తెరవండి",
    open: {
      home: "హోమ్ తెరవండి",
      appointments: "కేర్ క్యాలెండర్ తెరవండి",
      medicines: "మందులు తెరవండి",
      records: "రికార్డులు తెరవండి",
      discover: "డాక్టర్లు, నర్సులను వెతకండి",
      profile: "ప్రొఫైల్ తెరవండి",
      support: "సహాయం తెరవండి",
    },
    offerTitle: "ఈ అపాయింట్‌మెంట్ అభ్యర్థనను చూసుకోండి",
    feeUnknown: "ఫీజును డాక్టర్ లేదా నర్సు నిర్ధారిస్తారు",
    confirm: "అభ్యర్థన పంపండి",
    sending: "పంపుతోంది…",
    requested: "అభ్యర్థన పంపబడింది. స్థితిని కేర్ క్యాలెండర్‌లో చూడండి.",
    confirmed: "అపాయింట్‌మెంట్ ఖరారైంది.",
    expired: "ఈ ఆఫర్ గడువు ముగిసింది. కొత్త సమయం కోసం బ్లూమ్‌ను అడగండి.",
    slotGone: "ఈ సమయం ఇప్పుడు అందుబాటులో లేదు. మరో సమయం అడగండి.",
    needsAddress: "ముందు మీ ఇంటి చిరునామా జోడించి, తర్వాత అభ్యర్థన పంపండి.",
    addAddress: "చిరునామా జోడించండి",
    confirmFailed: "అభ్యర్థన పంపలేకపోయాం. మళ్లీ ప్రయత్నించండి.",
    voice: "వాయిస్ కాల్ నుండి",
    interrupted: "మధ్యలో ఆగింది",
    consentTitle: "బ్లూమ్ AIతో మాట్లాడే ముందు",
    consentBody: (providers, days) =>
      `మీ సందేశాలను, సమాధానానికి అవసరమైన మీ సంరక్షణ వివరాలను ${providers} ప్రాసెస్ చేస్తాయి. చివరి సందేశం తర్వాత ${days} రోజుల వరకు సంభాషణలు సేవ్ అవుతాయి. మీరు వాటిని ఎప్పుడైనా తొలగించవచ్చు. బ్లూమ్ వైద్య సలహా ఇవ్వలేదు.`,
    agree: "అంగీకరిస్తున్నాను, కొనసాగించండి",
    notNow: "ఇప్పుడు కాదు",
    voiceTitle: "సంభాషణ టెక్స్ట్‌ను సేవ్ చేయాలా?",
    voiceBody: (days) =>
      `సేవ్ చేస్తే, మీరు మరియు బ్లూమ్ మాట్లాడినది పాత సంభాషణల్లో టెక్స్ట్‌గా కనిపిస్తుంది, కాల్‌లో బ్లూమ్ ఇటీవలి సందేశాలను ఉపయోగించగలదు. ${days ? `చివరి సందేశం తర్వాత ${days} రోజుల వరకు ఇది ఉంటుంది. ` : ""}మీరు దీన్ని ఎప్పుడైనా తొలగించవచ్చు. ఆడియో రికార్డ్ కాదు. ఏది ఎంచుకున్నా కాల్ పనిచేస్తుంది.`,
    voiceSave: "టెక్స్ట్ సేవ్ చేయండి",
    voiceSkip: "టెక్స్ట్ సేవ్ చేయవద్దు",
    voiceOn: "సంభాషణ టెక్స్ట్: సేవ్ అవుతుంది",
    voiceOff: "సంభాషణ టెక్స్ట్: సేవ్ కాదు",
    change: "మార్చండి",
    voiceSaving: "సంభాషణ టెక్స్ట్ సేవ్ అవుతోంది.",
    turnOff: "ఆపివేయండి",
    voiceTurnedOff:
      "ఈ కాల్ టెక్స్ట్ ఇక సేవ్ కాదు. ముందు సేవ్ అయినది మీరు తొలగించే వరకు పాత సంభాషణల్లో ఉంటుంది.",
    voiceTurnOffFailed:
      "సేవ్ చేయడాన్ని ఆపలేకపోయాం. మళ్లీ ప్రయత్నించండి లేదా కాల్ ముగించండి.",
  },
  "kn-IN": {
    history: "ಹಿಂದಿನ ಸಂಭಾಷಣೆಗಳು",
    newChat: "ಹೊಸ ಸಂಭಾಷಣೆ",
    cancel: "ರದ್ದುಮಾಡಿ",
    noHistory: "ಉಳಿಸಿದ ಸಂಭಾಷಣೆಗಳು ಇನ್ನೂ ಇಲ್ಲ.",
    keptFor: (days) =>
      `ಕೊನೆಯ ಸಂದೇಶದ ನಂತರ ${days} ದಿನಗಳವರೆಗೆ ಸಂಭಾಷಣೆಗಳನ್ನು ಉಳಿಸಲಾಗುತ್ತದೆ.`,
    historyFailed: "ಸಂಭಾಷಣೆಗಳನ್ನು ತೆರೆಯಲಾಗಲಿಲ್ಲ.",
    checkConnection: "ನಿಮ್ಮ ಇಂಟರ್ನೆಟ್ ಪರಿಶೀಲಿಸಿ.",
    today: "ಇಂದು",
    yesterday: "ನಿನ್ನೆ",
    older: "ಅದಕ್ಕೂ ಮೊದಲು",
    openNow: "ಈಗ ತೆರೆದಿದೆ",
    largeText: "ದೊಡ್ಡ ಅಕ್ಷರಗಳು",
    deleteChat: "ಸಂಭಾಷಣೆ ಅಳಿಸಿ",
    deleteAll: "ಎಲ್ಲಾ ಸಂಭಾಷಣೆ ಅಳಿಸಿ",
    deleteOneBody: "ಈ ಸಂಭಾಷಣೆ ಅಳಿಸಿಹೋಗುತ್ತದೆ. ಅದನ್ನು ಮರಳಿ ಪಡೆಯಲಾಗದು.",
    deleteAllBody:
      "ಈ ಕೇರ್ ಸ್ಪೇಸ್‌ನಲ್ಲಿ ಬ್ಲೂಮ್ AI ಜೊತೆಗಿನ ನಿಮ್ಮ ಎಲ್ಲಾ ಸಂಭಾಷಣೆಗಳು, ಉಳಿಸಿದ ಧ್ವನಿ ಪಠ್ಯವೂ ಸೇರಿ, ಅಳಿಸಿಹೋಗುತ್ತವೆ. ಅವನ್ನು ಮರಳಿ ಪಡೆಯಲಾಗದು.",
    deleteConfirm: "ಅಳಿಸಿ",
    deleteFailed: "ಅಳಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
    untitled: "ಧ್ವನಿ ಸಂಭಾಷಣೆ",
    earlier: "ಹಿಂದಿನ ಸಂದೇಶಗಳನ್ನು ತೋರಿಸಿ",
    thinking: "Bloom ಯೋಚಿಸುತ್ತಿದೆ…",
    stop: "ಉತ್ತರ ನಿಲ್ಲಿಸಿ",
    retry: "ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ",
    stopped: "ಉತ್ತರ ನಿಲ್ಲಿಸಲಾಗಿದೆ.",
    failed: "ಉತ್ತರ ಪೂರ್ಣಗೊಳ್ಳಲಿಲ್ಲ.",
    notAllowed:
      "ಈ ಉತ್ತರವನ್ನು ನಿಲ್ಲಿಸಲಾಗಿದೆ. ಈ ಕೇರ್ ಸ್ಪೇಸ್‌ಗೆ ನಿಮ್ಮ ಅನುಮತಿ ಪರಿಶೀಲಿಸಿ.",
    callActive:
      "ಈ ಸಂಭಾಷಣೆಯಲ್ಲಿ ಬ್ಲೂಮ್ ಕರೆ ನಡೆಯುತ್ತಿದೆ. ಕರೆ ಮುಗಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
    busy: "ಬ್ಲೂಮ್ ಇನ್ನೊಂದು ಉತ್ತರವನ್ನು ಪೂರ್ಣಗೊಳಿಸುತ್ತಿದೆ.",
    offline: "ಬ್ಲೂಮ್ AI ಆಫ್‌ಲೈನ್‌ನಲ್ಲಿದೆ. ಈ ಉತ್ತರ ನಿಮ್ಮ ಫೋನ್‌ನಿಂದ ಬಂದಿದೆ.",
    declined: "ಬ್ಲೂಮ್ AI ಆಫ್ ಆಗಿದೆ. ಉತ್ತರಗಳು ನಿಮ್ಮ ಫೋನ್‌ನಿಂದ ಬರುತ್ತವೆ.",
    turnOn: "ಆನ್ ಮಾಡಿ",
    tooLong: "ಸಂದೇಶ 1,000 ಅಕ್ಷರಗಳ ಒಳಗಿರಲಿ.",
    emergency:
      "ಇದು ತುರ್ತು ಪರಿಸ್ಥಿತಿ ಆಗಿರಬಹುದು. ಈಗಲೇ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ ಅಥವಾ ಹತ್ತಿರದ ಆಸ್ಪತ್ರೆಗೆ ಹೋಗಿ. ಸಾಧ್ಯವಾದರೆ ಯಾರಾದರೂ ಜೊತೆಗಿರಲಿ.",
    call112: "112ಕ್ಕೆ ಕರೆ ಮಾಡಿ",
    sos: "ತುರ್ತು SOS ತೆರೆಯಿರಿ",
    open: {
      home: "ಹೋಮ್ ತೆರೆಯಿರಿ",
      appointments: "ಕೇರ್ ಕ್ಯಾಲೆಂಡರ್ ತೆರೆಯಿರಿ",
      medicines: "ಔಷಧಿಗಳನ್ನು ತೆರೆಯಿರಿ",
      records: "ದಾಖಲೆಗಳನ್ನು ತೆರೆಯಿರಿ",
      discover: "ವೈದ್ಯರು, ನರ್ಸ್‌ಗಳನ್ನು ಹುಡುಕಿ",
      profile: "ಪ್ರೊಫೈಲ್ ತೆರೆಯಿರಿ",
      support: "ಸಹಾಯ ತೆರೆಯಿರಿ",
    },
    offerTitle: "ಈ ಭೇಟಿಯ ವಿನಂತಿಯನ್ನು ಪರಿಶೀಲಿಸಿ",
    feeUnknown: "ಶುಲ್ಕವನ್ನು ವೈದ್ಯರು ಅಥವಾ ನರ್ಸ್ ಖಚಿತಪಡಿಸುತ್ತಾರೆ",
    confirm: "ವಿನಂತಿ ಕಳುಹಿಸಿ",
    sending: "ಕಳುಹಿಸಲಾಗುತ್ತಿದೆ…",
    requested: "ವಿನಂತಿ ಕಳುಹಿಸಲಾಗಿದೆ. ಸ್ಥಿತಿಯನ್ನು ಕೇರ್ ಕ್ಯಾಲೆಂಡರ್‌ನಲ್ಲಿ ನೋಡಿ.",
    confirmed: "ಭೇಟಿ ಖಚಿತವಾಗಿದೆ.",
    expired: "ಈ ಅವಕಾಶದ ಅವಧಿ ಮುಗಿದಿದೆ. ಹೊಸ ಸಮಯಕ್ಕಾಗಿ ಬ್ಲೂಮ್‌ಗೆ ಕೇಳಿ.",
    slotGone: "ಈ ಸಮಯ ಈಗ ಲಭ್ಯವಿಲ್ಲ. ಬೇರೆ ಸಮಯಕ್ಕಾಗಿ ಬ್ಲೂಮ್‌ಗೆ ಕೇಳಿ.",
    needsAddress: "ಮೊದಲು ನಿಮ್ಮ ಮನೆಯ ವಿಳಾಸ ಸೇರಿಸಿ, ನಂತರ ವಿನಂತಿ ಕಳುಹಿಸಿ.",
    addAddress: "ವಿಳಾಸ ಸೇರಿಸಿ",
    confirmFailed: "ವಿನಂತಿ ಕಳುಹಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
    voice: "ಧ್ವನಿ ಕರೆಯಿಂದ",
    interrupted: "ಮಧ್ಯದಲ್ಲಿ ನಿಂತಿದೆ",
    consentTitle: "ಬ್ಲೂಮ್ AI ಜೊತೆ ಮಾತನಾಡುವ ಮೊದಲು",
    consentBody: (providers, days) =>
      `ನಿಮ್ಮ ಸಂದೇಶಗಳು ಮತ್ತು ಉತ್ತರಿಸಲು ಬೇಕಾದ ಆರೈಕೆ ವಿವರಗಳನ್ನು ${providers} ಸಂಸ್ಕರಿಸುತ್ತವೆ. ಕೊನೆಯ ಸಂದೇಶದ ನಂತರ ${days} ದಿನಗಳವರೆಗೆ ಸಂಭಾಷಣೆಗಳನ್ನು ಉಳಿಸಲಾಗುತ್ತದೆ. ನೀವು ಅವನ್ನು ಯಾವಾಗ ಬೇಕಾದರೂ ಅಳಿಸಬಹುದು. ಬ್ಲೂಮ್ ವೈದ್ಯಕೀಯ ಸಲಹೆ ನೀಡಲು ಸಾಧ್ಯವಿಲ್ಲ.`,
    agree: "ಒಪ್ಪುತ್ತೇನೆ, ಮುಂದುವರಿಸಿ",
    notNow: "ಈಗ ಬೇಡ",
    voiceTitle: "ಸಂಭಾಷಣೆಯ ಪಠ್ಯ ಉಳಿಸಬೇಕೇ?",
    voiceBody: (days) =>
      `ಉಳಿಸಿದರೆ, ನೀವು ಮತ್ತು ಬ್ಲೂಮ್ ಮಾತನಾಡಿದ್ದು ಹಿಂದಿನ ಸಂಭಾಷಣೆಗಳಲ್ಲಿ ಪಠ್ಯವಾಗಿ ಕಾಣಿಸುತ್ತದೆ ಮತ್ತು ಕರೆಯಲ್ಲಿ ಬ್ಲೂಮ್ ಇತ್ತೀಚಿನ ಸಂದೇಶಗಳನ್ನು ಬಳಸಬಹುದು. ${days ? `ಕೊನೆಯ ಸಂದೇಶದ ನಂತರ ${days} ದಿನಗಳವರೆಗೆ ಇದು ಇರುತ್ತದೆ. ` : ""}ನೀವು ಇದನ್ನು ಯಾವಾಗ ಬೇಕಾದರೂ ಅಳಿಸಬಹುದು. ಆಡಿಯೊ ರೆಕಾರ್ಡ್ ಆಗುವುದಿಲ್ಲ. ಯಾವುದನ್ನು ಆರಿಸಿದರೂ ಕರೆ ನಡೆಯುತ್ತದೆ.`,
    voiceSave: "ಪಠ್ಯ ಉಳಿಸಿ",
    voiceSkip: "ಪಠ್ಯ ಉಳಿಸಬೇಡಿ",
    voiceOn: "ಸಂಭಾಷಣೆಯ ಪಠ್ಯ: ಉಳಿಸಲಾಗುತ್ತದೆ",
    voiceOff: "ಸಂಭಾಷಣೆಯ ಪಠ್ಯ: ಉಳಿಸುವುದಿಲ್ಲ",
    change: "ಬದಲಿಸಿ",
    voiceSaving: "ಸಂಭಾಷಣೆಯ ಪಠ್ಯ ಉಳಿಸಲಾಗುತ್ತಿದೆ.",
    turnOff: "ಆಫ್ ಮಾಡಿ",
    voiceTurnedOff:
      "ಈ ಕರೆಯ ಪಠ್ಯವನ್ನು ಇನ್ನು ಉಳಿಸುವುದಿಲ್ಲ. ಈಗಾಗಲೇ ಉಳಿಸಿದ್ದು ನೀವು ಅಳಿಸುವವರೆಗೆ ಹಿಂದಿನ ಸಂಭಾಷಣೆಗಳಲ್ಲಿ ಇರುತ್ತದೆ.",
    voiceTurnOffFailed:
      "ಉಳಿಸುವುದನ್ನು ನಿಲ್ಲಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಕರೆ ಮುಗಿಸಿ.",
  },
  "ta-IN": {
    history: "முந்தைய உரையாடல்கள்",
    newChat: "புதிய உரையாடல்",
    cancel: "ரத்து செய்",
    noHistory: "சேமித்த உரையாடல்கள் இன்னும் இல்லை.",
    keptFor: (days) =>
      `கடைசி செய்திக்குப் பிறகு ${days} நாட்கள் வரை உரையாடல்கள் சேமிக்கப்படும்.`,
    historyFailed: "உரையாடல்களைத் திறக்க முடியவில்லை.",
    checkConnection: "உங்கள் இணைய இணைப்பைப் பாருங்கள்.",
    today: "இன்று",
    yesterday: "நேற்று",
    older: "அதற்கு முன்",
    openNow: "இப்போது திறந்துள்ளது",
    largeText: "பெரிய எழுத்துகள்",
    deleteChat: "உரையாடலை நீக்கு",
    deleteAll: "எல்லா உரையாடல்களையும் நீக்கு",
    deleteOneBody: "இந்த உரையாடல் நீக்கப்படும். இதை மீட்க முடியாது.",
    deleteAllBody:
      "இந்த கேர் ஸ்பேஸில் ப்ளூம் AI உடனான உங்கள் எல்லா உரையாடல்களும், சேமித்த குரல் உரையும் நீக்கப்படும். இவற்றை மீட்க முடியாது.",
    deleteConfirm: "நீக்கு",
    deleteFailed: "நீக்க முடியவில்லை. மீண்டும் முயலுங்கள்.",
    untitled: "குரல் உரையாடல்",
    earlier: "முந்தைய செய்திகளைக் காட்டு",
    thinking: "Bloom யோசிக்கிறது…",
    stop: "பதிலை நிறுத்து",
    retry: "மீண்டும் முயலுங்கள்",
    stopped: "பதில் நிறுத்தப்பட்டது.",
    failed: "பதில் முழுமையாக வரவில்லை.",
    notAllowed:
      "இந்தப் பதில் நிறுத்தப்பட்டது. இந்த கேர் ஸ்பேஸுக்கான உங்கள் அனுமதியைப் பாருங்கள்.",
    callActive:
      "இந்த உரையாடலில் ப்ளூம் அழைப்பு நடக்கிறது. அழைப்பை முடித்துவிட்டு மீண்டும் முயலுங்கள்.",
    busy: "ப்ளூம் இன்னொரு பதிலை முடித்துக்கொண்டிருக்கிறது.",
    offline:
      "ப்ளூம் AI ஆஃப்லைனில் உள்ளது. இந்தப் பதில் உங்கள் போனிலிருந்து வந்தது.",
    declined:
      "ப்ளூம் AI அணைக்கப்பட்டுள்ளது. பதில்கள் உங்கள் போனிலிருந்து வருகின்றன.",
    turnOn: "இயக்கு",
    tooLong: "செய்தியை 1,000 எழுத்துகளுக்குள் வைத்திருங்கள்.",
    emergency:
      "இது அவசரநிலையாக இருக்கலாம். உடனே 112-ஐ அழையுங்கள் அல்லது அருகிலுள்ள மருத்துவமனைக்குச் செல்லுங்கள். முடிந்தால் யாராவது உடன் இருக்கட்டும்.",
    call112: "112-ஐ அழை",
    sos: "அவசர SOS திற",
    open: {
      home: "முகப்பைத் திற",
      appointments: "கேர் காலண்டரைத் திற",
      medicines: "மருந்துகளைத் திற",
      records: "பதிவுகளைத் திற",
      discover: "மருத்துவர், செவிலியரைத் தேடு",
      profile: "சுயவிவரத்தைத் திற",
      support: "உதவியைத் திற",
    },
    offerTitle: "இந்த சந்திப்புக் கோரிக்கையைச் சரிபாருங்கள்",
    feeUnknown: "கட்டணத்தை மருத்துவர் அல்லது செவிலியர் உறுதி செய்வார்",
    confirm: "கோரிக்கையை அனுப்பு",
    sending: "அனுப்பப்படுகிறது…",
    requested:
      "கோரிக்கை அனுப்பப்பட்டது. அதன் நிலையை கேர் காலண்டரில் பாருங்கள்.",
    confirmed: "சந்திப்பு உறுதியானது.",
    expired: "இதற்கான நேரம் முடிந்துவிட்டது. ப்ளூமிடம் புதிய நேரம் கேளுங்கள்.",
    slotGone: "இந்த நேரம் இப்போது கிடைக்கவில்லை. வேறு நேரம் கேளுங்கள்.",
    needsAddress:
      "முதலில் உங்கள் வீட்டு முகவரியைச் சேர்த்து, பிறகு கோரிக்கையை அனுப்புங்கள்.",
    addAddress: "முகவரியைச் சேர்",
    confirmFailed: "கோரிக்கையை அனுப்ப முடியவில்லை. மீண்டும் முயலுங்கள்.",
    voice: "குரல் அழைப்பிலிருந்து",
    interrupted: "இடையில் நின்றது",
    consentTitle: "ப்ளூம் AI உடன் பேசும் முன்",
    consentBody: (providers, days) =>
      `உங்கள் செய்திகளையும், பதிலளிக்கத் தேவையான பராமரிப்பு விவரங்களையும் ${providers} செயலாக்குகின்றன. கடைசி செய்திக்குப் பிறகு ${days} நாட்கள் வரை உரையாடல்கள் சேமிக்கப்படும். அவற்றை எப்போது வேண்டுமானாலும் நீக்கலாம். ப்ளூம் மருத்துவ ஆலோசனை வழங்க முடியாது.`,
    agree: "ஒப்புக்கொள்கிறேன், தொடரவும்",
    notNow: "இப்போது வேண்டாம்",
    voiceTitle: "உரையாடலின் உரையைச் சேமிக்கவா?",
    voiceBody: (days) =>
      `சேமித்தால், நீங்களும் ப்ளூமும் பேசியது முந்தைய உரையாடல்களில் உரையாகத் தெரியும், அழைப்பில் சமீபத்திய செய்திகளை ப்ளூம் பயன்படுத்தலாம். ${days ? `கடைசி செய்திக்குப் பிறகு ${days} நாட்கள் வரை இது இருக்கும். ` : ""}இதை எப்போது வேண்டுமானாலும் நீக்கலாம். ஆடியோ பதிவு செய்யப்படாது. எதைத் தேர்ந்தெடுத்தாலும் அழைப்பு இயங்கும்.`,
    voiceSave: "உரையைச் சேமி",
    voiceSkip: "உரையைச் சேமிக்க வேண்டாம்",
    voiceOn: "உரையாடலின் உரை: சேமிக்கப்படும்",
    voiceOff: "உரையாடலின் உரை: சேமிக்கப்படாது",
    change: "மாற்று",
    voiceSaving: "உரையாடலின் உரை சேமிக்கப்படுகிறது.",
    turnOff: "நிறுத்து",
    voiceTurnedOff:
      "இந்த அழைப்பின் உரை இனி சேமிக்கப்படாது. முன்பு சேமித்தது நீங்கள் நீக்கும் வரை முந்தைய உரையாடல்களில் இருக்கும்.",
    voiceTurnOffFailed:
      "சேமிப்பதை நிறுத்த முடியவில்லை. மீண்டும் முயலுங்கள் அல்லது அழைப்பை முடியுங்கள்.",
  },
};

export function normalizeVoiceLanguage(raw?: string): VoiceLanguage {
  if (!raw) return "en-IN";
  if (Object.prototype.hasOwnProperty.call(COPY, raw)) {
    return raw as VoiceLanguage;
  }
  const lower = raw.toLowerCase();
  if (lower.includes("hindi") || lower.includes("हिन्दी")) return "hi-IN";
  if (lower.includes("kannada") || lower.includes("ಕನ್ನಡ")) return "kn-IN";
  if (lower.includes("tamil") || lower.includes("தமிழ்")) return "ta-IN";
  if (lower.includes("telugu") || lower.includes("తెలుగు")) return "te-IN";
  return "en-IN";
}

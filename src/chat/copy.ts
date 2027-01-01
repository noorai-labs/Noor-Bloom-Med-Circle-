import type { DictationProblem } from "../dictation/dictation";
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
  language: string;
  interrupted: string;
  consentTitle: string;
  consentBody: (providers: string, days: number) => string;
  agree: string;
  notNow: string;
  voiceSaving: string;
  turnOff: string;
  voiceTurnedOff: string;
  voiceTurnOffFailed: string;
  moreOptions: string;
  voiceOption: string;
  defaultVoice: string;
  female: string;
  male: string;
  voiceLocked: string;
  voiceUnavailable: string;
  chooseVoice: string;
  useVoice: string;
  hearVoice: string;
  stopVoice: string;
  previousVoice: string;
  nextVoice: string;
  dictate: string;
  stopDictation: string;
  discardDictation: string;
  talkToBloom: string;
  dictationLanguage: string;
  dictationPhase: Record<
    "starting" | "listening" | "finishing" | "ready",
    string
  >;
  dictationDownloading: (done: number, total: number) => string;
  dictationProblem: Record<DictationProblem, string>;
};

export const COPY: Record<VoiceLanguage, ChatCopy> = {
  "en-IN": {
    history: "Chat history",
    moreOptions: "More options",
    voiceOption: "Voice",
    defaultVoice: "Default voice",
    female: "Female",
    male: "Male",
    voiceLocked: "You can change the voice after the call ends.",
    voiceUnavailable: "Voice choices are not available right now.",
    chooseVoice: "Choose a voice",
    useVoice: "Use this voice",
    hearVoice: "Hear this voice",
    stopVoice: "Stop",
    previousVoice: "Previous voice",
    nextVoice: "Next voice",
    dictate: "Dictate a message",
    stopDictation: "Stop dictation",
    discardDictation: "Discard dictation",
    talkToBloom: "Talk to Bloom, voice call",
    dictationLanguage: "Dictation language",
    dictationPhase: {
      starting: "Getting ready…",
      listening: "Listening",
      finishing: "Finishing…",
      ready: "Ready. Tap the mic and speak.",
    },
    dictationDownloading: (done, total) =>
      `Downloading: ${done} of ${total} MB`,
    dictationProblem: {
      network: "Could not download. Check your internet and try again.",
      storage:
        "Not enough storage on this device. Free some space and try again.",
      mic: "The microphone is blocked or in use. Allow it in your device settings and try again.",
      device:
        "Dictation is not available on this device. Please type your message.",
      failed: "Dictation did not work. Please try again.",
    },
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
    busy:
      "Bloom can't answer yet. Wait a minute, then tap Retry. In an emergency, call 112.",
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
    language: "Language",
    interrupted: "Interrupted",
    consentTitle: "Before you chat with Bloom AI",
    consentBody: (providers, days) =>
      `Your messages, and the care details needed to answer them, are processed by ${providers}. Conversations are saved for ${days} days after the last message. You can delete them at any time. Bloom cannot give medical advice.`,
    agree: "Agree and continue",
    notNow: "Not now",
    voiceSaving: "Saving conversation text.",
    turnOff: "Turn off",
    voiceTurnedOff:
      "Text is no longer being saved for this call. Earlier text stays in your chat history until you delete it.",
    voiceTurnOffFailed:
      "Could not turn off saving. Try again, or end the call.",
  },
  "hi-IN": {
    history: "पुरानी बातचीत",
    moreOptions: "और विकल्प",
    voiceOption: "आवाज़",
    defaultVoice: "डिफ़ॉल्ट आवाज़",
    female: "महिला",
    male: "पुरुष",
    voiceLocked: "कॉल खत्म होने के बाद आप आवाज़ बदल सकते हैं।",
    voiceUnavailable: "आवाज़ के विकल्प अभी उपलब्ध नहीं हैं।",
    chooseVoice: "आवाज़ चुनें",
    useVoice: "यह आवाज़ इस्तेमाल करें",
    hearVoice: "यह आवाज़ सुनें",
    stopVoice: "रोकें",
    previousVoice: "पिछली आवाज़",
    nextVoice: "अगली आवाज़",
    dictate: "बोलकर संदेश लिखें",
    stopDictation: "बोलकर लिखना रोकें",
    discardDictation: "बोला हुआ हटाएँ",
    talkToBloom: "ब्लूम से बात करें, वॉइस कॉल",
    dictationLanguage: "बोलने की भाषा",
    dictationPhase: {
      starting: "तैयार हो रहा है…",
      listening: "सुन रहा है",
      finishing: "पूरा हो रहा है…",
      ready: "तैयार है। माइक दबाकर बोलें।",
    },
    dictationDownloading: (done, total) =>
      `डाउनलोड हो रहा है: ${total} में से ${done} MB`,
    dictationProblem: {
      network: "डाउनलोड नहीं हो सका। इंटरनेट देखें और फिर कोशिश करें।",
      storage: "डिवाइस में जगह कम है। कुछ जगह खाली करें और फिर कोशिश करें।",
      mic: "माइक बंद है या इस्तेमाल में है। डिवाइस की सेटिंग में अनुमति दें और फिर कोशिश करें।",
      device: "इस डिवाइस पर बोलकर लिखना उपलब्ध नहीं है। कृपया टाइप करें।",
      failed: "बोलकर लिखना नहीं हो सका। कृपया फिर कोशिश करें।",
    },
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
    busy:
      "ब्लूम अभी जवाब नहीं दे सकता। एक मिनट रुककर फिर कोशिश करें। आपातकाल में 112 पर कॉल करें।",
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
    language: "भाषा",
    interrupted: "बीच में रुका",
    consentTitle: "ब्लूम AI से बात करने से पहले",
    consentBody: (providers, days) =>
      `आपके संदेश और जवाब देने के लिए ज़रूरी देखभाल की जानकारी ${providers} के ज़रिए प्रोसेस होती है। बातचीत आखिरी संदेश के बाद ${days} दिन तक सहेजी जाती है। आप इसे कभी भी हटा सकते हैं। ब्लूम डॉक्टरी सलाह नहीं दे सकता।`,
    agree: "सहमत हूँ, आगे बढ़ें",
    notNow: "अभी नहीं",
    voiceSaving: "बातचीत का टेक्स्ट सहेजा जा रहा है।",
    turnOff: "बंद करें",
    voiceTurnedOff:
      "इस कॉल का टेक्स्ट अब नहीं सहेजा जा रहा। पहले का टेक्स्ट हटाने तक पुरानी बातचीत में रहेगा।",
    voiceTurnOffFailed:
      "सहेजना बंद नहीं हो सका। फिर कोशिश करें या कॉल खत्म करें।",
  },
  "te-IN": {
    history: "పాత సంభాషణలు",
    moreOptions: "మరిన్ని ఎంపికలు",
    voiceOption: "స్వరం",
    defaultVoice: "డిఫాల్ట్ స్వరం",
    female: "స్త్రీ",
    male: "పురుషుడు",
    voiceLocked: "కాల్ ముగిసిన తర్వాత స్వరాన్ని మార్చవచ్చు.",
    voiceUnavailable: "స్వర ఎంపికలు ప్రస్తుతం అందుబాటులో లేవు.",
    chooseVoice: "స్వరాన్ని ఎంచుకోండి",
    useVoice: "ఈ స్వరాన్ని ఉపయోగించండి",
    hearVoice: "ఈ స్వరాన్ని వినండి",
    stopVoice: "ఆపండి",
    previousVoice: "మునుపటి స్వరం",
    nextVoice: "తదుపరి స్వరం",
    dictate: "మాట్లాడి సందేశం రాయండి",
    stopDictation: "మాట్లాడి రాయడం ఆపండి",
    discardDictation: "మాట్లాడినది తీసివేయండి",
    talkToBloom: "బ్లూమ్‌తో మాట్లాడండి, వాయిస్ కాల్",
    dictationLanguage: "మాట్లాడే భాష",
    dictationPhase: {
      starting: "సిద్ధమవుతోంది…",
      listening: "వింటోంది",
      finishing: "పూర్తవుతోంది…",
      ready: "సిద్ధంగా ఉంది. మైక్ నొక్కి మాట్లాడండి.",
    },
    dictationDownloading: (done, total) =>
      `డౌన్‌లోడ్ అవుతోంది: ${total}లో ${done} MB`,
    dictationProblem: {
      network: "డౌన్‌లోడ్ కాలేదు. ఇంటర్నెట్ చూసి మళ్లీ ప్రయత్నించండి.",
      storage:
        "పరికరంలో స్థలం సరిపోదు. కొంత స్థలం ఖాళీ చేసి మళ్లీ ప్రయత్నించండి.",
      mic: "మైక్ ఆపివేయబడింది లేదా వాడుకలో ఉంది. పరికరం సెట్టింగ్‌లలో అనుమతించి మళ్లీ ప్రయత్నించండి.",
      device: "ఈ పరికరంలో మాట్లాడి రాయడం అందుబాటులో లేదు. దయచేసి టైప్ చేయండి.",
      failed: "మాట్లాడి రాయడం పని చేయలేదు. దయచేసి మళ్లీ ప్రయత్నించండి.",
    },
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
    busy:
      "బ్లూమ్ ఇప్పుడు సమాధానం ఇవ్వలేకపోతోంది. ఒక నిమిషం ఆగి మళ్లీ ప్రయత్నించండి. అత్యవసరమైతే 112కి కాల్ చేయండి.",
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
    language: "భాష",
    interrupted: "మధ్యలో ఆగింది",
    consentTitle: "బ్లూమ్ AIతో మాట్లాడే ముందు",
    consentBody: (providers, days) =>
      `మీ సందేశాలను, సమాధానానికి అవసరమైన మీ సంరక్షణ వివరాలను ${providers} ప్రాసెస్ చేస్తాయి. చివరి సందేశం తర్వాత ${days} రోజుల వరకు సంభాషణలు సేవ్ అవుతాయి. మీరు వాటిని ఎప్పుడైనా తొలగించవచ్చు. బ్లూమ్ వైద్య సలహా ఇవ్వలేదు.`,
    agree: "అంగీకరిస్తున్నాను, కొనసాగించండి",
    notNow: "ఇప్పుడు కాదు",
    voiceSaving: "సంభాషణ టెక్స్ట్ సేవ్ అవుతోంది.",
    turnOff: "ఆపివేయండి",
    voiceTurnedOff:
      "ఈ కాల్ టెక్స్ట్ ఇక సేవ్ కాదు. ముందు సేవ్ అయినది మీరు తొలగించే వరకు పాత సంభాషణల్లో ఉంటుంది.",
    voiceTurnOffFailed:
      "సేవ్ చేయడాన్ని ఆపలేకపోయాం. మళ్లీ ప్రయత్నించండి లేదా కాల్ ముగించండి.",
  },
  "kn-IN": {
    history: "ಹಿಂದಿನ ಸಂಭಾಷಣೆಗಳು",
    moreOptions: "ಇನ್ನಷ್ಟು ಆಯ್ಕೆಗಳು",
    voiceOption: "ಧ್ವನಿ",
    defaultVoice: "ಡೀಫಾಲ್ಟ್ ಧ್ವನಿ",
    female: "ಮಹಿಳೆ",
    male: "ಪುರುಷ",
    voiceLocked: "ಕರೆ ಮುಗಿದ ನಂತರ ಧ್ವನಿಯನ್ನು ಬದಲಾಯಿಸಬಹುದು.",
    voiceUnavailable: "ಧ್ವನಿ ಆಯ್ಕೆಗಳು ಈಗ ಲಭ್ಯವಿಲ್ಲ.",
    chooseVoice: "ಧ್ವನಿಯನ್ನು ಆಯ್ಕೆಮಾಡಿ",
    useVoice: "ಈ ಧ್ವನಿಯನ್ನು ಬಳಸಿ",
    hearVoice: "ಈ ಧ್ವನಿಯನ್ನು ಕೇಳಿ",
    stopVoice: "ನಿಲ್ಲಿಸಿ",
    previousVoice: "ಹಿಂದಿನ ಧ್ವನಿ",
    nextVoice: "ಮುಂದಿನ ಧ್ವನಿ",
    dictate: "ಮಾತನಾಡಿ ಸಂದೇಶ ಬರೆಯಿರಿ",
    stopDictation: "ಮಾತನಾಡಿ ಬರೆಯುವುದನ್ನು ನಿಲ್ಲಿಸಿ",
    discardDictation: "ಮಾತನಾಡಿದ್ದನ್ನು ತೆಗೆದುಹಾಕಿ",
    talkToBloom: "ಬ್ಲೂಮ್ ಜೊತೆ ಮಾತನಾಡಿ, ಧ್ವನಿ ಕರೆ",
    dictationLanguage: "ಮಾತನಾಡುವ ಭಾಷೆ",
    dictationPhase: {
      starting: "ಸಿದ್ಧವಾಗುತ್ತಿದೆ…",
      listening: "ಕೇಳುತ್ತಿದೆ",
      finishing: "ಮುಗಿಯುತ್ತಿದೆ…",
      ready: "ಸಿದ್ಧವಾಗಿದೆ. ಮೈಕ್ ಒತ್ತಿ ಮಾತನಾಡಿ.",
    },
    dictationDownloading: (done, total) =>
      `ಡೌನ್‌ಲೋಡ್ ಆಗುತ್ತಿದೆ: ${total} ರಲ್ಲಿ ${done} MB`,
    dictationProblem: {
      network: "ಡೌನ್‌ಲೋಡ್ ಆಗಲಿಲ್ಲ. ಇಂಟರ್ನೆಟ್ ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
      storage:
        "ಸಾಧನದಲ್ಲಿ ಸಾಕಷ್ಟು ಜಾಗವಿಲ್ಲ. ಸ್ವಲ್ಪ ಜಾಗ ಖಾಲಿ ಮಾಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
      mic: "ಮೈಕ್ ನಿರ್ಬಂಧಿಸಲಾಗಿದೆ ಅಥವಾ ಬಳಕೆಯಲ್ಲಿದೆ. ಸಾಧನದ ಸೆಟ್ಟಿಂಗ್‌ಗಳಲ್ಲಿ ಅನುಮತಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
      device: "ಈ ಸಾಧನದಲ್ಲಿ ಮಾತನಾಡಿ ಬರೆಯುವುದು ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಟೈಪ್ ಮಾಡಿ.",
      failed: "ಮಾತನಾಡಿ ಬರೆಯುವುದು ಕೆಲಸ ಮಾಡಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
    },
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
    busy:
      "ಬ್ಲೂಮ್‌ಗೆ ಈಗ ಉತ್ತರಿಸಲು ಸಾಧ್ಯವಾಗುತ್ತಿಲ್ಲ. ಒಂದು ನಿಮಿಷ ಕಾದು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ. ತುರ್ತು ಇದ್ದರೆ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ.",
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
    language: "ಭಾಷೆ",
    interrupted: "ಮಧ್ಯದಲ್ಲಿ ನಿಂತಿದೆ",
    consentTitle: "ಬ್ಲೂಮ್ AI ಜೊತೆ ಮಾತನಾಡುವ ಮೊದಲು",
    consentBody: (providers, days) =>
      `ನಿಮ್ಮ ಸಂದೇಶಗಳು ಮತ್ತು ಉತ್ತರಿಸಲು ಬೇಕಾದ ಆರೈಕೆ ವಿವರಗಳನ್ನು ${providers} ಸಂಸ್ಕರಿಸುತ್ತವೆ. ಕೊನೆಯ ಸಂದೇಶದ ನಂತರ ${days} ದಿನಗಳವರೆಗೆ ಸಂಭಾಷಣೆಗಳನ್ನು ಉಳಿಸಲಾಗುತ್ತದೆ. ನೀವು ಅವನ್ನು ಯಾವಾಗ ಬೇಕಾದರೂ ಅಳಿಸಬಹುದು. ಬ್ಲೂಮ್ ವೈದ್ಯಕೀಯ ಸಲಹೆ ನೀಡಲು ಸಾಧ್ಯವಿಲ್ಲ.`,
    agree: "ಒಪ್ಪುತ್ತೇನೆ, ಮುಂದುವರಿಸಿ",
    notNow: "ಈಗ ಬೇಡ",
    voiceSaving: "ಸಂಭಾಷಣೆಯ ಪಠ್ಯ ಉಳಿಸಲಾಗುತ್ತಿದೆ.",
    turnOff: "ಆಫ್ ಮಾಡಿ",
    voiceTurnedOff:
      "ಈ ಕರೆಯ ಪಠ್ಯವನ್ನು ಇನ್ನು ಉಳಿಸುವುದಿಲ್ಲ. ಈಗಾಗಲೇ ಉಳಿಸಿದ್ದು ನೀವು ಅಳಿಸುವವರೆಗೆ ಹಿಂದಿನ ಸಂಭಾಷಣೆಗಳಲ್ಲಿ ಇರುತ್ತದೆ.",
    voiceTurnOffFailed:
      "ಉಳಿಸುವುದನ್ನು ನಿಲ್ಲಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಕರೆ ಮುಗಿಸಿ.",
  },
  "ta-IN": {
    history: "முந்தைய உரையாடல்கள்",
    moreOptions: "மேலும் விருப்பங்கள்",
    voiceOption: "குரல்",
    defaultVoice: "இயல்பான குரல்",
    female: "பெண்",
    male: "ஆண்",
    voiceLocked: "அழைப்பு முடிந்த பிறகு குரலை மாற்றலாம்.",
    voiceUnavailable: "குரல் விருப்பங்கள் இப்போது கிடைக்கவில்லை.",
    chooseVoice: "குரலைத் தேர்ந்தெடுங்கள்",
    useVoice: "இந்தக் குரலைப் பயன்படுத்துங்கள்",
    hearVoice: "இந்தக் குரலைக் கேளுங்கள்",
    stopVoice: "நிறுத்துங்கள்",
    previousVoice: "முந்தைய குரல்",
    nextVoice: "அடுத்த குரல்",
    dictate: "பேசி செய்தி எழுதுங்கள்",
    stopDictation: "பேசி எழுதுவதை நிறுத்துங்கள்",
    discardDictation: "பேசியதை நீக்குங்கள்",
    talkToBloom: "ப்ளூமுடன் பேசுங்கள், குரல் அழைப்பு",
    dictationLanguage: "பேசும் மொழி",
    dictationPhase: {
      starting: "தயாராகிறது…",
      listening: "கேட்கிறது",
      finishing: "முடிகிறது…",
      ready: "தயார். மைக்கைத் தட்டிப் பேசுங்கள்.",
    },
    dictationDownloading: (done, total) =>
      `பதிவிறக்கப்படுகிறது: ${total} இல் ${done} MB`,
    dictationProblem: {
      network:
        "பதிவிறக்க முடியவில்லை. இணையத்தைச் சரிபார்த்து மீண்டும் முயலுங்கள்.",
      storage:
        "சாதனத்தில் போதிய இடம் இல்லை. சிறிது இடத்தைக் காலி செய்து மீண்டும் முயலுங்கள்.",
      mic: "மைக் தடுக்கப்பட்டுள்ளது அல்லது பயன்பாட்டில் உள்ளது. சாதன அமைப்புகளில் அனுமதித்து மீண்டும் முயலுங்கள்.",
      device:
        "இந்தச் சாதனத்தில் பேசி எழுதும் வசதி இல்லை. தயவுசெய்து தட்டச்சு செய்யவும்.",
      failed: "பேசி எழுதுவது செயல்படவில்லை. மீண்டும் முயலுங்கள்.",
    },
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
    busy:
      "ப்ளூமால் இப்போது பதிலளிக்க முடியவில்லை. ஒரு நிமிடம் காத்திருந்து மீண்டும் முயலுங்கள். அவசரம் என்றால் 112-க்கு அழைக்கவும்.",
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
    language: "மொழி",
    interrupted: "இடையில் நின்றது",
    consentTitle: "ப்ளூம் AI உடன் பேசும் முன்",
    consentBody: (providers, days) =>
      `உங்கள் செய்திகளையும், பதிலளிக்கத் தேவையான பராமரிப்பு விவரங்களையும் ${providers} செயலாக்குகின்றன. கடைசி செய்திக்குப் பிறகு ${days} நாட்கள் வரை உரையாடல்கள் சேமிக்கப்படும். அவற்றை எப்போது வேண்டுமானாலும் நீக்கலாம். ப்ளூம் மருத்துவ ஆலோசனை வழங்க முடியாது.`,
    agree: "ஒப்புக்கொள்கிறேன், தொடரவும்",
    notNow: "இப்போது வேண்டாம்",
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

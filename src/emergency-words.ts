// The phone's copy of the server's emergency words, for when it answers alone.
// Keep in step with chat/worker/internal/safety/input.go and dictated.go; scripts/voice-test.cjs compares them.

/** Spellings to replace, as from, to, from, to. The same order as Fold in voice/worker/internal/safety/input.go. */
export const foldPairs = [
  "\u200b", "", "\u200c", "", "\u200d", "", "\ufeff", "", "\u00a0", " ", "\u202f", " ", "’", "'", "‘", "'",
  "\u093c", "", "\u0958", "\u0915", "\u0959", "\u0916", "\u095a", "\u0917", "\u095b", "\u091c", "\u095c", "\u0921", "\u095d", "\u0922", "\u095e", "\u092b",
  "\u0901", "\u0902",
  "\u0c46\u0c56", "\u0c48", "\u0cbf\u0cd5", "\u0cc0", "\u0cc6\u0cc2\u0cd5", "\u0ccb", "\u0cc6\u0cc2", "\u0cca", "\u0cc6\u0cd5", "\u0cc7", "\u0cc6\u0cd6", "\u0cc8", "\u0cca\u0cd5", "\u0ccb",
  "\u0bc6\u0bbe", "\u0bca", "\u0bc7\u0bbe", "\u0bcb", "\u0bc6\u0bd7", "\u0bcc",
];
/** More spellings, for the languages that are only dictated. */
export const dictatedFoldPairs = [
  // Urdu: Arabic keyboard letters and vowel marks.
  "\u0627\u0653", "\u0622", "\u06cc\u0654", "\u0626", "\u064a\u0654", "\u0626", "\u0648\u0654", "\u0624",
  "\u064a", "\u06cc", "\u0649", "\u06cc", "\u0643", "\u06a9", "\u0647", "\u06c1",
  "\u064b", "", "\u064c", "", "\u064d", "", "\u064e", "", "\u064f", "", "\u0650", "", "\u0651", "", "\u0652", "",
  // Marathi
  "\u0972", "\u0905\u0945",
  // Bengali and Assamese
  "\u09bc", "", "\u09dc", "\u09a1", "\u09dd", "\u09a2", "\u09df", "\u09af", "\u0981", "", "\u09c7\u09be", "\u09cb", "\u09c7\u09d7", "\u09cc",
  // Punjabi
  "\u0a3c", "", "\u0a33", "\u0a32", "\u0a36", "\u0a38", "\u0a59", "\u0a16", "\u0a5a", "\u0a17", "\u0a5b", "\u0a1c", "\u0a5e", "\u0a2b", "\u0a70", "\u0a02", "\u0a71", "",
  // Gujarati
  "\u0abc", "",
  // Odia
  "\u0b3c", "", "\u0b5c", "\u0b21", "\u0b5d", "\u0b22", "\u0b35", "\u0b71", "\u0b47\u0b3e", "\u0b4b", "\u0b47\u0b56", "\u0b48", "\u0b47\u0b57", "\u0b4c",
  // Malayalam
  "\u0d46\u0d3e", "\u0d4a", "\u0d47\u0d3e", "\u0d4b", "\u0d46\u0d57", "\u0d57", "\u0d4c", "\u0d57",
  "\u0d7a", "\u0d23\u0d4d", "\u0d7b", "\u0d28\u0d4d", "\u0d7c", "\u0d30\u0d4d", "\u0d7d", "\u0d32\u0d4d", "\u0d7e", "\u0d33\u0d4d",
];
export const emergencyWords = [
  String.raw`\b(emergency|ambulance|heart attack|chest (pains?|hurts?|is hurting|tightness)|pain in (my|his|her|the|their) chest|(can'?t|cannot|can not|not able to|unable to|not|hardly|barely) (breathe|breathing)|(difficulty|trouble|problem) (in )?breathing|short(ness)? of breath|unconscious|unresponsive|collapsed|fainted|seizures?|having fits|stroke|choking|bleeding (a lot|heavily|badly|non ?stop)|(heavy|severe) bleeding|suicid(e|al)|kill (myself|himself|herself)|end my life|want to die|hurt myself|overdosed?|poison(ed|ing)?|snake ?bite)\b`,
  String.raw`\b(saa?ns nahin?|saa?ns lene me|behosh|seene? me(in)? dard|chh?aati me(in)? dard|dil ka daura|khudkushi)\b`,
  String.raw`आपातकाल|इमरजेंसी|एम्बुलेंस|एंबुलेंस|ऐम्बुलेंस|सांस नहीं|सांस लेने में|सांस फूल|दम घुट|बेहोश|(सीने|छाती) में (बहुत |तेज )?दर्द|दिल का दौरा|हार्ट अटैक|खून (बहुत )?बह|आत्महत्या|खुदकुशी|जान दे|मरना चाह|जहर|दौरा पड़|दौरे पड़|सांप ने काट`,
  String.raw`అత్యవసర|ఎమర్జెన్సీ|అంబులెన్స్|ఆంబులెన్స్|ఊపిరి (ఆడ|తీసుకో|అంద)|శ్వాస (ఆడ|తీసుకో|అంద)|స్పృహ (తప్ప|కోల్పో|లేదు)|(ఛాతీ|ఛాతి|గుండె)(లో)? నొప్పి|గుండెపోటు|హార్ట్ ఎటాక్|రక్తం (బాగా |ఎక్కువగా )?కారు|రక్తస్రావ|ఆత్మహత్య|చనిపోవాల|చచ్చిపోవాల|విషం|మూర్ఛ|పాము కాటు`,
  String.raw`ತುರ್ತು|ಎಮರ್ಜೆನ್ಸಿ|ಆಂಬುಲೆನ್ಸ್|ಅಂಬ್ಯುಲೆನ್ಸ್|ಉಸಿರಾಡಲು|ಉಸಿರಾಟದ? |ಉಸಿರು (ಕಟ್ಟ|ಬರ)|ಪ್ರಜ್ಞೆ (ತಪ್ಪ|ಇಲ್ಲ)|ಎದೆ ?(ಯಲ್ಲಿ )?ನೋವು|ಎದೆಯಲ್ಲಿ ನೋವು|ಹೃದಯಾಘಾತ|ಹಾರ್ಟ್ ಅಟ್ಯಾಕ್|ರಕ್ತಸ್ರಾವ|ರಕ್ತ (ತುಂಬಾ )?ಸುರಿ|ಆತ್ಮಹತ್ಯೆ|ಸಾಯಬೇಕು|ವಿಷ (ಕುಡಿ|ಸೇವಿ)|ಮೂರ್ಛೆ|ಹಾವು ಕಚ್ಚ`,
  String.raw`அவசர|எமர்ஜென்சி|ஆம்புலன்ஸ்|மூச்சு (விட|வாங்க|வரவில்லை)|மூச்சு(த்)? ?திணற|மயக்கம்|மயங்கி|நினைவிழந்த|நெஞ்சு ?வலி|நெஞ்சில் வலி|மாரடைப்பு|ஹார்ட் அட்டாக்|ரத்தம் (அதிகமாக )?கொட்டு|இரத்தம் (அதிகமாக )?கொட்டு|[இ]?ரத்தப்போக்கு|தற்கொலை|சாக வேண்டும்|செத்து ?விட|விஷம்|வலிப்பு|பாம்பு கடி`,
];
export const notEmergencyWords = String.raw`\b(no|not an?|non-?) ?emergency\b|\bemergency contacts?\b`;
/** Each word must start a word, and "$" marks one that must also end there. */
export const dictatedWords = [
  // Urdu
  String.raw`ایمرجنسی|ہنگامی (حالت|صورت)|ایمبولی?نس|سانس (بالکل )?نہیں|سانس لینے میں|سانس (پھول|رک|بند|اکھڑ)|دم گھٹ|بے ?ہوش|(سینے|چھاتی) میں (بہت |شدید |تیز |سخت )*درد|سینے کا درد|دل کا دورہ|ہارٹ ?اٹیک|خون (بہت |زیادہ |مسلسل )*(بہہ|بہے|بہنا|بہنے|بہتا)|خودکشی|جان دے|مرنا چاہ|زہر$|زہریل|دورہ پڑ|دورے پڑ|سانپ نے (کاٹ|ڈس)|فالج`,
  // Marathi
  String.raw`आणीबाणी|आणिबाणी|तातडीची मदत|रुग्णवाहिका|अॅम्ब्युलन्स|अॅम्बुलन्स|अँम्ब्युलन्स|श्वास (घेता|घ्यायला|घेण्यास|घ्यायच|येत ना|घेत ना|लागत|लागतो|लागला|गुदमर|कोंड|बंद)|दम लाग|जीव गुदमर|गुदमर|बेशुद्ध|शुद्ध (हरप|गेली|नाही)|छातीत (खूप |फार |तीव्र |जोरात )*(दुख|दुःख|कळ|वेदना)|छाती (खूप |फार )?दुख|हृदयविकाराचा (झटका|धक्का)|हार्ट ?(अॅटॅक|अटॅक)|रक्त (खूप |जास्त |सतत )*वाह|रक्तस्त्राव|रक्तस्राव|जीव (द्यायच|देण|देतो|देते)|मरायच|मरावस|विष (प्या|घेत|खाल्|प्राश)|विषबाधा|झटके येत|फिट (आली|येत)|आकडी|सर्पदंश|साप(ाने)? चाव|पक्षाघात`,
  // Assamese
  String.raw`জৰুৰীকালীন|জৰুৰী (অৱস্থা|পৰিস্থিতি)|ইমাৰ্জেন্সি|ইমাৰ্জেঞ্চি|ইমাৰজেন্সি|ইমাৰজেঞ্চি|এম্বুলেঞ্চ|(উশাহ|নিশাহ)( ?-?(নিশাহ|বতাহ))? ?(ল'?ব|লোৱা|লৈ|ল'?বলৈ|নাই|নোৱাৰ|বন্ধ)|শ্বাস (ল'?ব|লোৱা)|বুকু(ৰ|ত) (বহুত |খুব |বৰ |তীব্ৰ )*(বিষ|যন্ত্ৰণা|দুখ)|হাৰ্ট ?(এটেক|এটাক|এটেক)|তেজ (বহুত |বৰ )*(ওলা|বৈ|নিগৰি)|ৰক্তক্ষৰণ|ৰক্তপাত|মৰিব (বিচাৰ|খোজ|মন)|বিহ (খা|খাই)|বিষ খাই|সাপে (খুট|দংশ|কামুৰ)|মূৰ্ছা|মূৰ্চ্ছা`,
  // Bengali, with the words Assamese spells the same way
  String.raw`জরুরি (অবস্থা|পরিস্থিতি)|জরুরী (অবস্থা|পরিস্থিতি)|ইমার্জেন্সি|এমার্জেন্সি|ইমারজেন্সি|ইমার্জেন্সী|অ্যাম্বুলেন্স|এম্বুলেন্স|(শ্বাস|নিঃশ্বাস|নিশ্বাস|দম) (নিতে|নিচ্ছে না|নেই|বন্ধ|আটক)|শ্বাসকষ্ট|শ্বাস ?কষ্ট|অজ্ঞান|অচেতন|জ্ঞান (হারি|হারা|নেই)|বুকে (খুব |প্রচণ্ড |তীব্র |ভীষণ )*(ব্যথা|ব্যাথা|যন্ত্রণা|চাপ)|বুক ?(ব্যথা|ব্যাথা)|হার্ট ?(অ্যাটাক|এটাক|অ্যাটাক)|রক্ত (খুব |অনেক |প্রচুর )*(পড়|ঝর|বের)|রক্তপাত|রক্তক্ষরণ|আত্মহত্যা|মরতে চা|মরে যেতে চা|বিষ (খে|খা|পান)|বিষক্রিয়া|খিঁচুনি|সাপে? (কেটে|কামড়|কাট)|স্ট্রোক`,
  // Punjabi
  String.raw`ਐਮਰਜੈਂਸੀ|ਐਮਰਜੈਂਸ਼ੀ|ਐਮਰਜੰਸੀ|ਐਮਰਜੇਂਸੀ|ਐਂਬੂਲੈਂਸ|ਐਂਬੁਲੈਂਸ|ਐਂਬੂਲੇਂਸ|ਸਾਹ (ਨਹੀਂ|ਨਹੀ|ਲੈਣ|ਚੜ੍ਹ|ਬੰਦ|ਘੁੱਟ|ਰੁਕ)|ਦਮ ਘੁੱਟ|ਬੇ ?ਹੋਸ਼|(ਛਾਤੀ|ਸੀਨੇ) (ਵਿੱਚ|'?ਚ) (ਬਹੁਤ |ਤੇਜ਼ |ਸਖ਼ਤ )*(ਦਰਦ|ਪੀੜ)|ਦਿਲ ਦਾ ਦੌਰਾ|ਹਾਰਟ ?ਅਟੈਕ|(ਖ਼ੂਨ|ਲਹੂ) (ਬਹੁਤ )?(ਵਗ|ਵਹਿ|ਵਹ)|ਖ਼ੁਦਕੁਸ਼ੀ|ਖੁਦਖੁਸ਼ੀ|ਆਤਮ ?ਹੱਤਿਆ|ਮਰਨਾ ਚਾਹ|ਜਾਨ ਦੇ ਦ|ਜ਼ਹਿਰ|ਦੌਰਾ ਪ|ਦੌਰੇ ਪ|ਸੱਪ ਨੇ (ਡੰਗ|ਡੱਸ|ਕੱਟ)|ਸੱਪ ਲੜ|ਅਧਰੰਗ`,
  // Gujarati
  String.raw`કટોકટી|(ઇ|ઈ)મરજન્સી|(ઇ|ઈ)મર્જન્સી|એમ્બ્યુલન્સ|શ્વાસ (નથી|લેવા|લઈ|ચડ|ચઢ|રૂંધ|રુંધ|બંધ|નહીં)|ગૂંગળા|ગુંગળા|બેભાન|બેહોશ|ભાન (ગુમાવ|નથી)|છાતીમાં (ખૂબ |બહુ |સખત |તીવ્ર )*(દુખ|દુઃખ|દર્દ|પીડા)|છાતી (ખૂબ |બહુ )?દુખ|છાતીનો (દુખાવો|દુઃખાવો)|હાર્ટ ?(એટેક|ઍટેક|અટેક)|હૃદયરોગનો હુમલો|(લોહી|રક્ત) (ખૂબ |બહુ |પુષ્કળ )*(વહ|નીકળ)|રક્તસ્ત્રાવ|રક્તસ્રાવ|આત્મહત્યા|આપઘાત|મરવું છે|મરવા માગ|મરી જવું|ઝેર$|ઝેરી|આંચકી|ખેંચ આવ|સાપે? (કરડ|ડંખ)|સાપ ?કરડ|લકવો`,
  // Odia
  String.raw`ଜରୁରୀକାଳୀନ|ଜରୁରୀ (ଅବସ୍ଥା|ପରିସ୍ଥିତି)|ଇମର୍ଜେନ୍ସି|ଇମରଜେନ୍ସି|ଏମର୍ଜେନ୍ସି|ଏମରଜେନ୍ସି|(ଆ|ଏ)ମ୍ବୁଲ(ା|େ)ନ୍ସ|(ନିଶ୍[ୱବ]ାସ|ନିଃଶ୍[ୱବ]ାସ|ଶ୍[ୱବ]ାସ) (ନେ|ହେଉନ|ବନ୍ଦ|ରୁଦ୍ଧ|ନାହିଁ)|ଶ୍[ୱବ]ାସ ?କଷ୍ଟ|ଅଚେତ|ବେହୋସ|ଛାତି(ରେ)? (ବହୁତ |ଖୁବ |ପ୍ରବଳ )*(ଯନ୍ତ୍ରଣା|ବିନ୍ଧ|କଷ୍ଟ|ଦରଦ)|ହୃଦ୍?ଘାତ|ହାର୍ଟ ?(ଆଟାକ|ଆଟାକ୍)|ରକ୍ତ (ବହୁତ )?(ବହ|ବୋହ|ବାହାର)|ରକ୍ତସ୍ରାବ|ଆତ୍ମହତ୍ୟା|ମରିବାକୁ (ଚାହ|ଇଚ୍ଛା)|ମରିଯିବାକୁ|ବିଷ (ଖା|ପି)|ବିଷକ୍ରିୟା|ସାପ ?(କାମୁଡ|ଦଂଶ)`,
  // Malayalam
  String.raw`അടിയന്ത(ി)?ര|എമർജൻസി|എമർജെൻസി|ആംബുലൻസ|ശ്വാസം ?(മുട്ട|കിട്ട|എടുക്ക|വിടാ|നില)|ശ്വാസമെടുക്ക|ശ്വാസതടസ്സ|ശ്വസിക്കാൻ|ബോധം (പോയ|പോയി|ഇല്ല|കെട്ട|നഷ്ട)|ബോധമില്ല|ബോധക്ഷയ|അബോധ|നെഞ്ച(ു|്) ?വേദന|നെഞ്ചിൽ (വലിയ |കടുത്ത |നല്ല )*വേദന|ഹൃദയാഘാത|ഹാർട്ട് ?അറ്റാക്ക|രക്തസ്രാവ|(രക്തം|ചോര) (ഒരുപാട് |വല്ലാതെ )*(ഒഴുക|ഒലിക്ക|വാർ|പോകുന്ന)|ആത്മഹത്യ|മരിക്കണം|മരിക്കാൻ (ആഗ്രഹ|തോന്ന)|ചാകണം|വിഷം|അപസ്മാര|പാമ്പ(ു|്) ?കടി|സ്ട്രോക്ക`,
];

// Words only the phone listens for.
const phoneWords = String.raw`\b(hard to breathe|struggling to breathe|gasping for breath|severe dizziness|sos|urgent help|heart attacks|ambulances|chhati me(in)? dard)\b|ಆಂಬ್ಯುಲೆನ್ಸ್`;
const breath = "(?:सांस|saans)";
const trouble = "(?:तकलीफ|परेशानी|दिक्कत|कठिनाई|फूल|नहीं आ|रुक|takleef|pareshani|dikkat|kathinai|phool|nahi aa)";
const sign = "(?:तकलीफ|परेशानी|दिक्कत|कठिनाई|फूल|नहीं|रुक)";

function replacer(pairs: string[]) {
  const to = new Map<string, string>();
  for (let i = 0; i < pairs.length; i += 2) to.set(pairs[i], pairs[i + 1]);
  const from = new RegExp([...to.keys()].join("|"), "g");
  return (text: string) => text.replace(from, (found) => to.get(found)!);
}
const fold = replacer(foldPairs);
const foldMore = replacer(dictatedFoldPairs);
const foldDictated = (text: string) => foldMore(fold(text));
const compile = (words: string[], flags = "i") => new RegExp(fold(words.join("|")), flags);

const emergency = compile([...emergencyWords, phoneWords]);
const notEmergency = compile([notEmergencyWords], "gi");
const letter = String.raw`[^\p{L}\p{M}]`;
const dictated = dictatedWords.map(
  (words) =>
    new RegExp(`(?:^|${letter})(?:${foldDictated(words.split("$").join(`(?:${letter}|$)`))})`, "u"),
);
// "No trouble breathing". A clause that also names a real sign, such as "सांस फूल", is left in.
const breathingWell = compile(
  [
    String.raw`\b(?:no|without|not having) (?:(?:difficulty|trouble|problem) (?:in )?breathing|shortness of breath)\b`,
    `${breath} (?:ठीक|theek)(?! से| se)`,
    String.raw`${breath}(?:(?!${sign})[^\p{P}])*(?:परेशानी|तकलीफ|दिक्कत)\s*नहीं`,
    String.raw`(?:परेशानी|तकलीफ|दिक्कत)\s*नहीं[^\p{P}]*?${breath}(?![^\p{P}]*${sign})`,
  ],
  "giu",
);
const hasBreath = compile([breath]);
const hasTrouble = compile([trouble]);

/** Takes out what only sounds urgent, such as "emergency contact". */
export const withoutFalseAlarms = (text: string) => text.replace(notEmergency, " ");

export function isEmergency(text: string) {
  const said = withoutFalseAlarms(fold(text)).replace(breathingWell, " ");
  return (
    emergency.test(said) ||
    (hasBreath.test(said) && hasTrouble.test(said)) ||
    dictated.some((words) => words.test(foldDictated(text)))
  );
}

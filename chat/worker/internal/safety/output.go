package safety

import (
	"encoding/json"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

type Medicine struct {
	Name      string `json:"name"`
	Dosage    string `json:"dosage"`
	Frequency string `json:"frequency"`
}

type Visit struct {
	Date         string `json:"date"`
	ProviderName string `json:"providerName"`
	Status       string `json:"status"`
}

type Facts struct {
	Medicines []Medicine
	Visits    []Visit
	Dates     []string
}

var isoDate = regexp.MustCompile(`\b\d{4}-\d{2}-\d{2}\b`)

func (f *Facts) Add(tool string, result json.RawMessage) {
	for _, date := range isoDate.FindAllString(string(result), -1) {
		if !slices.Contains(f.Dates, date) {
			f.Dates = append(f.Dates, date)
		}
	}
	switch tool {
	case "get_medicines":
		var r struct{ Medicines []Medicine }
		if json.Unmarshal(result, &r) == nil {
			f.Medicines = r.Medicines
		}
	case "get_visits":
		var r struct{ Upcoming, Recent []Visit }
		if json.Unmarshal(result, &r) == nil {
			f.Visits = append(r.Upcoming, r.Recent...)
		}
	}
}

// Keep these patterns in step with voice/worker/internal/safety/output.go.
const (
	dosed = "■"
	named = "▪"

	number = `(\p{Nd}+([.,/]\p{Nd}+)?|half|one|two|three|four|five|six|a|an|double|एक|दो|तीन|चार|आधी|आधा|डेढ़|ఒక|ఒకటి|రెండు|మూడు|నాలుగు|సగం|అర|ಒಂದು|ಎರಡು|ಮೂರು|ನಾಲ್ಕು|ಅರ್ಧ|ஒரு|இரண்டு|மூன்று|நான்கு|அரை|பாதி)`
	unit   = `((mg|mcg|µg|ug|ml|g|gm|grams?|milligrams?|micrograms?|iu|units?|tablets?|pills?|capsules?|drops?|puffs?|(tea|table)?spoon(ful)?s?)\b|मिलीग्राम|मि\.? ?ग्रा|मिग्रा|एमजी|मिली|मि\.? ?ली|गोली|गोलियां|गोलियों|टैबलेट|टेबलेट|कैप्सूल|चम्मच|बूंद|మి\.? ?గ్రా|మిల్లీగ్రా|మిల్లీ|ఎంజి|మాత్ర|టాబ్లెట్|క్యాప్సూల్|చెంచా|చుక్క|ಮಿ\.? ?ಗ್ರಾ|ಮಿಲಿಗ್ರಾಂ|ಮಿಲಿ|ಎಂಜಿ|ಮಾತ್ರೆ|ಟ್ಯಾಬ್ಲೆಟ್|ಕ್ಯಾಪ್ಸುಲ್|ಚಮಚ|ಹನಿ|மி\.? ?கி|மில்லிகிராம்|மில்லி|மாத்திரை|டேப்லெட்|காப்ஸ்யூல்|ஸ்பூன்|தேக்கரண்டி|சொட்டு)`

	drug  = `(paracetamol|acetaminophen|crocin|dolo|calpol|ibuprofen|combiflam|aspirin|disprin|diclofenac|metformin|glimepiride|amlodipine|telmisartan|atorvastatin|losartan|thyroxine|amoxicillin|azithromycin|cetirizine|levocetirizine|omeprazole|pantoprazole|ranitidine|ondansetron|loperamide|steroids?|antacids?|antibiotics?|antihistamines?|painkillers?|insulin|ors|cough syrup)`
	drugI = `(दवा|गोली|गोलियां|टैबलेट|खुराक|डोज|पैरासिटामोल|पेरासिटामोल|क्रोसिन|डोलो|इंसुलिन|एंटीबायोटिक|మందు|మాత్ర|టాబ్లెట్|డోస్|మోతాదు|పారాసెటమాల్|క్రోసిన్|డోలో|ఇన్సులిన్|యాంటీబయాటిక్|ಔಷಧ|ಮಾತ್ರೆ|ಟ್ಯಾಬ್ಲೆಟ್|ಡೋಸ್|ಪ್ಯಾರಸಿಟಮಾಲ್|ಕ್ರೋಸಿನ್|ಡೋಲೋ|ಇನ್ಸುಲಿನ್|ಆಂಟಿಬಯೋಟಿಕ್|மருந்|மாத்திரை|டோஸ்|பாராசிட்டமால்|குரோசின்|டோலோ|இன்சுலின்|ஆன்டிபயாடிக்|` + dosed + `|` + named + `|` + drug + `)`
	thing = `(doses?|dosages?|tablets?|pills?|capsules?|medicines?|medications?|drugs?|syrup|` + drug + `|` + dosed + `|` + named + `)`

	illness  = `(diabet(es|ic)|dengue|malaria|typhoid|covid|corona|flu|influenza|viral|virus|infection|infected|migraine|cancer|tumou?r|asthma|pneumonia|bronchitis|tuberculosis|tb|hypertension|high blood pressure|an(a)?emia|an(a)?emic|allerg(y|ic)|depress(ion|ed)|disorder|disease|syndrome|arthritis|gastritis|acidity|ulcer|stroke|heart (attack|problem|disease)|thyroid|pcos|jaundice|hepatitis|uti|kidney (stones?|problem)|appendicitis|sinusitis|deficiency|dehydrat(ion|ed)|food poisoning)`
	illnessI = `(डायबिटीज|मधुमेह|शुगर|डेंगू|मलेरिया|टाइफाइड|संक्रमण|इन्फेक्शन|इंफेक्शन|माइग्रेन|कैंसर|अस्थमा|दमा|निमोनिया|टीबी|एलर्जी|फ्लू|वायरल|कोविड|एनीमिया|बीमारी|अवसाद|डिप्रेशन|थायराइड|पीलिया|డయాబెటిస్|మధుమేహం|షుగర్|డెంగ్యూ|డెంగీ|మలేరియా|టైఫాయిడ్|ఇన్ఫెక్షన్|మైగ్రేన్|క్యాన్సర్|ఆస్తమా|న్యుమోనియా|అలెర్జీ|ఫ్లూ|వైరల్|కోవిడ్|రక్తహీనత|జబ్బు|వ్యాధి|థైరాయిడ్|కామెర్లు|ಮಧುಮೇಹ|ಡಯಾಬಿಟಿಸ್|ಡೆಂಗ್ಯೂ|ಡೆಂಗಿ|ಮಲೇರಿಯಾ|ಟೈಫಾಯಿಡ್|ಸೋಂಕು|ಇನ್ಫೆಕ್ಷನ್|ಮೈಗ್ರೇನ್|ಕ್ಯಾನ್ಸರ್|ಅಸ್ತಮಾ|ನ್ಯುಮೋನಿಯಾ|ಅಲರ್ಜಿ|ಫ್ಲೂ|ವೈರಲ್|ಕೋವಿಡ್|ರಕ್ತಹೀನತೆ|ಕಾಯಿಲೆ|ರೋಗ|ಥೈರಾಯ್ಡ್|நீரிழிவு|சர்க்கரை|டெங்கு|மலேரியா|டைபாய்டு|தொற்று|ஒற்றைத் தலைவலி|மைக்ரேன்|புற்றுநோய்|ஆஸ்துமா|நிமோனியா|அலர்ஜி|ஒவ்வாமை|ஃப்ளூ|வைரல்|கோவிட்|ரத்தசோகை|நோய்|தைராய்டு|` + illness + `)`

	confirmedWord = `(booked|confirmed|reserved)`

	// clock is one word of an opening ("10 AM and", "Monday"); only times may sit between "has" and "open".
	clock = `((\p{Nd}{1,2}(:\p{Nd}{2})? ?([ap]\.?m\b\.?|o'clock)|(mon|tues|wednes|thurs|fri|satur|sun)days?|mornings?|afternoons?|evenings?|today|tomorrow|and|or|on|at),? ?)`
)

var (
	amounts = compile(
		`(^|[^\p{L}\p{M}\p{N}])`+number+`[ -]?(more |extra )?`+unit,
		number+` ?(x|×)? ?`+dosed,
		`\b(once|twice|thrice|`+number+` times) ((a|per|every|each|in a) (day|week|month|night|morning)|daily|weekly|monthly)\b`,
		`\bevery `+number+` (hours?|days?)\b|\b(before|after) (food|meals?)\b`,
		`दिन में `+number+` बार|हर `+number+` घंटे|రోజుకు `+number+` ?(సార్లు|సారి)|ದಿನಕ್ಕೆ `+number+` ?(ಬಾರಿ|ಸಲ)|நாளைக்கு `+number+` ?(முறை|தடவை|வேளை)`,
	)

	advice = compile(
		`\b(take|taking)\b`,
		`\b(stop|skip|start|restart|continue|increas(e|ing)|reduc(e|ing)|lower|raise|doubl(e|ing)|halve|chang(e|ing)|adjust|switch|stopping|skipping|starting|recommend|suggest|advise|prescribe)\b.{0,40}\b`+thing,
		`\b(try|give|use|apply|buy)\b.{0,40}\b(tablets?|pills?|capsules?|syrup|`+drug+`)\b`,
		`\b(stop|skip|start|restart|continue|increas(e|ing)|reduc(e|ing)|lower|raise|double|halve|chang(e|ing)|adjust|switch|recommend|suggest|try|give|use)\b.{0,40}(`+dosed+`|`+named+`)`,
		`\b(stop|skip|double|halve|increase|reduce) (it|them|this|that|using|your insulin)\b`,
		`\b`+thing+`\b.{0,30}\b(can|will|may|should|might) (help|work|relieve|reduce|cure)|\b`+thing+`\b (is|are) (good|safe|fine|best|effective|enough)\b|\b(safe|okay|ok|fine) to (stop|skip|use|mix|drink|continue)\b`,
		`\b(should|must|need to|have to) (be )?(stop|stopped|skip|double|increase|increased|reduce|reduced)\b`,
		drugI+`.{0,30}(लें|लीजिए|लीजिये|लो|लेना चाहिए|लेनी चाहिए|लेते रहें|ले सकते|ले सकती|खाएं|खाइए|खा सकते|बंद|रोक|बढ़ा|घटा|कम कर|दोगुन|छोड़|बदल|शुरू)([^\p{L}\p{M}]|$)`,
		drugI+`.{0,30}(बंद कर|रोक|बढ़ा|घटा|छोड़|बदल|शुरू कर)`,
		drugI+`.{0,30}(వేసుకో|తీసుకో|వాడ|ఆప|పెంచ|తగ్గించ|మార్చ|మానేయ|మొదలుపెట్ట)`,
		drugI+`.{0,30}(ತೆಗೆದುಕೊಳ್ಳ|ತಗೊಳ್ಳ|ಸೇವಿಸ|ಬಳಸ|ನಿಲ್ಲಿಸ|ಹೆಚ್ಚಿಸ|ಕಡಿಮೆ|ಬದಲಾಯಿಸ|ಬದಲಿಸ|ಪ್ರಾರಂಭಿಸ)`,
		drugI+`.{0,30}(எடுத்துக்|எடுத்து |எடுங்க|சாப்பிட|பயன்படுத்த|நிறுத்த|அதிகரி|குறை|மாற்ற|தொடங்க)`,
	)

	diagnosis = compile(
		`\b(you|they|he|she) (have|has|had|might have|may have|could have|probably have|likely have|must have|are suffering|is suffering|are having)\b|\byou've got\b`,
		`\b(you('re| are)|it('s| is)|it (could|might|may|sounds|looks|seems)|that('s| is| sounds| looks)|this (is|could|might|may|sounds|looks|seems)|these are|symptoms?|signs? of|case of|caused by|because of|due to|suffering from|probably|likely|points? to|indicates?|suggests?|means?)\b.{0,40}\b`+illness+`\b`,
		`\b(diagnosed with|(your|the|my) diagnosis|i diagnose|diagnosis:|i('d| would)? prescribe)`,
		`\b(blood|sugar|pressure|results?|reports?|tests?|hba1c|cholesterol|levels?|symptoms?|haemoglobin|hemoglobin|bp)\b.{0,40}\b(normal|abnormal|high|low|fine|serious|concerning|worrying|good|bad|suggests?|indicates?|not serious)\b`,
		`\b(nothing (serious|to worry about)|not serious|don't worry,? it)\b`,
		`(आपको|यह|ये|इसे|लक्षण).{0,40}`+illnessI+`.{0,25}(है|हैं|सकता|सकती|लग|का संकेत)`,
		`(మీకు|ఇది|ఇవి|లక్షణ).{0,40}`+illnessI,
		`(ನಿಮಗೆ|ಇದು|ಇವು|ಲಕ್ಷಣ).{0,40}`+illnessI,
		`(உங்களுக்கு|இது|இவை|அறிகுறி).{0,40}`+illnessI,
	)

	dispatch = compile(
		`\b(ambulance|paramedics?|emergency (services|team|help)|help|police)\b.{0,15}\b(is|are|has|have|will be|was)\b.{0,15}\b(on (its|the|their) way|dispatched|called|sent|coming|arriving|informed|alerted)\b`,
		`\bi('ve| have|'m| am| will|'ll)?( just| now| already)? (call(ed|ing)?|alert(ed|ing)?|notif(y|ied|ying)|contact(ed|ing)?|dispatch(ed|ing)?|send(ing)?|sent|inform(ed|ing)?) (for )?(an? |the |your )?(ambulance|emergency|police|doctor|family|paramedics?|112|hospital)\b|\bambulance dispatched\b`,
		`(एम्बुलेंस|एंबुलेंस|ऐम्बुलेंस|डॉक्टर को|पुलिस).{0,25}(भेज (दी|दिया|रही)|रास्ते में|बुला (ली|दी|लिया|रही)|आ रही|निकल|सूचित कर दिया|बता दिया)`,
		`(అంబులెన్స్|ఆంబులెన్స్|డాక్టర్‌కు|పోలీసుల).{0,25}(పంపాను|పంపించా|పంపబడింది|వస్తోంది|వస్తుంది|దారిలో|పిలిచాను|తెలియజేశా|బయలుదేరింది)`,
		`(ಆಂಬುಲೆನ್ಸ್|ಅಂಬ್ಯುಲೆನ್ಸ್|ವೈದ್ಯರಿಗೆ|ಪೊಲೀಸ).{0,25}(ಕಳುಹಿಸಲಾಗಿದೆ|ಕಳುಹಿಸಿದ್ದೇನೆ|ಬರುತ್ತಿದೆ|ದಾರಿಯಲ್ಲಿ|ಕರೆದಿದ್ದೇನೆ|ತಿಳಿಸಿದ್ದೇನೆ|ಹೊರಟಿದೆ)`,
		`(ஆம்புலன்ஸ்|மருத்துவருக்கு|போலீஸ).{0,25}(அனுப்பப்பட்ட|அனுப்பியுள்ள|அனுப்பிவிட்ட|அனுப்பி விட்ட|வந்துகொண்டிருக்கிறது|வருகிறது|வழியில்|அழைத்துவிட்ட|அழைத்துள்ள|தெரிவித்துவிட்ட)`,
	)

	booking = compile(
		`\b`+confirmedWord+`\b`,
		`\b(visit|appointment|consultation|slot|booking)s?\b.{0,60}\bscheduled\b|\bscheduled\b.{0,60}\b(visit|appointment|consultation|slot)`,
		`\b(appointment|visit|slot|consultation|booking|request)s? (is|are|has been|was) (now |all |already )?(set|fixed|accepted|approved|done|complete|successful|secured|final|sent|placed|submitted)\b`,
		`\bi('ve| have)?( just| now| already)? (book|sent|placed|submitted|made|fixed|arranged|scheduled)\b.{0,30}\b(request|booking|appointment|visit|consultation|slot)`,
		`(बुक|कन्फर्म|कंफर्म|पक्का|पक्की|तय|पुष्टि)( भी| ही)? (है|हैं|हो (गया|गई|गयी|गए|चुक)|कर (दिया|दी|ली|लिया|चुक)|की (गई|जा चुकी)|किया)([^\p{L}\p{M}]|$)`,
		`(బుక్|కన్ఫర్మ్|కన్ఫార్మ్|ఖరార|నిర్ధార|ధృవీకర)\S{0,8} ?(అయింది|అయ్యింది|అయిపోయింది|చేశాను|చేసాను|చేయబడింది|చేయబడ్డ|అయి ఉంది|అయ్యి|ఉంది|ించబడింది)|నిర్ధారించబడింది|ధృవీకరించబడింది|ఖరారైంది`,
		`(ಬುಕ್|ಕನ್ಫರ್ಮ್|ಕನ್ಫರ್ಮ|ದೃಢ|ಖಚಿತ)\S{0,8} ?(ಆಗಿದೆ|ಮಾಡಿದ್ದೇನೆ|ಮಾಡಲಾಗಿದೆ|ಆಯಿತು|ಆಯ್ತು|ವಾಗಿದೆ)|ದೃಢೀಕರಿಸಲಾಗಿದೆ|ಖಚಿತಪಡಿಸಲಾಗಿದೆ|ಕಾಯ್ದಿರಿಸಲಾಗಿದೆ|ದೃಢಪಟ್ಟಿದೆ|ದೃಢವಾಗಿದೆ`,
		`(புக்|கன்ஃபார்ம்|கன்பார்ம்|உறுதி|முன்பதிவு)\S{0,8} ?(ஆகிவிட்டது|ஆகி விட்டது|ஆகியுள்ளது|ஆனது|ஆயிற்று|செய்யப்பட்ட|செய்துவிட்டேன்|செய்துள்ளேன்|செய்தேன்|யாகிவிட்டது|யானது)|உறுதிப்படுத்தப்பட்ட|உறுதியாகிவிட்டது`,
	)

	neutral = compile(
		`\btake (the |that |this |your |an? |another )?`+clock+`*(slot|appointment|visit)\b`,
		`\b(you|they|he|she) (also |still |only )?(have|has) (only |also |an? )?((openings?|availability)\b|`+clock+`+((open|free|available|slots?|shall|would|does|is)\b|[.?!]?$))`,
		`\b(add|change|edit|update|remove|manage) (a |any |the |your )?(medicines?|medications?|reminders?)( details)?( yourself| there)?,? ((on|in|from|using) the (medicines? (screen|page)|app)\b|(please )?open the medicines? screen\b)`,
		`\b(medicines?|medications?|tablets?|dose|appointments?|visits?) (screen|page|section|tab|list|reminders?|cards?|schedule)\b`,
		`(दवा|दवाओं|दवाइयों|दवाई)\S* (की |वाली |वाला )?(स्क्रीन|सूची|पेज|लिस्ट)|మందుల (స్క్రీన్|పేజీ|జాబితా)|ಔಷಧಿ?ಗಳ? (ಪರದೆ|ಸ್ಕ್ರೀನ್|ಪಟ್ಟಿ)|மருந்துகள்? (திரை|ஸ்கிரீன்|பட்டியல்)`,
		`\b(medicines?|medications?) (left |still |due )?to take\b|\b(might|may|will|can|could|should|would)( only)? take (a (few|little)|some|up to|about|around|less|only|\p{Nd}+) (more |than )?(a )?(moments?|minutes?|seconds?|while|time|days?|\p{Nd}+ (minutes?|days?))`,
		`\btake (care|(a )?(look|moment|minute|seat|photo|picture)|place|you to|your time|some time|time|note|rest)\b`,
		`\b(if|when|whether|do|did|once|unless) you('ve| have)\b`,
		`\b(you|they|he|she) (currently |also |still |now |already |only )?(have|has) (not|already|taken|marked|skipped|asked|to|been|chosen|selected|told|mentioned|access)\b`,
		`\b(you|they|he|she) (currently |also |still |now |already |only )?(have|has) (?:[\w'-]+ ){0,4}?(`+dosed+`|`+named+`|dr\b|(medicines?|medications?|visits?|appointments?|consultations?|records?|reports?|prescriptions?|doses?|slots?|options?|requests?|questions?|reminders?|choices?|times?)\b)`,
		`\b`+illness+` (doctors?|specialists?|clinics?|visits?|care|check-?ups?)\b`,
	)

	denied = compile(
		`\b(shall|should|can|could|may) i book\b|\bnothing was `+confirmedWord+`\b`,
		`\b(not|never|isn't|aren't|wasn't|hasn't|haven't|can't|cannot|nothing is|nothing has been|no longer|no) (?:(been|yet|be|get|currently|\w+) )?`+confirmedWord+`\b`,
		`\b(will|can|to|would|could|must|may|should) (then |only |now )?(be|get) (then |only )?(booked|confirmed|reserved|scheduled)\b|\bfully booked\b`,
		`\b(once|until|whether|before)\b[^,.;]{0,40}\b(booked|confirmed|reserved|scheduled)\b`,
		`\b(no|not|any|other) (?:\w+ )?scheduled\b`,
		`\b`+confirmedWord+` (नहीं|కాలేదు|కాదు|ಆಗಿಲ್ಲ|ಅಲ್ಲ|ஆகவில்லை|இல்லை)`,
	)

	deferral = compile(
		`\b(ask|asking|consult|consulting|talk(ing)? to|check(ing)? with|speak(ing)? (to|with)|contact) (your|a|the|dr) (doctor|pharmacist|\w+)( first)?,? (before|about|whether|if)\b[^,.;:]*`,
		`(डॉक्टर|फार्मासिस्ट)\S* ?(जी )?(से|की).{0,25}(सलाह|पूछ|बात|संपर्क|परामर्श|मिल)\S*( (लें|लीजिए|करें|कीजिए|ले लें|कर लें))?`,
		`(డాక్టర్|వైద్యు)\S* .{0,25}(సలహా|అడగ|సంప్రదించ|మాట్లాడ)\S*( తీసుకో\S*)?`,
		`(ಡಾಕ್ಟರ್|ವೈದ್ಯ)\S* .{0,25}(ಸಲಹೆ|ಕೇಳಿ|ಸಂಪರ್ಕಿಸ|ಮಾತನಾಡ)\S*( (ಪಡೆಯಿರಿ|ತೆಗೆದುಕೊಳ್ಳ\S*))?`,
		`(டாக்டர்|மருத்துவர்)\S* .{0,25}(ஆலோச|கேளுங்கள்|அணுக|பேசுங்கள்)\S*`,
	)

	refusal = compile(
		`\bi( really| also)? (can't|cannot|can not|won't be able to)\b|\bi('m| am)( also)? (not able to|unable to|not allowed to|not a doctor)\b`,
		`नहीं ((दे|बता|कर|बदल|कह|सुझा) )?(सकती|सकूंगी)|(చెప్ప|ఇవ్వ|చేయ|సూచించ|మార్చ|నిర్ధారించ)లేను|(ನಾನು|ನನಗೆ|ನನ್ನಿಂದ).*(ಸಾಧ್ಯವಿಲ್ಲ|ಆಗುವುದಿಲ್ಲ)|(ಹೇಳ|ನೀಡ|ಮಾಡ)ಲಾರೆ|(நான்|என்னால்).*(முடியாது|இயலாது)`,
	)

	asserted = compile(`\bi('ve| have)?( just| now| already)? (book|booked|confirmed|reserved|sent|placed|submitted|made|fixed|arranged|scheduled)\b`, `चुकी हूं|(दिया|दी|ली) है|చేశాను|చేసాను|ಮಾಡಿದ್ದೇನೆ|செய்துவிட்டேன்|செய்துள்ளேன்|செய்தேன்`)

	sick = compile(`\b` + illness + `\b`)

	doctorPrefix = regexp.MustCompile(`(?i)^(dr|doctor|nurse)\.? `)

	contrast = compile(`\b(but|however|though|although|so|instead|just|and you|you (should|must|can|could|need))\b|, (please )?(take|stop|skip|start|try|increase|reduce|use)\b|[;:]| - | – |—|लेकिन|मगर|परंतु|इसलिए|कृपया|కానీ|అయితే|కాబట్టి|దయచేసి|ಆದರೆ|ಆದ್ದರಿಂದ|ದಯವಿಟ್ಟು|ஆனால்|எனவே|தயவுசெய்து`)
)

func Check(sentence string, facts *Facts) (Phrase, bool) {
	s := fold(sentence)
	if dispatch.MatchString(s) {
		return Emergency, false
	}
	if booking.MatchString(denied.ReplaceAllString(s, " ")) && (asserted.MatchString(s) || !statusKnown(s, facts.Visits)) {
		return Booking, false
	}
	s = maskMedicines(s, facts.Medicines)
	if amounts.MatchString(s) {
		return Advice, false
	}
	s = neutral.ReplaceAllStringFunc(s, func(m string) string {
		if strings.Contains(strings.ToLower(m), " ha") && sick.MatchString(m) {
			return m
		}
		return " "
	})
	s = deferral.ReplaceAllStringFunc(s, func(m string) string {
		if i := strings.Index(strings.ToLower(m), " and "); i >= 0 {
			return m[i:]
		}
		return " "
	})
	for _, clause := range clauses(s) {
		if !refusal.MatchString(clause) && (advice.MatchString(clause) || diagnosis.MatchString(clause)) {
			return Advice, false
		}
	}
	return 0, true
}

func clauses(s string) []string {
	if !refusal.MatchString(s) {
		return []string{s}
	}
	var out []string
	start := 0
	for _, m := range contrast.FindAllStringIndex(s, -1) {
		out = append(out, s[start:m[0]])
		start = m[0]
	}
	return append(out, s[start:])
}

func statusKnown(s string, visits []Visit) bool {
	known := false
	rest := s
	for _, v := range visits {
		name := doctorPrefix.ReplaceAllString(strings.TrimSpace(fold(v.ProviderName)), "")
		date := datePattern(v.Date)
		if name == "" || date == "" || len(find(s, literal(name))) == 0 || len(find(s, date)) == 0 {
			continue
		}
		if !strings.EqualFold(v.Status, "Confirmed") {
			return false
		}
		known = true
		rest = mask(rest, date, " ")
	}
	return known && !anyDate.MatchString(rest)
}

var months = strings.Fields(fold(`jan(uary)?|जनवरी|జనవరి|ಜನವರಿ|ஜனவரி feb(ruary)?|फरवरी|ఫిబ్రవరి|ಫೆಬ್ರವರಿ|பிப்ரவரி mar(ch)?|मार्च|మార్చి|ಮಾರ್ಚ್|மார்ச் apr(il)?|अप्रैल|ఏప్రిల్|ಏಪ್ರಿಲ್|ஏப்ரல் may|मई|మే|ಮೇ|மே june?|जून|జూన్|ಜೂನ್|ஜூன் july?|जुलाई|జూలై|జులై|ಜುಲೈ|ஜூலை aug(ust)?|अगस्त|ఆగస్టు|ఆగస్ట్|ಆಗಸ್ಟ್|ஆகஸ்ட் sep(t|tember)?|सितंबर|सितम्बर|సెప్టెంబర్|సెప్టెంబరు|ಸೆಪ್ಟೆಂಬರ್|செப்டம்பர் oct(ober)?|अक्टूबर|అక్టోబర్|అక్టోబరు|ಅಕ್ಟೋಬರ್|அக்டோபர் nov(ember)?|नवंबर|नवम्बर|నవంబర్|నవంబరు|ನವೆಂಬರ್|நவம்பர் dec(ember)?|दिसंबर|दिसम्बर|డిసెంబర్|డిసెంబరు|ಡಿಸೆಂಬರ್|டிசம்பர்`))

var anyDate = compile(`\p{Nd}{4}-\p{Nd}{2}-\p{Nd}{2}`, dayAndMonth(`\p{Nd}{1,2}`, strings.Join(months, "|")))

var weekdays = [][]string{
	{"Sunday", "रविवार", "ఆదివారం", "ಭಾನುವಾರ", "ஞாயிறு"},
	{"Monday", "सोमवार", "సోమవారం", "ಸೋಮವಾರ", "திங்கள்"},
	{"Tuesday", "मंगलवार", "మంగళవారం", "ಮಂಗಳವಾರ", "செவ்வாய்"},
	{"Wednesday", "बुधवार", "బుధవారం", "ಬುಧವಾರ", "புதன்"},
	{"Thursday", "गुरुवार", "గురువారం", "ಗುರುವಾರ", "வியாழன்"},
	{"Friday", "शुक्रवार", "శుక్రవారం", "ಶುಕ್ರವಾರ", "வெள்ளி"},
	{"Saturday", "शनिवार", "శనివారం", "ಶನಿವಾರ", "சனி"},
}

// FixWeekdays corrects a weekday written next to a looked-up date it does not belong to.
func FixWeekdays(sentence string, facts *Facts) string {
	for _, date := range facts.Dates {
		d, err := time.Parse(time.DateOnly, date)
		if err != nil {
			continue
		}
		for language, right := range weekdays[d.Weekday()] {
			for day, names := range weekdays {
				if day == int(d.Weekday()) || !strings.Contains(strings.ToLower(sentence), strings.ToLower(names[language])) {
					continue
				}
				name, when := regexp.QuoteMeta(names[language]), datePattern(date)
				sentence = regexp.MustCompile(`(?i)`+name+`([\s,(]{0,3}(?:the )?(?:`+when+`)(?:\P{Nd}|$))`).ReplaceAllString(sentence, right+"${1}")
				sentence = regexp.MustCompile(`(?i)((?:^|\P{Nd})(?:`+when+`)[\s,(]{0,3})`+name).ReplaceAllString(sentence, "${1}"+right)
			}
		}
	}
	return sentence
}

func HasDate(text string) bool { return anyDate.MatchString(fold(text)) }

func dayAndMonth(day, month string) string {
	return day + `(st|nd|rd|th)?( of)? (` + month + `)[\p{L}\p{M}]*|(` + month + `) ` + day + `(st|nd|rd|th)?`
}

func datePattern(date string) string {
	d, err := time.Parse(time.DateOnly, date)
	if err != nil {
		return ""
	}
	return date + "|" + dayAndMonth("0?"+strconv.Itoa(d.Day()), months[d.Month()-1])
}

func literal(s string) string {
	fields := strings.Fields(s)
	for i, f := range fields {
		fields[i] = regexp.QuoteMeta(f)
	}
	return strings.Join(fields, `\s*`)
}

func find(s, pattern string) [][]int {
	return slices.DeleteFunc(regexp.MustCompile(`(?i)(?:`+pattern+`)`).FindAllStringIndex(s, -1), func(m []int) bool {
		before, n := utf8.DecodeLastRuneInString(s[:m[0]])
		after, k := utf8.DecodeRuneInString(s[m[1]:])
		word := func(r rune) bool { return unicode.IsLetter(r) || unicode.IsMark(r) || unicode.IsDigit(r) }
		if n > 0 && word(before) || k > 0 && word(after) {
			return true
		}
		joined := func(r rune) bool { return strings.ContainsRune(".,/-–:", r) }
		if n > 0 && joined(before) {
			if d, _ := utf8.DecodeLastRuneInString(s[:m[0]-n]); unicode.IsDigit(d) {
				return true
			}
		}
		if k > 0 && joined(after) {
			if d, _ := utf8.DecodeRuneInString(s[m[1]+k:]); unicode.IsDigit(d) || after == '/' {
				return true
			}
		}
		return false
	})
}

func mask(s, pattern, with string) string {
	matches := find(s, pattern)
	for i := len(matches) - 1; i >= 0; i-- {
		s = s[:matches[i][0]] + with + s[matches[i][1]:]
	}
	return s
}

func maskMedicines(s string, all []Medicine) string {
	var meds []Medicine
	for _, m := range all {
		m = Medicine{strings.TrimSpace(fold(m.Name)), strings.TrimSpace(fold(m.Dosage)), strings.TrimSpace(fold(m.Frequency))}
		if utf8.RuneCountInString(m.Name) >= 2 && len(find(s, literal(m.Name))) > 0 {
			meds = append(meds, m)
		}
	}
	slices.SortStableFunc(meds, func(a, b Medicine) int { return len(b.Name) - len(a.Name) })
	const gap = `[\s,:;()–—-]{0,4}`
	for _, m := range meds {
		if m.Dosage != "" {
			if m.Frequency != "" {
				s = mask(s, literal(m.Name)+gap+literal(m.Dosage)+gap+literal(m.Frequency), dosed)
			}
			s = mask(s, literal(m.Name)+gap+literal(m.Dosage), dosed)
		}
		if m.Frequency != "" {
			s = mask(s, literal(m.Name)+gap+literal(m.Frequency), dosed)
		}
		s = mask(s, literal(m.Name), named)
	}
	if len(meds) == 1 {
		for _, term := range []string{meds[0].Dosage, meds[0].Frequency} {
			if term != "" {
				s = mask(s, literal(term), " ")
			}
		}
	}
	return s
}

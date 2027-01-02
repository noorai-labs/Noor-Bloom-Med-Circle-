import type { AudioSource } from "expo-audio";
import type { VoiceLanguage } from "../voice-types";

// Bloom saying hello in each voice, recorded from real calls.
// shortcut: "default" is the default voice of 1 Jan 2027, record it again when the published default changes.
export const VOICE_SAMPLES: Record<
  VoiceLanguage,
  Record<string, AudioSource | undefined>
> = {
  "en-IN": {
    default: require("../../assets/voices/en-IN/default.m4a"),
    aditya: require("../../assets/voices/en-IN/aditya.m4a"),
    simran: require("../../assets/voices/en-IN/simran.m4a"),
    aparna: require("../../assets/voices/en-IN/aparna.m4a"),
    shubh: require("../../assets/voices/en-IN/shubh.m4a"),
    dev: require("../../assets/voices/en-IN/dev.m4a"),
  },
  "hi-IN": {
    default: require("../../assets/voices/hi-IN/default.m4a"),
    aparna: require("../../assets/voices/hi-IN/aparna.m4a"),
    ritu: require("../../assets/voices/hi-IN/ritu.m4a"),
    aditya: require("../../assets/voices/hi-IN/aditya.m4a"),
    shubh: require("../../assets/voices/hi-IN/shubh.m4a"),
  },
  "te-IN": {
    default: require("../../assets/voices/te-IN/default.m4a"),
    aditya: require("../../assets/voices/te-IN/aditya.m4a"),
    kavitha: require("../../assets/voices/te-IN/kavitha.m4a"),
    pooja: require("../../assets/voices/te-IN/pooja.m4a"),
    tarun: require("../../assets/voices/te-IN/tarun.m4a"),
    srinath: require("../../assets/voices/te-IN/srinath.m4a"),
  },
  "kn-IN": {
    default: require("../../assets/voices/kn-IN/default.m4a"),
    aditya: require("../../assets/voices/kn-IN/aditya.m4a"),
    chaitra: require("../../assets/voices/kn-IN/chaitra.m4a"),
    sahana: require("../../assets/voices/kn-IN/sahana.m4a"),
    chetan: require("../../assets/voices/kn-IN/chetan.m4a"),
    darshan: require("../../assets/voices/kn-IN/darshan.m4a"),
  },
  "ta-IN": {
    default: require("../../assets/voices/ta-IN/default.m4a"),
    aditya: require("../../assets/voices/ta-IN/aditya.m4a"),
    simran: require("../../assets/voices/ta-IN/simran.m4a"),
    nila: require("../../assets/voices/ta-IN/nila.m4a"),
    arun: require("../../assets/voices/ta-IN/arun.m4a"),
    gokul: require("../../assets/voices/ta-IN/gokul.m4a"),
  },
};

/** How loud each sample is, one digit (0-9) per SAMPLE_STEP seconds; moves Bloom's mouth. */
export const SAMPLE_STEP = 0.08;
export const SAMPLE_LEVELS: Record<
  VoiceLanguage,
  Record<string, string | undefined>
> = {
  "en-IN": {
    default: "089661003976768710068565438457520",
    aditya: "06521000069984441000076788741210",
    simran: "0873200297677620007568461940",
    aparna: "02765531037787498530018369946417520",
    shubh: "28997369877510002969983600",
    dev: "0995100088543752100493554534410",
  },
  "hi-IN": {
    default: "267700645966654204899945200365765567242657937534177600",
    aparna: "2778058375899775485765245165888437325950",
    ritu: "279703448798647302949655743479575460506960",
    aditya: "1587502100496379942000757540001995356787453312210",
    shubh: "2696095200297697434779844475423304300",
  },
  "te-IN": {
    default: "27740675520099865987640005468640047487735577367667630",
    aditya: "179823632000039973551000185620029472587277744543220",
    kavitha: "1598038677856657650004628962004947566267794776779600",
    pooja: "15670497535543486442000083955448968855349667444300",
    tarun: "16729975103663379631004666640003949792777566643210",
    srinath: "137169520003666598300005095400004358794436415443310",
  },
  "kn-IN": {
    default: "267406955104988559632486667746646066778554300",
    aditya: "1599135320057896226732100087610038886855566564210",
    chaitra: "178069730046653596000797300576747544455544320",
    sahana: "28927952027875498500095200566495266543410",
    chetan: "1793176740015878538854100049881005978766557675320",
    darshan: "13400444100587643895300069545456655599886630",
  },
  "ta-IN": {
    default: "188606520698889875100397772047863770797777640",
    aditya: "0695162100388422784100009953100399846559744310",
    simran: "2896275000699789840000877520006983732644556620",
    nila: "17919620000576458630000987640176557367565320",
    arun: "057374300166643169641000875951002796593687776200",
    gokul: "066022000488400149820000767310019897056461867443210",
  },
};

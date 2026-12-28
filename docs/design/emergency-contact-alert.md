# Emergency contact alert (phase 2, not built)

Status: on hold until there is an account with an SMS and calling provider. Decided on 28 December 2026.

## What it does

During a Bloom Voice call, the caller says it is urgent and asks Bloom to contact their emergency contact. Bloom's server then sends that person an SMS and calls them with a recorded message. The caller taps nothing. Bloom says what it did and what to do next, starting with calling 112.

## Decided

- The server sends the SMS and places the call. A phone app cannot do both without a tap: iOS asks before every call, [expo-sms](https://docs.expo.dev/versions/v58.0.0/sdk/sms/) only opens the messages app, and Google Play must approve [direct SMS sending](https://support.google.com/googleplay/android-developer/answer/10208820).
- It starts from the voice agent.

## Today

- `profile.contact` is free text. It can hold a name, or a number without a country code.
- The voice worker opens the SOS screen for emergencies. `voice/worker/internal/safety/input.go` deliberately ignores the words "emergency contact", so this request triggers nothing by itself.
- The SOS screen says MedBloom cannot notify emergency contacts. Change that text only when this feature works.

## To build

1. **Contact:** save a name and a checked phone number, and confirm the contact agreed to be reached.
2. **Voice worker:** recognise the request in all five languages with fixed rules, not only the model. Speak fixed, approved lines.
3. **Cloudflare Worker:** one endpoint for the voice worker. It reads the number from the patient's own profile and never accepts one from the call or the model. Send once per emergency, limit repeats, and log the result without message text or phone numbers.
4. **Provider:** one adapter, keys as Worker secrets, and a test mode that sends nothing.
5. **Honesty:** say "sent" only after the provider accepts the message. If it fails, say so and repeat 112.

## Open questions

- Provider, and DLT registration. [Twilio's domestic route in India](https://www.twilio.com/en-us/guidelines/in/sms) requires it.
- What the SMS says, and whether it includes location or any health detail. Default: neither.
- How to cancel a false alarm.
- Whether typing an emergency in chat should also open voice.
- A doctor must approve the spoken steps, and native speakers must check them.

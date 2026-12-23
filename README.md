# NetMed Reminder

A mobile app for Android and iOS. Scan a doctor's prescription, check what was read, and get reminders for medicines, lab tests and follow-up visits.

- `mobile/`: the app, built with Expo (React Native).
- `backend/`: the API, built with Node.js, Fastify and PostgreSQL.

The app never holds the Claude, Azure or Twilio keys. Only the API uses them.

## How it works

1. The user logs in with a mobile number and an SMS code (Twilio Verify).
2. The app sends photos or a PDF to the API, which stores them in a private Azure Blob Storage container.
3. Claude reads the pages and returns patient details, weight, symptoms, diagnosis, treatment, medicines, lab tests and follow-up visits.
4. The user compares the result with the paper, corrects it and confirms. Unclear items must be ticked off one by one. **No reminder is set before this step.**
5. The phone schedules the reminders itself, so they also work offline.

When the prescription gives only a time of day, these times are used. The user can change them, and the defaults are in `backend/src/plan.ts`.

| Written | Time |
|---|---|
| Early morning | 06:30 |
| Morning | 08:00 |
| Midday | 13:00 |
| Afternoon | 16:00 |
| Evening | 18:00 |
| Night | 20:30 |
| Bedtime | 22:00 |

Lab tests and visits give a reminder at 18:00 the evening before, and another on the day: 2 hours ahead, or at 09:00 if no time is set.

## Run it on your computer

You need Node.js 22.13 or later, Docker, and a Claude API key from https://platform.claude.com.

```bash
cd backend
npm install
cp .env.example .env      # set JWT_SECRET and ANTHROPIC_API_KEY
docker compose up -d      # PostgreSQL and a local Azure Blob Storage emulator
npm run dev
```

With `OTP_PROVIDER=dev` no SMS is sent, and the login code is `123456`.

```bash
cd mobile
npm install
cp .env.example .env      # set EXPO_PUBLIC_API_URL to your computer's network address
npx eas-cli@latest build --profile development --platform android   # or ios
npx expo start
```

The development build is installed on the phone once. After that, `npx expo start` is enough. An iPhone build needs an Apple Developer account.

## Tests

```bash
cd backend && npm test    # needs PostgreSQL from docker compose
cd mobile && npm test
```

The tests use stand-ins for Claude and SMS, so they cost nothing. They do not measure how well real prescriptions are read.

## Put it online

1. **Database:** create an Azure Database for PostgreSQL. Set `DATABASE_URL` and `DATABASE_SSL=true`. Tables are created when the API starts.
2. **Storage:** create a storage account. Either set `AZURE_STORAGE_CONNECTION_STRING`, or set `AZURE_STORAGE_ACCOUNT_URL` and give the API's managed identity the *Storage Blob Data Contributor* role.
3. **SMS:** create a Twilio Verify service, set `OTP_PROVIDER=twilio` and the three `TWILIO_` values, and list your countries in `ALLOWED_DIAL_CODES` to prevent SMS fraud. The example allows India and the US.
   - US: Verify needs no A2P 10DLC registration when it sends from [Twilio's own pool of numbers](https://www.twilio.com/en-us/blog/migrate-programmable-messaging-to-verify).
   - India: Twilio's international route needs no registration. Sending under your own sender name needs [DLT registration of your company](https://www.twilio.com/en-us/guidelines/in/sms), and Twilio then takes about 10 business days. Confirm with Twilio which route your Verify service uses.
4. **API:** build `backend/Dockerfile` and run it on Azure App Service or Container Apps, with `NODE_ENV=production` and `TRUST_PROXY=true`. Run one instance: request limits and scans in progress are kept in memory.
5. **App:** set `EXPO_PUBLIC_API_URL` to the https address of the API, then run `npx eas-cli@latest build --profile production --platform all`. The app id is `com.netmedreminder.app` in `mobile/app.json`. It can't be changed after the first store release.

## Before real patients use it

- Test it with a varied set of real prescriptions, with permission, and compare every medicine, dose and time with the paper.
- Prescriptions are sensitive health data. Check the privacy law where you operate, publish a privacy policy, and complete the health data forms of both app stores.
- The default model, `claude-opus-5-6`, needs 30-day data retention at Anthropic. If a safety check wrongly declines a prescription, the API retries it on another Claude model. Both are set in `backend/src/extract.ts` and `CLAUDE_MODEL`.
- iOS holds at most 64 waiting reminders per app. For long courses, the last one asks the user to open the app, which sets the next batch.

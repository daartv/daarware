This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Google Drive backup

All data lives in the browser (IndexedDB). The optional Drive backup keeps a copy in the user's own Google Drive as a single file, `daarware-backup.json`, and updates it a few seconds after any change. Drive keeps earlier versions of the file for 30 days.

How it works:

- `/api/google/*` runs the Google sign-in (authorization code flow with PKCE) and keeps the refresh token in an encrypted, HTTP-only cookie. There is no database.
- The browser asks the server for a short-lived access token and then talks to Google Drive directly. Workout data never passes through the server.
- The app asks for the `drive.file` scope only, so it can see the backup file it created and nothing else in the Drive.
- A backup never silently replaces a Drive backup that this device has not seen (a new device, or one changed from another device). It pauses and asks in Settings instead.

One-time setup in the [Google Cloud console](https://console.cloud.google.com/):

1. Create a project, then enable the **Google Drive API** (APIs & Services > Library).
2. Open **Google Auth Platform** and fill in the app name and support email. Choose **External** as the audience.
3. Under **Audience**, publish the app to **In production**. While the status is **Testing**, Google ends the connection after 7 days and only listed test users can sign in.
4. Under **Clients**, create an OAuth client of type **Web application** with these authorized redirect URIs:
   - `http://localhost:3000/api/google/auth/callback`
   - `https://<your-domain>/api/google/auth/callback`
5. Copy the client ID and client secret into `.env.local` (see `.env.example`), and into the environment variables of the host you deploy to. Restart or redeploy.

Then open Settings in the app and tap **Connect Google Drive**. On a second device, connect the same Google account and choose **Restore From Drive**.

This is a backup, not a sync: two devices that both log workouts will not be merged.

## Google Health export

Optional, and connected separately from Drive backup in Settings. Each finished workout is added to the user's Google Health account as a strength training session with its real start and end time. Google Health has no fields for sets and reps, so they go into the session's notes.

- The app asks for the write-only `googlehealth.activity_and_fitness.writeonly` scope: it can add workouts and remove the ones it added, and cannot read any health data.
- New workouts are added a moment after they are saved. Workouts from before Health was connected are only added when the user taps the button for them.
- A workout is only exported when the app recorded its start and end (it was logged live, on the day). Workouts entered afterwards for another day are skipped.
- Deleting an exported workout in the app removes it from Google Health too.
- The Google account must already be set up in the Google Health mobile app. Settings says so if it is not.

Extra setup on top of the Drive steps, in the same Google Cloud project:

1. Enable the **Google Health API** (APIs & Services > Library).
2. Under **Google Auth Platform > Data Access**, add the scope `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly`.

Google limits an unverified app to 100 users for health scopes and may show an "unverified app" screen at sign-in. That is fine for personal use.

Drive and Health share one Google sign-in, so **Disconnect Google** in Settings turns both off.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

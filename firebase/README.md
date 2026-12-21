# Firebase function: live member updates on the dashboard

`stampMemberChange` sets `users/{uid}.dashboardUpdatedAt` on every write that
changes a field the dashboard shows — from the member app, scripts or the
Firebase console — so the dashboard shows it on the next page load.

## Deploy (once)
Needs the Firebase project on the **Blaze (pay-as-you-go)** plan.

```
cd firebase/functions && npm install && cd ..
npx firebase-tools login
npx firebase-tools deploy --only functions --project <FIREBASE_PROJECT_ID>
```

Set the region in `functions/index.js` (`asia-south1` by default) to the
Firestore database's location (Firebase console → Firestore → location).

## After changing the dashboard's field list
`node sync-fields.mjs`, then deploy again.

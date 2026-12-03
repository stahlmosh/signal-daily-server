# Extras: source check, backup, phone push

## 1. Check which news sources really work
On your own computer (normal internet), in this folder:
```
npm install
npm run check
```
It tests every source and writes `source-report.txt`. Send that file to whoever is fixing the app. Run it on the PC first, then you can also read More > Source health in the app after the server has run a day.

## 2. Keep data after restarts (free hosts wipe the disk)
1. On GitHub create a new **private** repository named `signal-daily-backup`. Tick "Add a README" so it is not empty.
2. GitHub > your profile picture > Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token.
   - Repository access: **Only select repositories** > `signal-daily-backup`.
   - Permissions > Repository permissions > **Contents: Read and write**.
   - Pick the longest expiry. Copy the token.
3. In Render > your service > Environment add:
   - `BACKUP_GITHUB_TOKEN` = the token
   - `BACKUP_GITHUB_REPO` = `yourgithubname/signal-daily-backup`
4. Save. The app's More screen shows "Backup to GitHub: On". The server saves the feed, digests, registered phones and your calendar entries to the `backup` folder after each refresh, and restores them when it starts.
When the token expires, More shows the backup error. Make a new token and replace the value.

## 3. Real push alerts with the headlines
1. Go to console.firebase.google.com, sign in with Google, **Create a project**. Name it anything, turn Google Analytics off.
2. On the project home click the **Android** icon. Package name: `app.signaldaily.news`. Click Register app, then **Download google-services.json**. Skip the remaining steps.
3. In your **Android repo** on GitHub open the `android/app` folder > Add file > Upload files > upload `google-services.json` > Commit. (The repo should be private.)
4. Back in Firebase: the gear icon > **Project settings** > **Service accounts** > **Generate new private key**. A JSON file downloads.
5. In Render > Environment add `FIREBASE_SERVICE_ACCOUNT` and paste the **entire contents** of that JSON file as the value. Save.
6. Run the Android build again (Actions > Build Android APK > Run workflow), download and install the new APK over the old one.
7. In the app open More, turn on **Notify me** and allow notifications. More should now show "Phone push alerts: On, 1 phone registered".
8. Test: Top 5 tab > **Build and send now**. A notification with the headlines should arrive, even with the app closed. After that it arrives by itself at 7:00 and 19:00.
If it says 0 phones, open the app once more with the server awake. If the APK build fails after adding the file, send the red error lines.

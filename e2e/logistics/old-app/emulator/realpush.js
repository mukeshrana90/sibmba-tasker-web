// node realpush.js <fcm token> — sends the backend's "old app blocked" push (appVersionPush.js payload) for real
const admin = require("/home/server/Desktop/Projects/SibmbaTasker/sibmba-tasker-backend/node_modules/firebase-admin");
admin.initializeApp({ credential: admin.credential.cert(require("/home/server/Desktop/Projects/SibmbaTasker/sibmba-tasker-backend/simba.json")) });
admin.messaging().send({
  token: process.argv[2],
  notification: { title: "Update required", body: "A new version of Simba Tasker is required. Please update the app to keep using it." },
  data: { type: "APP_UPDATE", reason: "UPDATE_REQUIRED", store_url: "https://play.google.com/store/apps/details?id=com.simbatasker.app" },
}).then((r) => { console.log("sent", r); process.exit(0); }).catch((e) => { console.log("ERR", e.message); process.exit(1); });

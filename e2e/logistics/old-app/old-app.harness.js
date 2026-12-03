/* Old shipped mobile app (sibmba-tasker-mobile-app @ feature/logistic_flow) against the API.
 *
 * Uses the app's REAL code, read-only:
 *   services/api.js (Tasker axios), src/Logistics/shared/http.js (logistics axios),
 *   src/reduxTool/thunks/*, src/reduxTool/store/MyStore.js, src/Logistics/shared/{apiResult,
 *   moduleContext,account}.js.
 * Screen code (React components) can't run in Node, so each driver below repeats, line for line,
 * what the screen does with the thunk result. The source line is cited above each driver.
 *
 * Input  (OLD_APP_IN json):  { api, ua, accounts: { customer|provider|corporate|owner:
 *                              { email, password, token, device_token } }, only?: [driver] }
 * Output (OLD_APP_OUT json): { [driver]: { toasts[], signedIn, renderCrash, swallowed, reply, storage } } */
const fs = require("fs");
const path = require("path");

const MOBILE = process.env.OLD_APP_DIR || path.resolve(__dirname, "../../../../sibmba-tasker-mobile-app");
const app = (p) => require(path.join(MOBILE, p));

const IN = JSON.parse(fs.readFileSync(process.env.OLD_APP_IN, "utf8"));
const OUT = process.env.OLD_APP_OUT;

const AsyncStorage = require("@react-native-async-storage/async-storage");
const api = app("services/api.js").default;
const http = app("src/Logistics/shared/http.js").default;
const store = app("src/reduxTool/store/MyStore.js").default;
const T = app("src/reduxTool/thunks/thunk.js");
const A = app("src/reduxTool/thunks/authThunk.js");
const LT = app("src/reduxTool/thunks/logisticsThunk.js");
const { isOk } = app("src/Logistics/shared/apiResult.js");
const { errorCodeOf } = app("src/Logistics/shared/account.js");
const ctx = app("src/Logistics/shared/moduleContext.js");

// Point the shipped instances at the test API and give them the phone's HTTP client name.
// Old builds add NO other header (no X-Version-Control, no X-App-Platform, no ?app_version).
for (const inst of [api, http]) {
  inst.defaults.baseURL = IN.api;
  inst.defaults.headers.common["User-Agent"] = IN.ua;
}

const dispatch = store.dispatch;
const results = {};

function brief(p) {
  if (p === undefined) return { undefined: true };
  if (p === null || typeof p !== "object") return { value: p };
  const d = p.data;
  return {
    success: p.success,
    status_code: p.status_code,
    message: p.message,
    code: (d && !Array.isArray(d) && typeof d === "object" ? d.code : undefined) || p.code,
    reason: (d && !Array.isArray(d) && typeof d === "object" ? d.reason : undefined) || p.reason,
    store_url: (d && !Array.isArray(d) && typeof d === "object" ? d.store_url : undefined) || p.store_url,
    dataType: Array.isArray(d) ? "array" : d === null ? "null" : typeof d,
  };
}

async function asUser(acc, role) {
  await AsyncStorage.clear();
  if (acc && acc.token) {
    await AsyncStorage.setItem("token", acc.token);
    await AsyncStorage.setItem("role", String(role));
    await AsyncStorage.setItem("is_completeProfile", "1");
  }
}

async function storageDump() {
  const keys = await AsyncStorage.getAllKeys();
  const out = {};
  for (const k of keys) out[k] = await AsyncStorage.getItem(k);
  return out;
}

/** Runs one driver. `toast` collects Toast.show text; a throw outside the screen's own try/catch
 *  is a render-time crash (red screen in debug, app closes in a release build). */
async function drive(name, fn) {
  if (IN.only && !IN.only.includes(name)) return;
  const r = { toasts: [], signedIn: false, renderCrash: null, swallowed: null, reply: null };
  const toast = (t) => r.toasts.push(t === undefined ? "(undefined)" : String(t));
  try {
    await fn(r, toast);
  } catch (e) {
    r.renderCrash = `${e.name}: ${e.message}`;
  }
  r.storage = await storageDump();
  results[name] = r;
}

const acc = IN.accounts || {};

describe("old app vs API", () => {
  jest.setTimeout(120000);

  test("drivers", async () => {
    /* commonScreen/login/index.js:543-590 — customer email login */
    await drive("customerLogin", async (r, toast) => {
      await asUser(null);
      try {
        const result = await dispatch(A.login({ phone_number: "", country_code: "", device_token: acc.customer.device_token || "abc", device_type: "", device_model: "android", email: acc.customer.email, role: "1", password: acc.customer.password }));
        r.reply = brief(result?.payload);
        if (result?.payload?.status_code == 200) {
          const token = result?.payload?.data.token.toString();
          await AsyncStorage.setItem("token", token);
          r.signedIn = true;
          toast(result?.payload.message);
        } else if (result?.payload?.status_code == 400) {
          toast(result?.payload.message);
        }
      } catch (e) {
        r.swallowed = e.message;
        toast("Something went wrong");
      }
    });

    /* commonScreen/login/index.js:631-680 — service provider email login (role 2) */
    await drive("providerLogin", async (r, toast) => {
      await asUser(null);
      try {
        const result = await dispatch(A.serviceLogin({ phone_number: "", country_code: "", device_token: acc.provider.device_token || "abc", device_type: "", device_model: "android", email: acc.provider.email, role: "2", password: acc.provider.password }));
        r.reply = brief(result?.payload);
        if (result?.payload.status_code == 200) {
          const token = result?.payload?.data?.token?.toString();
          if (!token) {
            toast(result?.payload?.message || "Unable to sign in with this account");
            return;
          }
          await AsyncStorage.setItem("token", token);
          r.signedIn = true;
          toast(result?.payload.message);
        } else if (result?.payload.status_code == 400) {
          toast(result?.payload.message);
        }
      } catch (e) {
        r.swallowed = e.message;
        toast("Something went wrong");
      }
    });

    /* commonScreen/login/index.js:686-740 — corporate email login (role 3, service auth) */
    await drive("corporateLogin", async (r, toast) => {
      await asUser(null);
      try {
        const result = await dispatch(A.serviceLogin({ phone_number: "", country_code: "", device_token: acc.corporate.device_token || "abc", device_type: "", device_model: "android", email: acc.corporate.email, role: 3, password: acc.corporate.password }));
        r.reply = brief(result?.payload);
        if (result?.payload.status_code == 200) {
          const token = result?.payload?.data?.token?.toString();
          if (!token) {
            toast(result?.payload?.message || "Unable to sign in with this account");
            return;
          }
          await AsyncStorage.setItem("token", token);
          r.signedIn = true;
          toast(result?.payload.message);
        } else if (result?.payload.status_code == 400) {
          toast(result?.payload.message);
        }
      } catch (e) {
        r.swallowed = e.message;
        toast("Something went wrong");
      }
    });

    /* commonScreen/login/index.js:213-311 — Google / Apple sign-in, provider side */
    await drive("socialLogin", async (r, toast) => {
      await asUser(null);
      try {
        const result = await dispatch(A.socialLoginservice({ social_token: "old-app-e2e-not-a-real-google-token", social_platform: "1", role: "2", type: "1", device_token: "abc", device_type: "2" }));
        r.reply = brief(result?.payload);
        if (result?.payload) {
          if (result?.payload.status_code == 200 && result?.payload?.data?.token) {
            r.signedIn = true;
            toast(result?.payload.message);
          } else if (result?.payload.status_code == 200) {
            toast(result?.payload?.message || "Unable to sign in with this account");
          } else {
            toast(result?.payload.message || "Unable to sign in with this account");
          }
        } else {
          toast("Something went wrong");
        }
      } catch (e) {
        r.swallowed = e.message;
        toast("Something went wrong");
      }
    });

    /* commonScreen/login/index.js:440-490 — role 4 (owner / operator) login */
    await drive("logisticsLogin", async (r, toast) => {
      await asUser(null);
      try {
        const result = await dispatch(LT.logisticsLogin({ email: acc.owner.email, password: acc.owner.password, role: 4, device_token: acc.owner.device_token || "abc", device_type: "2", device_model: "android" }));
        r.reply = brief(result?.payload);
        const data = result?.payload?.data;
        if (isOk(result?.payload) && data?.token) {
          await AsyncStorage.setItem("token", data.token.toString());
          r.signedIn = true;
        } else {
          toast(result?.payload?.message || "Unable to sign in");
        }
      } catch (e) {
        r.swallowed = e.message;
        toast("Something went wrong");
      }
    });

    /* commonScreen/splash/index.js:60-135 — reopening the app while signed in (roles 1-3):
     * subscription check, then routing by the STORED role. The API can't stop this step. */
    await drive("splashReopen", async (r) => {
      await asUser(acc.customer, 1);
      try {
        const result = await dispatch(A.expiredSubscription());
        r.reply = brief(result?.payload);
      } catch (e) {
        r.swallowed = e.message;
      }
      r.signedIn = !!(await AsyncStorage.getItem("token")); // lands on BottomBar
    });

    /* Home/HomeScreen/index.js:372-384 Profile() + :336-345 corporate categories + render :443-447 */
    await drive("customerHome", async (r) => {
      await asUser(acc.customer, 1);
      let profile;
      try {
        const result = await dispatch(T.getProfileCustomer());
        r.reply = brief(result?.payload);
        profile = result?.payload?.data;
        void result?.payload.data.house_number; // setHouse(...)
        void result?.payload.data.suburbs;
      } catch (e) {
        r.swallowed = e.message;
      }
      let corpo = [];
      try {
        const result = await dispatch(T.fetchCorporateCategories({ page: 1, limit: 5 }));
        if (result?.payload?.data) corpo = result?.payload?.data;
      } catch (e) {}
      // render
      const showCorpoCat = true || corpo.length > 0;
      if (corpo?.length) corpo.slice(0, 5);
      r.signedIn = !!profile && !!profile._id && showCorpoCat;
    });

    /* Booking/Booking/index.js:50-60 fetchBookingList + render :216 listData?.filter(...) */
    await drive("customerBookingsTab", async (r) => {
      await asUser(acc.customer, 1);
      let listData = [];
      try {
        const result = await dispatch(T.Bookinglist_user(null));
        r.reply = brief(result?.payload);
        if (result?.payload) listData = result?.payload?.data;
      } catch (e) {
        r.swallowed = e.message;
      }
      // render (outside any try/catch in the component)
      listData?.filter((item) => item.status !== 4 && item.status !== 3);
    });

    /* commonScreen/Notification/index.js:28-40 + render :77 data.length > 0 */
    await drive("notificationsScreen", async (r, toast) => {
      await asUser(acc.customer, 1);
      let data = [];
      try {
        const result = await dispatch(T.notifications());
        r.reply = brief(result?.payload);
        if (result?.payload) data = result?.payload?.data;
        else toast(result?.payload?.message || "Something went wrong");
      } catch (e) {
        r.swallowed = e.message;
      }
      void (data.length > 0);
    });

    /* CustomerSide/postTask/index.js:405-420 — customer taps "Post task" */
    await drive("customerPostTask", async (r, toast) => {
      await asUser(acc.customer, 1);
      try {
        const fd = new FormData();
        fd.append("title", "Old app E2E task");
        fd.append("description", "Posted from the old-app harness");
        const result = await dispatch(T.post_tasks(fd));
        r.reply = brief(result?.payload);
        if (result?.payload) {
          toast(result?.payload?.message);
          r.signedIn = result?.payload?.status_code == 200; // task really posted
        }
      } catch (e) {
        r.swallowed = e.message;
      }
    });

    /* ServiceSide/Home/HomeScreen/index.js:87-100 ProviderProfile + :181-191 bookingListApi
     * + render :224 bookingData.filter(...) — first screen of a signed-in provider */
    await drive("providerHome", async (r) => {
      await asUser(acc.provider, 2);
      try {
        const result = await dispatch(T.getProfileProvider());
        r.reply = brief(result?.payload);
        if (result?.payload?.data?.user?.isService_add == 0) await AsyncStorage.setItem("isService_add", "");
        else await AsyncStorage.setItem("isService_add", "1");
        r.signedIn = !!result?.payload?.data?.user?._id || !!result?.payload?.data?._id;
      } catch (e) {
        r.swallowed = e.message;
      }
      let bookingData = [];
      try {
        const result = await dispatch(T.bookinglist({ status: 1 }));
        bookingData = result?.payload?.data || [];
      } catch (e) {}
      // render
      bookingData.filter((item) => item);
    });

    /* Navigator/BottomBarLogistics.js:58-76 + shared/moduleContext.js:143-158 — role 4 reopening
     * the app: a session that can't be read falls back to the customer Hub tabs. */
    await drive("logisticsShell", async (r) => {
      await asUser(acc.owner, 4);
      ctx.clearSession();
      let session = null;
      try {
        session = await ctx.ensureSession(dispatch, { force: true });
      } catch (e) {
        r.swallowed = e.message;
      }
      const result = await dispatch(LT.getLogisticsSession());
      r.reply = brief(result?.payload);
      r.code = errorCodeOf(result?.payload);
      r.signedIn = !!(session && session.role);
      r.shell = session && session.role ? (session.owner_id ? "operator tabs" : "owner tabs") : "customer Hub tabs";
    });

    /* utils/Notifications.js clickAction() — the user taps the "update" push (data.type
     * APP_UPDATE). Real logisticsNotificationTarget; the Tasker branches are repeated. */
    await drive("pushTap", async (r) => {
      await asUser(acc.customer, 1);
      const data = { type: "APP_UPDATE", reason: "UPDATE_REQUIRED", store_url: "" };
      let target;
      try {
        // notifications.js pulls the chat socket + screens in at import; stand-ins for those
        // (logisticsNotificationTarget itself doesn't use them for this type).
        const M = (p) => path.join(MOBILE, p);
        jest.doMock(M("src/Logistics/shared/chat.js"), () => ({ connectChatSocket: () => {}, ensureChatIdentity: async () => {} }));
        jest.doMock(M("utils/SocketServices.js"), () => ({ listen: () => {}, unlisten: () => {} }));
        jest.doMock(M("src/Logistics/shared/businessDocs.js"), () => ({ isBusinessDocPush: () => false }));
        jest.doMock(M("src/Logistics/shared/sos.js"), () => ({ sosViewerOf: () => null, SOS_VIEWER: {} }));
        target = app("src/Logistics/shared/notifications.js").logisticsNotificationTarget(data);
      } catch (e) {
        r.swallowed = `import: ${e.message}`;
        return;
      }
      const token = await AsyncStorage.getItem("token");
      let navigateTo = null;
      if (token) {
        if (target) navigateTo = target.name;
        else if (data?.type == "NEW_JOB") navigateTo = "TaskDetailServices";
        else if (data?.type == "QUOTATION_TASK") navigateTo = "TaskDetailServices";
        else if (data?.type == "NEW_QUOTATION") navigateTo = "YourPosts";
      } else navigateTo = "Welcome";
      r.navigateTo = navigateTo; // null = the tap just opens the app
    });

    /* Redux store after the run: does any blocked reply stay in persisted state? */
    results.store = { state: JSON.parse(JSON.stringify(store.getState())) };

    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  });
});

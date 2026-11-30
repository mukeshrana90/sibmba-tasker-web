import { useEffect, useState } from "react";
import { useDispatch } from "react-redux";
import { toast } from "react-toastify";
import LogisticsActions from "../Redux/Actions/LogisticsActions";
import CustomerActions from "../Redux/Actions/CustomerActions";
import LogisticsFaceCamera from "./LogisticsFaceCamera";
import { ImagePathCustomer } from "../utils/ImagePath";

const COPY = {
  rejected: "Simba Tasker rejected your face photo. Take a new one so you can go live.",
  pending: "Simba Tasker is checking your face photo.",
  missing: "Add your face photo so you can go live.",
};

const CHIP = {
  verified: "Verified by Simba Tasker",
  pending: "Pending Simba Tasker check",
  rejected: "Rejected",
  missing: "No photo yet",
};

/**
 * The operator's own face photo, updated only with a live selfie.
 * 27 Nov 2026: for an operator the face photo IS the profile photo (one photo).
 *  - place="dashboard" (operator home): only while something is needed — missing, pending
 *    or rejected. Once verified it's hidden so it doesn't sit in the work flow.
 *  - place="profile" (Edit profile): always shown, with the photo, its check and the
 *    "Update with a selfie" button (replaces the gallery profile-picture picker).
 */
export default function LogisticsOperatorFaceCard({ place = "dashboard" }) {
  const dispatch = useDispatch();
  const [face, setFace] = useState(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState("");

  useEffect(() => {
    let alive = true;
    dispatch(LogisticsActions.getMe()).then((res) => {
      if (alive) setFace(res?.payload?.data?.user?.operator_face || res?.payload?.data?.operator_face || null);
    });
    return () => {
      alive = false;
    };
  }, [dispatch]);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  if (!face) return null;
  const status = face.status || "missing";
  const verified = status === "verified";
  const profile = place === "profile";
  if (!profile && verified) return null;

  const onCapture = async (file) => {
    const fd = new FormData();
    fd.append("face_photo", file);
    setSaving(true);
    const res = await dispatch(LogisticsActions.updateMyFacePhoto(fd));
    setSaving(false);
    if (res?.payload?.success) {
      toast.success("Saved — Simba Tasker will check your photo");
      const url = res?.payload?.data?.face_photo?.url;
      setFace({ ...face, status: "pending", reason: "", ...(url ? { url } : {}) });
      setPreview(URL.createObjectURL(file));
      // header / sidebar avatar show the new photo (it is also the profile photo)
      dispatch(CustomerActions.getProfile());
    } else {
      toast.error(res?.payload?.message || "Could not save your photo");
    }
  };

  const camera = <LogisticsFaceCamera show={open} onHide={() => setOpen(false)} onCapture={onCapture} title="Take a selfie" />;

  if (profile) {
    const src = preview || (face.url ? ImagePathCustomer(face.url) : "");
    return (
      <section className={`log-op-face-profile log-op-face-profile--${status}`} data-testid="operator-face-profile" data-status={status}>
        <div className="log-op-face-profile__photo">
          {src ? <img src={src} alt="Your face photo" /> : <span className="log-op-face-profile__empty" aria-hidden="true">👤</span>}
          {verified ? (
            <span className="log-op-face-profile__tick" aria-hidden="true">
              ✓
            </span>
          ) : null}
        </div>
        <div className="log-op-face-profile__body">
          <div className="log-op-face-profile__head">
            <h3 className="log-op-face-profile__title">Profile photo</h3>
            <span className={`log-op-face-profile__chip log-op-face-profile__chip--${status}`} data-testid="operator-face-status">
              <span className="log-op-face-profile__dot" aria-hidden="true" />
              {CHIP[status] || CHIP.missing}
            </span>
          </div>
          {face.reason && status === "rejected" ? <p className="log-op-face-profile__reason">Reason: {face.reason}.</p> : null}
          <p className="log-op-face-profile__hint">
            This photo is your profile photo and the face Simba Tasker checks. Take it with the camera — a new one is
            checked again before you can go live.
          </p>
          <button
            type="button"
            className="log-op-face-profile__btn"
            onClick={() => setOpen(true)}
            disabled={saving}
            data-testid="operator-face-update"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M9 3 7.2 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9Zm3 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"
              />
            </svg>
            {saving ? "Saving…" : "Update with a selfie"}
          </button>
        </div>
        {camera}
      </section>
    );
  }

  return (
    <section
      className={`log-callout ${status === "rejected" ? "log-callout--danger" : "log-callout--warn"}`}
      data-testid="operator-face-card"
      data-status={status}
    >
      <p>
        <strong>{COPY[status] || COPY.missing}</strong>
        {face.reason ? ` Reason: ${face.reason}.` : ""}
      </p>
      {status === "pending" ? null : (
        <button
          type="button"
          className="logistics-cta logistics-cta--ghost"
          onClick={() => setOpen(true)}
          disabled={saving}
          data-testid="operator-face-update"
        >
          {saving ? "Saving…" : "Take a selfie"}
        </button>
      )}
      {camera}
    </section>
  );
}

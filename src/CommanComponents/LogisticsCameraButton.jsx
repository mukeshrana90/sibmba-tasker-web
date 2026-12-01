import { useState } from "react";
import LogisticsFaceCamera from "./LogisticsFaceCamera";
import "../Assets/css/logistics-face-camera.css";
import { maxPhotoSide } from "../utils/shrinkImage";

/** Phones and tablets with a camera the page can open itself. */
export function canUsePageCamera() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (!navigator.mediaDevices?.getUserMedia) return false;
  if (window.isSecureContext === false) return false;
  try {
    return window.matchMedia?.("(pointer: coarse)")?.matches === true;
  } catch {
    return false;
  }
}

const CameraIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
    <circle cx="12" cy="14" r="3.5" />
  </svg>
);

/**
 * "Take photo" with the camera inside the page (30 Nov 2026 memory fix).
 * Opening the phone's camera app from a file input can make Android close the
 * page (WhatsApp / low memory); this keeps the page open. Shown on touch
 * devices only, next to the normal upload / gallery picker.
 */
export default function LogisticsCameraButton({
  onCapture,
  label = "Take photo",
  title = "Take a photo",
  hint = "Hold the phone steady, in good light, with the whole document or item in the frame.",
  fileName = "photo.jpg",
  disabled = false,
  iconOnly = false,
  className = "",
  testId = "camera-button",
}) {
  const [open, setOpen] = useState(false);
  if (!canUsePageCamera()) return null;
  return (
    <>
      <button
        type="button"
        className={`log-camera-btn${iconOnly ? " log-camera-btn--icon" : ""}${className ? ` ${className}` : ""}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
        disabled={disabled}
        aria-label={iconOnly ? label : undefined}
        title={label}
        data-testid={testId}
      >
        <CameraIcon />
        {iconOnly ? null : <span>{label}</span>}
      </button>
      {open ? (
        <LogisticsFaceCamera
          show={open}
          onHide={() => setOpen(false)}
          onCapture={(file) => onCapture?.(file)}
          title={title}
          facingMode="environment"
          maxSide={maxPhotoSide()}
          fileName={fileName}
          hint={hint}
          previewAlt="Captured photo"
          testId="photo-camera"
        />
      ) : null}
    </>
  );
}

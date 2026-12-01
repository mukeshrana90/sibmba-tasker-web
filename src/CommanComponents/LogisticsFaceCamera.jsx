import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "react-bootstrap";
import "../Assets/css/logistics-face-camera.css";
import { markPrepared } from "../utils/shrinkImage";

const NO_CAMERA = "No camera was found on this device. Use a phone or computer with a camera, then try again.";

/** Plain-language reason for a getUserMedia failure. */
export function cameraErrorMessage(err) {
  switch (err?.name) {
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return NO_CAMERA;
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "Camera access is blocked. Allow the camera for this site in your browser settings, then try again.";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "The camera is being used by another app. Close that app, then try again.";
    default:
      return "We couldn't open the camera. Check that it's connected, then try again.";
  }
}

/**
 * Live camera capture inside the page (getUserMedia). Face photos use it with
 * no file picker, by design. 30 Nov 2026: also used for document / equipment
 * photos (facingMode "environment") — the page stays open, so Android has no
 * reason to close it for memory the way it can when the camera app opens.
 */
export default function LogisticsFaceCamera({
  show,
  onHide,
  onCapture,
  title = "Take a face photo",
  facingMode = "user",
  maxSide = 1280,
  fileName = "face-photo.jpg",
  hint = "Face the camera in good light, with your whole face in the frame.",
  previewAlt = "Captured face",
  testId = "face-camera",
}) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [phase, setPhase] = useState("starting");
  const [error, setError] = useState("");
  const [shot, setShot] = useState(null);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const start = useCallback(async () => {
    stop();
    setShot((old) => {
      if (old?.url) URL.revokeObjectURL(old.url);
      return null;
    });
    setError("");
    setPhase("starting");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This browser can't open the camera. Try Chrome or Safari on a device with a camera.");
      setPhase("error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: Math.max(1280, maxSide) } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setPhase("live");
    } catch (err) {
      setError(cameraErrorMessage(err));
      setPhase("error");
    }
  }, [stop, facingMode, maxSide]);

  useEffect(() => {
    if (show) start();
    else {
      stop();
      // Free the captured photo once the window closes
      setShot((old) => {
        if (old?.url) URL.revokeObjectURL(old.url);
        return null;
      });
    }
    return stop;
  }, [show, start, stop]);

  const capture = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        canvas.width = 0;
        canvas.height = 0;
        if (!blob) {
          setError("We couldn't take that photo. Try again.");
          setPhase("error");
          return;
        }
        stop();
        setShot({ blob, url: URL.createObjectURL(blob) });
        setPhase("captured");
      },
      "image/jpeg",
      facingMode === "user" ? 0.9 : 0.85
    );
  };

  const use = () => {
    onCapture(markPrepared(new File([shot.blob], fileName, { type: "image/jpeg" })));
    onHide();
  };

  return (
    <Modal show={show} onHide={onHide} centered dialogClassName={`log-face-camera${facingMode === "user" ? "" : " log-face-camera--rear"}`} data-testid={testId}>
      <Modal.Header closeButton>
        <Modal.Title>{title}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {phase === "error" ? (
          <div className="log-face-camera__error" role="alert" data-testid="face-camera-error">
            <p>{error}</p>
            <button type="button" className="logistics-cta logistics-cta--primary" onClick={start} data-testid="face-camera-retry">
              Try again
            </button>
          </div>
        ) : (
          <div className="log-face-camera__frame">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              hidden={phase === "captured"}
              data-testid="face-camera-video"
            />
            {shot ? <img src={shot.url} alt={previewAlt} data-testid="face-camera-preview" /> : null}
          </div>
        )}
        {phase === "live" || phase === "starting" ? (
          <p className="log-hint">{hint}</p>
        ) : null}
      </Modal.Body>
      {phase === "error" ? null : (
        <Modal.Footer>
          {phase === "captured" ? (
            <>
              <button type="button" className="logistics-cta logistics-cta--ghost" onClick={start} data-testid="face-camera-retake">
                Retake
              </button>
              <button type="button" className="logistics-cta logistics-cta--primary" onClick={use} data-testid="face-camera-use">
                Use photo
              </button>
            </>
          ) : (
            <button type="button" className="logistics-cta logistics-cta--primary" onClick={capture} disabled={phase !== "live"} data-testid="face-camera-capture">
              Take photo
            </button>
          )}
        </Modal.Footer>
      )}
    </Modal>
  );
}

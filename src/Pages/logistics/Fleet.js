import { useEffect, useMemo, useRef, useState } from "react";
import LogisticsMoneyInput from "../../CommanComponents/LogisticsMoneyInput";
import { Link, useLocation, useNavigate } from "react-router-dom";
import LogisticsPlanBanner, {
  isPlanLimitError,
} from "../../CommanComponents/LogisticsPlanBanner";
import { PLAN_BUCKET_LABEL, isPlanBucketFull } from "../../utils/logisticsPlan";
import { useDispatch } from "react-redux";
import { toast } from "react-toastify";
import LogisticsActions from "../../Redux/Actions/LogisticsActions";
import LogisticsPageShell from "../../CommanComponents/LogisticsPageShell";
import LogisticsLocationField from "../../CommanComponents/LogisticsLocationField";
import LogisticsCategoryTiles, {
  isCabCategory,
  isPlantCategory,
} from "../../CommanComponents/LogisticsCategoryTiles";
import {
  DEFAULT_CAB_CLASSES,
  useLogisticsConfig,
} from "../../CommanComponents/useLogisticsConfig";
import {
  LogisticsPickField,
  EquipmentPickerModal,
  SubtypePickerModal,
  useEquipmentPlaceholders,
} from "../../CommanComponents/LogisticsEquipmentPickers";
import {
  formatTons,
  normalizePlateInput,
  toTons,
} from "../../utils/logisticsIdentity";
import {
  TRUCK_BODY_TYPES,
} from "../../utils/logisticVehicleWeight";
import {
  parseLogisticsMoney,
  sanitizeMoneyInput,
} from "../../utils/logisticsMoney";
import "./logistics.css";
import {
  LogisticsGridSkeleton,
} from "../../CommanComponents/LogisticsSkeleton";
import LogisticsDateInput from "../../CommanComponents/LogisticsDateInput";
import { operatorDocNeedsExpiry,
  ASSET_COMPLIANCE_TYPES,
  REMINDER_HINT,
  docRuleHint,
  tomorrowYmd,
} from "../../utils/docExpiry";
import { MIN_ASSET_PHOTOS, ownerBodyTypeLabel, unitStatusChip } from "../../utils/ownerUnitStatus";
import { focusField } from "../../utils/focusField";
import { checkInviteEmail } from "../../utils/emailCheck";
import { DOC_ACCEPT, PHOTO_ACCEPT, pickFiles } from "../../utils/uploadLimits";
import LogisticsCameraButton from "../../CommanComponents/LogisticsCameraButton";
import InAppBrowserNotice from "../../CommanComponents/InAppBrowserNotice";
import LogisticsUnitSavedPanel from "../../CommanComponents/LogisticsUnitSavedPanel";
import { revokeUrls, useFormDraft } from "../../utils/draftFiles";
import LogisticsAddLock, { ADD_LOCKED_TITLE, useAddLocked } from "../../CommanComponents/LogisticsAddLock";
import {
  UnitOperateControl,
  WhoOperatesField,
  useOwnerOperator,
} from "../../CommanComponents/LogisticsOwnerOperator";
import LogisticsUnitOperatorStep, { emptyUnitOperator } from "../../CommanComponents/LogisticsUnitOperatorStep";
import { refreshLogisticsAccount } from "../../CommanComponents/LogisticsAccountBanner";

// Required documents first: a truck can't be added without the Road licence (ZINARA)
const LOGISTIC_DOCS = [
  { id: "rego", label: "Road licence (ZINARA)", hint: "Road papers", required: true },
  { id: "roadworthy", label: "Roadworthy / fitness", hint: "Optional" },
  { id: "ownership", label: "Ownership papers", hint: "Proof you own this truck" },
  { id: "insurance", label: "Insurance", hint: "Current cover" },
];

// Cab (passenger taxi) documents
const CAB_DOCS = [
  { id: "ownership", label: "Ownership papers", hint: "Proof you own this cab" },
  { id: "insurance", label: "Insurance", hint: "Passenger cover" },
  { id: "rego", label: "Road licence (ZINARA)", hint: "Road papers" },
  { id: "taxi_permit", label: "Taxi / PSV permit", hint: "Permit to carry passengers" },
];

const PLANT_DOCS = [
  { id: "ownership", label: "Ownership / proof of purchase", hint: "Invoice or title" },
  { id: "insurance", label: "Insurance", hint: "Current cover" },
  { id: "pollution", label: "Road / pollution", hint: "Where required" },
  { id: "vin_photo", label: "VIN / chassis plate photo", hint: "Tap to upload" },
];

const emptyForm = () => ({
  category: "logistic",
  name: "",
  cab_class: "car",
  seats: "4",
  vehicle_type: "regular",
  capacity_value: "",
  capacity_unit: "tons",
  make: "",
  model: "",
  year: "",
  registration: "",
  chassis_number: "",
  vin: "",
  carriage_length_ft: "",
  carriage_width_ft: "",
  carriage_height_ft: "",
  needs_operator: "yes",
  operators_needed: "1",
  // v2.7.66: self | invite (new operator here) | existing | later
  operated_by: "self",
  op: emptyUnitOperator(),
  // No default machine — the owner must pick (placeholders only suggest)
  equipment: "",
  subtype: "",
  size_class: "",
  engine_type: "Diesel",
  weight_kg: "",
  mobility: "Wheeled",
  motor_vehicle: false,
  red_plate: false,
  operating_range: "",
  // One rate per unit: amount + per hour / per day
  price: "",
  rate_unit: "day",
  location: "",
  location_coords: null,
  direct_booking_enabled: true,
  photos: [],
  docs: {},
});

function formatCapacity(capacity) {
  if (capacity?.value == null || capacity.value === "") return null;
  return `${capacity.value} ${capacity.unit || "tons"}`;
}

function assetVin(asset) {
  const hit = (asset?.capabilities || []).find((c) =>
    String(c).toLowerCase().startsWith("vin:")
  );
  return hit ? String(hit).slice(4) : "";
}

function matchesFleetFilters(asset, filters) {
  if (filters.kind === "vehicle" && asset.kind !== "vehicle") return false;
  if (filters.kind === "equipment" && asset.kind !== "equipment") return false;
  if (filters.kind === "cab" && asset.kind !== "cab") return false;

  const q = String(filters.q || "").trim().toLowerCase();
  if (!q) return true;

  const hay = [
    asset.name,
    asset.registration,
    asset.chassis_number,
    assetVin(asset),
    asset.make,
    asset.model,
    asset.year != null ? String(asset.year) : "",
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return hay.includes(q);
}

const emptyFleetFilters = () => ({ q: "", kind: "vehicle" });
// 30 Nov 2026: no draft is kept for an add form nobody has filled in yet
const FLEET_DRAFT_TEXT = ["name", "make", "model", "year", "registration", "chassis_number", "vin", "equipment", "price", "capacity_value"];
const isUntouchedFleetForm = (f) =>
  !(f?.photos || []).length &&
  !Object.values(f?.docs || {}).some((d) => d?.file) &&
  !FLEET_DRAFT_TEXT.some((k) => String(f?.[k] ?? "").trim());
const FLEET_PAGE_SIZE = 10;

function PhotoSlots({ files, onAdd, onRemove }) {
  return (
    <div className="log-field log-field--full" data-field="photos">
      <span className="log-fl">
        Photos <span className="log-req">*</span>
      </span>
      <div className="log-photo-slots">
        {files.map((f, idx) => (
          <div key={f.url} className="log-photo-slot log-photo-slot--filled">
            <img src={f.url} alt={`Asset ${idx + 1}`} />
            <button
              type="button"
              className="log-photo-slot__remove"
              aria-label="Remove photo"
              onClick={() => onRemove(idx)}
            >
              ×
            </button>
          </div>
        ))}
        {files.length < 6 ? (
          <label className="log-photo-slot log-photo-slot--add">
            <input
              type="file"
              accept={PHOTO_ACCEPT}
              multiple
              hidden
              onChange={onAdd}
            />
            {files.length === 0 ? (
              <span className="log-photo-slot__placeholder" aria-hidden="true">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M3 7h13l5 5v5H3V7Z" />
                  <path d="M16 7v5h5" />
                  <circle cx="7.5" cy="17.5" r="1.5" />
                  <circle cx="17.5" cy="17.5" r="1.5" />
                </svg>
              </span>
            ) : null}
            <span className="log-photo-slot__plus" aria-hidden="true">
              +
            </span>
            <span className="log-photo-slot__label">
              {files.length ? "Add" : "Add photos"}
            </span>
          </label>
        ) : null}
      </div>
      {files.length < 6 ? (
        <LogisticsCameraButton
          title="Photo of the unit"
          fileName={`unit-photo-${files.length + 1}.jpg`}
          testId="fleet-photo-camera"
          className="log-upload-camera"
          onCapture={(f) => onAdd([f])}
        />
      ) : null}
      <p className="log-hint">
        At least {MIN_ASSET_PHOTOS} real photos of this unit (no stock or AI images).
      </p>
    </div>
  );
}

/** Under the location field: "Starts at your business base" / "Save as my business base". */
function BaseLocationNote({ base, coords, saveAsBase, onToggle }) {
  const atBase =
    base &&
    coords &&
    Math.abs(Number(base.lat) - Number(coords[1])) < 0.0005 &&
    Math.abs(Number(base.lng) - Number(coords[0])) < 0.0005;
  if (atBase) {
    return (
      <p className="log-hint" style={{ margin: "6px 0 0" }}>
        Starts at your business base — change it if this unit is kept elsewhere.
      </p>
    );
  }
  if (!coords) return null;
  return (
    <label className="log-check" style={{ marginTop: 6 }}>
      <input type="checkbox" checked={saveAsBase} onChange={(e) => onToggle(e.target.checked)} />
      {base ? "Make this my business base for new units" : "Save as my business base — new units will start here"}
    </label>
  );
}

function DocRows({ items, docs, onPick, onExpiry, kind = "vehicle", redPlate = false }) {
  return (
    <ul className="log-doc-list">
      {items.map((d) => {
        const entry = docs[d.id];
        const fileLabel = entry?.name || entry?.file?.name;
        return (
          <li key={d.id} className="log-doc-row" data-field={`doc-${d.id}`}>
            <span className="log-doc-row__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M7 3h7l5 5v13H7V3Z" />
                <path d="M14 3v5h5" />
              </svg>
            </span>
            <span className="log-doc-row__body">
              <b>
                {d.label}
                {d.required || d.compulsory ? <span className="log-req"> *</span> : null}
              </b>
              <p>{fileLabel || d.hint}</p>
              <small className="log-doc-row__rule">
                {d.required
                  ? "Required — add it to save this truck"
                  : d.compulsory
                    ? "Required before customers can see this truck"
                    : docRuleHint(d.id, { kind, redPlate })}
              </small>
            </span>
            <label className="log-doc-row__expiry">
              <span>
                Expiry date
                {ASSET_COMPLIANCE_TYPES.includes(d.id) && entry?.file ? <span className="log-req"> *</span> : null}
              </span>
              <LogisticsDateInput
                pickerOnly
                expiry
                value={entry?.expires || ""}
                onChange={(e) => onExpiry?.(d.id, e.target.value)}
                required={ASSET_COMPLIANCE_TYPES.includes(d.id) && Boolean(entry?.file)}
                min={tomorrowYmd()}
              />
              {entry?.file && !entry?.expires && ASSET_COMPLIANCE_TYPES.includes(d.id) ? (
                <span className="log-field-error">Expiry date is required</span>
              ) : null}
            </label>
            <label className="log-doc-row__add" title={fileLabel ? "Replace file" : "Upload"}>
              <input
                type="file"
                accept={DOC_ACCEPT}
                hidden
                onChange={async (e) => {
                  const [f] = await pickFiles(e);
                  if (f) onPick(d.id, f);
                }}
              />
              {fileLabel ? "↻" : "+"}
            </label>
            <LogisticsCameraButton
              iconOnly
              label={`Take a photo of the ${String(d.label || "document").toLowerCase()}`}
              title={d.label}
              fileName={`${d.id}.jpg`}
              testId={`fleet-doc-camera-${d.id}`}
              onCapture={(f) => onPick(d.id, f)}
            />
          </li>
        );
      })}
    </ul>
  );
}

export default function LogisticsFleet() {
  const dispatch = useDispatch();
  const ownerOp = useOwnerOperator();
  const navigate = useNavigate();
  const location = useLocation();
  const showAddByRoute = location.pathname.endsWith("/fleet/add");

  const [assets, setAssets] = useState([]);
  // { eligible, pinned_asset_id, featured_asset_id } — Hub "Top logistics providers"
  const [hubFeature, setHubFeature] = useState(null);
  const [featuringId, setFeaturingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(showAddByRoute);
  // 29 Oct 2026: no new equipment until Simba approves the company
  const approvalLocked = useAddLocked();
  const [form, setForm] = useState(emptyForm);
  // Owner business base: new units start here (client review — "base
  // location asked repeatedly")
  const [base, setBase] = useState(null);
  const [saveAsBase, setSaveAsBase] = useState(false);

  useEffect(() => {
    dispatch(LogisticsActions.getMe()).then((res) => {
      setBase(res?.payload?.data?.user?.logistics_base || null);
    });
  }, [dispatch]);

  // Prefill an empty location with the base whenever the add form is shown
  useEffect(() => {
    if (!showForm || !base || form.location || form.location_coords) return;
    setForm((f) => ({
      ...f,
      location: base.address || "",
      location_coords: [Number(base.lng), Number(base.lat)],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showForm, base, form.location, form.location_coords]);

  // No base yet → the first unit's location becomes the base (owner can untick)
  useEffect(() => {
    if (form.location_coords) setSaveAsBase(!base);
  }, [form.location_coords, base]);
  // Plan + usage from the banner; the picked category's bucket full → form locked
  const [planSub, setPlanSub] = useState(null);
  const [equipOpen, setEquipOpen] = useState(false);
  const [subtypeOpen, setSubtypeOpen] = useState(false);
  const [q, setQ] = useState("");
  // ?kind=cab (owner sidebar "Cabs") opens the list filtered to cabs
  const urlKind = new URLSearchParams(location.search).get("kind");
  const initialKind = ["vehicle", "equipment", "cab", "all"].includes(urlKind)
    ? urlKind
    : "vehicle";
  const [kind, setKind] = useState(initialKind);
  const { cabEnabled } = useLogisticsConfig();
  // Set when the unit saved but its operator invite didn't: the next save retries only the invite
  const [savedUnitId, setSavedUnitId] = useState(null);
  // Client point 4: "Saved — what happens next" for the unit just added
  const [justSaved, setJustSaved] = useState(null);
  const savedSummary = (id) => ({
    id: id ? String(id) : null,
    name: String(form.name || form.registration || "").trim(),
    kind: isCabCategory(form.category) ? "cab" : isPlantCategory(form.category) ? "equipment" : "vehicle",
    operatedBy: form.operated_by || "later",
    operatorName: form.operated_by === "invite" ? String(form.op?.full_name || "").trim() : "",
  });
  // 30 Nov 2026 (client, S23+): the phone may close the page while the camera or
  // gallery is open — the add form, its photos and papers are kept as you go
  const fleetDraft = useFormDraft("fleet-add", form, {
    enabled: showForm && !savedUnitId,
    isEmpty: isUntouchedFleetForm,
    onRestore: (draft) => {
      if (!draft || isUntouchedFleetForm(draft)) return;
      setForm({
        ...emptyForm(),
        ...draft,
        op: { ...emptyUnitOperator(), ...(draft.op || {}) },
        docs: draft.docs || {},
        photos: (draft.photos || [])
          .filter((ph) => ph?.file)
          .map((ph) => ({ ...ph, name: ph.name || ph.file.name, url: URL.createObjectURL(ph.file) })),
      });
      toast.info("We kept the equipment you were adding, with its photos and papers. Check it and save.", {
        toastId: "fleet-draft-restored",
      });
    },
  });
  const { clear: clearFleetDraft } = fleetDraft;
  // Saved on the server → the draft is done
  useEffect(() => {
    if (savedUnitId) clearFleetDraft();
  }, [savedUnitId, clearFleetDraft]);
  // Photo previews are freed when the page goes
  const photosRef = useRef([]);
  photosRef.current = form.photos;
  useEffect(() => () => revokeUrls(photosRef.current), []);
  const [applied, setApplied] = useState(() => ({
    ...emptyFleetFilters(),
    kind: initialKind,
  }));
  // Sidebar My Vehicles ↔ Cabs share this route; follow ?kind= changes
  useEffect(() => {
    setKind(initialKind);
    setApplied((prev) => ({ ...prev, kind: initialKind }));
  }, [initialKind]);
  const [page, setPage] = useState(1);
  const [idErrors, setIdErrors] = useState({
    registration: "",
    chassis_number: "",
  });

  const plant = isPlantCategory(form.category);
  const pickPlaceholders = useEquipmentPlaceholders(
    form.category,
    form.equipment
  );
  const cab = isCabCategory(form.category);
  // Logistic → trucks, Cab → cabs, Agricultural / Construction / Industrial → equipment
  const planBucket = plant ? "equipment" : cab ? "cabs" : "vehicles";
  const addLocked = isPlanBucketFull(planSub, planBucket);
  const cabMeta =
    DEFAULT_CAB_CLASSES.find((c) => c.id === form.cab_class) || DEFAULT_CAB_CLASSES[2];
  const capacityTons = toTons(form.capacity_value, form.capacity_unit);

  const filteredAssets = useMemo(
    () => assets.filter((a) => matchesFleetFilters(a, applied)),
    [assets, applied]
  );

  const total = filteredAssets.length;
  const totalPages = Math.max(1, Math.ceil(total / FLEET_PAGE_SIZE) || 1);
  const showPagination = total > FLEET_PAGE_SIZE;
  const pageAssets = useMemo(() => {
    const start = (page - 1) * FLEET_PAGE_SIZE;
    return filteredAssets.slice(start, start + FLEET_PAGE_SIZE);
  }, [filteredAssets, page]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const hasFilters = Boolean(applied.q || applied.kind !== "vehicle");

  const applyFilters = (e) => {
    e.preventDefault();
    setApplied({ q: q.trim(), kind });
    setPage(1);
  };

  const clearFilters = () => {
    setQ("");
    setKind("all");
    setApplied(emptyFleetFilters());
    setPage(1);
  };

  const load = async () => {
    setLoading(true);
    const res = await dispatch(LogisticsActions.listAssets());
    setAssets(res?.payload?.data?.assets || []);
    setHubFeature(res?.payload?.data?.hub_feature || null);
    setLoading(false);
  };

  const toggleFeature = async (asset, featured) => {
    if (!hubFeature?.eligible) {
      toast.info(
        "Featuring a truck in the Hub is a Paid plan feature. Tap to see plans.",
        { onClick: () => navigate("/logistics/owner/subscription") }
      );
      return;
    }
    setFeaturingId(asset._id);
    try {
      const res = await dispatch(
        LogisticsActions.featureAsset({ id: asset._id, featured })
      );
      if (res?.meta?.requestStatus === "fulfilled" && res?.payload?.success) {
        toast.success(res.payload.message);
        setHubFeature(res.payload.data?.hub_feature || null);
      } else {
        toast.error(res?.payload?.message || "Could not update featured truck");
      }
    } finally {
      setFeaturingId(null);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (showAddByRoute) setShowForm(true);
  }, [showAddByRoute]);

  useEffect(() => {
    return () => {
      form.photos.forEach((p) => {
        if (p?.url) URL.revokeObjectURL(p.url);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (key) => (e) => {
    let value =
      e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (key === "registration" || key === "chassis_number") {
      value = normalizePlateInput(value);
      setIdErrors((err) => ({ ...err, [key]: "" }));
    }
    if (key === "vin") value = normalizePlateInput(value);
    if (key === "price") {
      value = sanitizeMoneyInput(value);
    }
    setForm((f) => ({ ...f, [key]: value }));
  };

  useEffect(() => {
    const registration = form.registration;
    const chassis_number = form.chassis_number;
    if (!registration && !chassis_number) {
      setIdErrors({ registration: "", chassis_number: "" });
      return undefined;
    }
    const t = setTimeout(async () => {
      const res = await dispatch(
        LogisticsActions.checkAssetIdentity({
          registration: registration || undefined,
          chassis_number: chassis_number || undefined,
        })
      );
      const data = res?.payload?.data;
      if (!data) return;
      setIdErrors({
        registration: data.registration_taken
          ? "This registration plate is already on Simba Tasker"
          : "",
        chassis_number: data.chassis_taken
          ? "This chassis number is already on Simba Tasker"
          : "",
      });
    }, 400);
    return () => clearTimeout(t);
  }, [dispatch, form.registration, form.chassis_number]);

  const openAdd = () => {
    setJustSaved(null);
    setForm(emptyForm());
    setIdErrors({ registration: "", chassis_number: "" });
    setShowForm(true);
    if (!showAddByRoute) navigate("/logistics/owner/fleet/add", { replace: true });
  };

  const closeAdd = () => {
    form.photos.forEach((p) => {
      if (p?.url) URL.revokeObjectURL(p.url);
    });
    clearFleetDraft();
    setShowForm(false);
    setForm(emptyForm());
    setSavedUnitId(null);
    if (showAddByRoute) navigate("/logistics/owner/fleet", { replace: true });
  };

  // e: input change event, or File[] from the in-page camera
  const onAddPhotos = async (e) => {
    const picked = Array.isArray(e) ? e : await pickFiles(e, { imagesOnly: true });
    if (!picked.length) return;
    setForm((f) => {
      const next = [...f.photos];
      for (const file of picked) {
        if (next.length >= 6) break;
        next.push({ file, url: URL.createObjectURL(file), name: file.name });
      }
      return { ...f, photos: next };
    });
  };

  const onRemovePhoto = (idx) => {
    setForm((f) => {
      const copy = [...f.photos];
      const [removed] = copy.splice(idx, 1);
      if (removed?.url) URL.revokeObjectURL(removed.url);
      return { ...f, photos: copy };
    });
  };

  const onPickDoc = (id, file) => {
    setForm((f) => ({
      ...f,
      docs: {
        ...f.docs,
        [id]: {
          ...(f.docs[id] || {}),
          name: file.name,
          file,
        },
      },
    }));
  };

  const onDocExpiry = (id, expires) => {
    setForm((f) => ({
      ...f,
      docs: {
        ...f.docs,
        [id]: {
          ...(f.docs[id] || {}),
          expires,
        },
      },
    }));
  };

  const add = async (e) => {
    e.preventDefault();
    if (!String(form.name || "").trim()) {
      toast.error(plant ? "Equipment name is required" : "Vehicle name is required");
      focusField("name");
      return;
    }
    if (plant && !form.equipment) {
      toast.error("Pick an equipment type");
      focusField("equipment");
      return;
    }
    if (plant && !form.subtype) {
      toast.error("Pick a sub type");
      focusField("equipment");
      return;
    }
    // 27 Nov 2026 (client): a truck must say how much it carries
    if (!plant && !cab && !(capacityTons > 0)) {
      toast.error("Capacity is required for a truck — enter how much it can carry (tons or kg)");
      focusField("capacity_value");
      return;
    }
    if (!plant && !String(form.registration || "").trim()) {
      toast.error("Registration plate is required");
      focusField("registration");
      return;
    }
    if (plant && form.motor_vehicle && !String(form.registration || "").trim()) {
      toast.error("Registration plate is required for motor vehicles");
      focusField("registration");
      return;
    }
    if (idErrors.registration || idErrors.chassis_number) {
      toast.error("Fix registration or chassis conflicts before saving");
      focusField("registration");
      return;
    }
    // v2.7.61: "I operate it myself" needs the one-time licence + face photo
    if (!cab && form.operated_by === "self" && !ownerOp?.enabled) {
      toast.error("Take your face photo first, or choose another option");
      focusField("operated_by");
      return;
    }
    if (!cab && form.operated_by === "existing" && !form.op.existing_id) {
      toast.error("Choose an operator, or pick Decide later");
      focusField("op_existing");
      return;
    }
    if (!cab && form.operated_by === "invite") {
      if (!String(form.op.full_name).trim()) {
        toast.error("Enter the operator's name, or pick Decide later");
        focusField("op_full_name");
        return;
      }
      // 27 Nov 2026: check the email (format, already used, invite pending) BEFORE the unit
      // is saved — before, a bad email saved the unit and then failed the invite
      const emailCheck = await checkInviteEmail({
        email: form.op.email,
        phone_number: String(form.op.phone_number || "").replace(/\D/g, ""),
        country_code: form.op.country_code,
      });
      if (!emailCheck.ok) {
        setForm((f) => ({ ...f, op: { ...f.op, email_error: emailCheck.message, email_suggestion: emailCheck.suggestion || "" } }));
        toast.error(emailCheck.message);
        focusField("op_email");
        return;
      }
      // 27 Nov 2026: an ordinary licence has no date
      const noDate = Object.entries(form.op.docs || {}).find(([t, d]) => d?.file && operatorDocNeedsExpiry(t, d) && !d?.expires);
      if (noDate) {
        toast.error(`${noDate[0] === "licence" ? "Driving / plant licence" : "Medical fitness"}: expiry date is required`);
        return;
      }
    }
    if (savedUnitId) {
      setSaving(true);
      try {
        if (await attachOperator(savedUnitId)) {
          setJustSaved(savedSummary(savedUnitId));
          await finishAdd();
        }
      } finally {
        setSaving(false);
      }
      return;
    }
    // v2.7.59: trucks need the Road licence (ZINARA) before anything else
    if (!plant && !cab && !form.docs?.rego?.file) {
      toast.error("Road licence (ZINARA) is required — upload it to add this truck");
      focusField("doc-rego");
      return;
    }
    // Insurance / road licence / roadworthy / taxi permit need an expiry date
    const missingExpiry = Object.entries(form.docs || {}).find(
      ([type, entry]) => entry?.file && !entry?.expires && ASSET_COMPLIANCE_TYPES.includes(type)
    );
    if (missingExpiry) {
      const all = [...LOGISTIC_DOCS, ...CAB_DOCS, ...PLANT_DOCS, { id: "rego", label: "Road licence (ZINARA)" }];
      const label = all.find((d) => d.id === missingExpiry[0])?.label || missingExpiry[0];
      toast.error(`${label}: expiry date is required`);
      focusField(`doc-${missingExpiry[0]}`);
      return;
    }
    if ((form.photos || []).length < MIN_ASSET_PHOTOS) {
      toast.error(`Add at least ${MIN_ASSET_PHOTOS} real photos of the unit`);
      focusField("photos");
      return;
    }
    if (addLocked) {
      toast.error(
        `Your ${planSub?.plan?.name || ""} plan's ${PLAN_BUCKET_LABEL[planBucket]} limit is reached. Upgrade your plan or pick another category.`
      );
      return;
    }
    if (plant) {
      if (form.price !== "" && form.price != null) {
        const r = parseLogisticsMoney(form.price, {
          field: form.rate_unit === "hour" ? "Hourly rate" : "Day rate",
        });
        if (!r.ok) {
          toast.error(r.message);
          focusField("price");
          return;
        }
      }
    }
    setSaving(true);
    try {
      const coords = form.location_coords;
      const fd = new FormData();
      const fields = {
        kind: plant ? "equipment" : cab ? "cab" : "vehicle",
        category: form.category,
        cab_class: cab ? form.cab_class : "",
        seats: cab ? form.seats : "",
        name: String(form.name).trim(),
        make: form.make || "",
        model: form.model || "",
        year: form.year || "",
        registration: form.registration || "",
        chassis_number: form.chassis_number || "",
        vin: form.vin || "",
        capacity_value: cab ? "" : form.capacity_value || "",
        capacity_unit: form.capacity_unit || "tons",
        carriage_length_ft: form.carriage_length_ft || "",
        carriage_width_ft: form.carriage_width_ft || "",
        carriage_height_ft: form.carriage_height_ft || "",
        vehicle_type: !plant && !cab ? form.vehicle_type || "" : "",
        equipment_type: plant ? form.equipment || "" : "",
        subtype: plant ? form.subtype || "" : "",
        mobility: plant ? form.mobility || "" : "",
        engine_type: plant ? form.engine_type || "" : "",
        operating_range_km: form.operating_range || "",
        price: plant ? form.price || "" : "",
        rate_unit: plant && form.price ? form.rate_unit || "day" : "",
        direct_booking_enabled: form.direct_booking_enabled ? "true" : "false",
        // Cabs only: trucks always need a roadworthy certificate (item 11)
        red_plate: cab && form.red_plate ? "true" : "",
        operated_by: cab ? "" : form.operated_by === "self" ? "self" : "invite",
        ...(coords
          ? { lng: String(coords[0]), lat: String(coords[1]) }
          : {}),
        ...(form.location
          ? {
              location_label: String(form.location).trim(),
              address: String(form.location).trim(),
            }
          : {}),
      };
      Object.entries(fields).forEach(([k, v]) => {
        if (v !== "" && v != null) fd.append(k, v);
      });
      form.photos.forEach((p) => {
        if (p?.file) fd.append("photos", p.file);
      });

      const docTypes = [];
      const docExpires = [];
      const docNames = [];
      Object.entries(form.docs || {}).forEach(([type, entry]) => {
        if (!entry?.file) return;
        fd.append("documents", entry.file);
        docTypes.push(type);
        docExpires.push(entry.expires || "");
        docNames.push(entry.name || entry.file.name || type);
      });
      if (docTypes.length) {
        fd.append("document_types", JSON.stringify(docTypes));
        fd.append("document_expires", JSON.stringify(docExpires));
        fd.append("document_names", JSON.stringify(docNames));
      }

      const res = await dispatch(LogisticsActions.createAsset(fd));
      if (res?.meta?.requestStatus === "fulfilled" && res?.payload?.success) {
        toast.success(plant ? "Equipment added" : cab ? "Cab added" : "Vehicle added");
        const newUnitId = res?.payload?.data?.asset?._id;
        if (saveAsBase && coords) {
          const saved = await dispatch(
            LogisticsActions.patchMe({
              logistics_base: { address: form.location || "", lat: coords[1], lng: coords[0] },
            })
          );
          const nextBase = saved?.payload?.data?.user?.logistics_base;
          if (nextBase) {
            setBase(nextBase);
            toast.info("Saved as your business base — new units will start there");
          }
        }
        if (form.operated_by === "self" && !cab) {
          toast.info("Saved. Use \"Use this unit myself\" when you are ready to go live on it.");
          refreshLogisticsAccount();
        }
        if (cab || (await attachOperator(newUnitId))) {
          setJustSaved(savedSummary(newUnitId));
          await finishAdd();
        }
      } else {
        if (isPlanLimitError(res?.payload)) {
          toast.error(`${res.payload.message} Tap to see plans.`, {
            onClick: () => navigate("/logistics/owner/subscription"),
          });
        } else if (res?.payload?.code !== "NETWORK_ERROR") {
          // network failures were already shown once by the API layer
          toast.error(res?.payload?.message || "Could not save");
        }
      }
    } finally {
      setSaving(false);
    }
  };

  /** Links the operator chosen in the form to the saved unit. False keeps the form open to retry. */
  async function attachOperator(unitId) {
    const mode = form.operated_by;
    if (mode !== "invite" && mode !== "existing") return true;
    if (mode === "existing") {
      const res = await dispatch(LogisticsActions.assignOperator({ id: unitId, sub_user_id: form.op.existing_id }));
      if (res?.payload?.success) return true;
      setSavedUnitId(unitId);
      toast.error(`The unit is saved, but: ${res?.payload?.message || "the operator couldn't be assigned"}`);
      return false;
    }
    const fd = new FormData();
    const phone = String(form.op.phone_number || "").replace(/\D/g, "");
    fd.append("sub_user_type", "operator");
    fd.append("full_name", String(form.op.full_name).trim());
    fd.append("email", String(form.op.email).trim().toLowerCase());
    fd.append("phone_number", phone);
    if (phone) fd.append("country_code", form.op.country_code);
    fd.append("send_via", JSON.stringify(["email"]));
    fd.append("pay_type", "percentage");
    fd.append("pay_value", "20");
    fd.append("asset_ids", JSON.stringify([unitId]));
    if (form.op.face) fd.append("profile_photo", form.op.face);
    const types = [];
    const expires = [];
    const names = [];
    Object.entries(form.op.docs || {}).forEach(([type, d]) => {
      if (!d?.file) return;
      fd.append("documents", d.file);
      types.push(type);
      expires.push(d.expires || "");
      names.push(d.name || type);
    });
    if (types.length) {
      fd.append("document_types", JSON.stringify(types));
      fd.append("document_expires", JSON.stringify(expires));
      fd.append("document_names", JSON.stringify(names));
    }
    const res = await dispatch(LogisticsActions.createSubUser(fd));
    if (res?.payload?.success) {
      toast.success("Operator invited");
      return true;
    }
    setSavedUnitId(unitId);
    const message = res?.payload?.message || "the invite couldn't be sent";
    if (isPlanLimitError(res?.payload)) {
      toast.error(`The unit is saved, but: ${message} Tap to see plans.`, {
        onClick: () => navigate("/logistics/owner/subscription"),
      });
    } else {
      toast.error(`The unit is saved, but: ${message} Fix it and save again.`);
    }
    return false;
  }

  async function finishAdd() {
    setSavedUnitId(null);
    closeAdd();
    await load();
  }

  const countLabel = useMemo(() => {
    if (loading) return null;
    if (!total) {
      return hasFilters
        ? "No equipment matches these filters"
        : "0 assets";
    }
    if (showPagination) {
      const from = (page - 1) * FLEET_PAGE_SIZE + 1;
      const to = Math.min(page * FLEET_PAGE_SIZE, total);
      return `Showing ${from}–${to} of ${total} asset${total === 1 ? "" : "s"}`;
    }
    return `${total} asset${total === 1 ? "" : "s"}`;
  }, [loading, total, hasFilters, showPagination, page]);

  const pageTitle = showForm ? "Add equipment" : "Fleet";

  return (
    <LogisticsPageShell
      title={pageTitle}
      crumbLabel={pageTitle}
      midCrumb={{ to: "/logistics/owner", label: "Owner" }}
      homeTo="/logistics/owner"
    >
      <LogisticsPlanBanner
        buckets={cabEnabled ? ["vehicles", "cabs", "equipment"] : ["vehicles", "equipment"]}
        refreshKey={assets.length}
        onLoaded={setPlanSub}
      />
      {!showForm ? (
        <>
          <div className="log-fleet-head">
            <div>
              {/* <p className="log-hub-section__lead" style={{ margin: 0 }}>
                Trucks and plant share one list. Assign operators after saving.
              </p> */}
            </div>
            <button
              type="button"
              className={`logistics-cta logistics-cta--primary${approvalLocked ? " is-locked" : ""}`}
              onClick={approvalLocked ? undefined : openAdd}
              disabled={approvalLocked}
              title={approvalLocked ? ADD_LOCKED_TITLE : undefined}
            >
              Add equipment
            </button>
          </div>
          {approvalLocked ? <LogisticsAddLock what="equipment" /> : null}

          {assets.length || hasFilters ? (
            <form className="log-jobs-toolbar log-jobs-toolbar--wrap" onSubmit={applyFilters}>
              <label className="log-jobs-toolbar__search">
                <span className="log-fl">Search</span>
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Name, plate, chassis, VIN, make, model, year…"
                  aria-label="Search fleet"
                />
              </label>
              <label>
                <span className="log-fl">Type</span>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  aria-label="Truck or equipment"
                >
                  <option value="all">All</option>
                  <option value="vehicle">Truck</option>
                  <option value="equipment">Equipment</option>
                  {cabEnabled || kind === "cab" ? <option value="cab">Cab</option> : null}
                </select>
              </label>
              <div className="log-jobs-toolbar__actions">
                <button
                  type="submit"
                  className="logistics-cta logistics-cta--primary"
                >
                  Apply
                </button>
                {hasFilters || q || kind !== "vehicle" ? (
                  <button
                    type="button"
                    className="logistics-cta logistics-cta--ghost"
                    onClick={clearFilters}
                  >
                    Clear
                  </button>
                ) : null}
              </div>
            </form>
          ) : null}

          {!loading && countLabel ? (
            <p className="log-jobs-meta">{countLabel}</p>
          ) : null}
        </>
      ) : null}

      {showForm && approvalLocked ? <LogisticsAddLock what="equipment" /> : null}
      {showForm && !approvalLocked ? (
        <form className="log-form-card log-fleet-form" onSubmit={add} noValidate>
          <InAppBrowserNotice />
          <div className="log-fleet-form__title-row">
            <h2 className="log-sect" style={{ margin: 0 }}>
              Add equipment
            </h2>
            <button
              type="button"
              className="logistics-cta logistics-cta--ghost"
              onClick={closeAdd}
            >
              Cancel
            </button>
          </div>

          <LogisticsCategoryTiles
            value={form.category}
            hint="One Equipment Owner account — fields below change with the category you pick."
            onChange={(category) =>
              setForm((f) => ({
                ...f,
                category,
                equipment: "",
                subtype: "",
                ...(isPlantCategory(category)
                  ? {}
                  : {
                      needs_operator: "yes",
                      operators_needed:
                        Number(f.operators_needed) >= 1
                          ? f.operators_needed
                          : "1",
                    }),
              }))
            }
          />

          {addLocked ? (
            <div className="log-plan-limit-lock" role="alert">
              <b>
                {PLAN_BUCKET_LABEL[planBucket].replace(/^./, (c) => c.toUpperCase())} limit
                reached ({planSub.usage?.[planBucket] ?? 0} /{" "}
                {planSub.plan?.limits?.[planBucket]}) on your {planSub.plan?.name} plan.
              </b>
              <span>
                Upgrade your plan, pick a category that still has room, or
                deactivate / delete a unit in this category to add a new one.
              </span>
              <Link
                className="logistics-cta logistics-cta--primary"
                to="/logistics/owner/subscription"
              >
                See plans
              </Link>
            </div>
          ) : null}

          <fieldset className="log-form-fieldset" disabled={addLocked}>
          {!plant ? (
            <div className="log-form-grid">
              <PhotoSlots
                files={form.photos}
                onAdd={onAddPhotos}
                onRemove={onRemovePhoto}
              />

              <label className="log-field" data-field="name">
                <span className="log-fl">
                  Name <span className="log-req">*</span>
                </span>
                <input
                  value={form.name}
                  onChange={set("name")}
                  placeholder={cab ? "Cab 1" : "Truck 1"}
                  required
                />
              </label>
              {cab ? (
              <>
              <label className="log-field">
                <span className="log-fl">
                  Cab type <span className="log-req">*</span>
                </span>
                <select
                  value={form.cab_class}
                  onChange={(e) => {
                    const next =
                      DEFAULT_CAB_CLASSES.find((c) => c.id === e.target.value) ||
                      DEFAULT_CAB_CLASSES[2];
                    setForm((f) => ({
                      ...f,
                      cab_class: next.id,
                      seats: String(Math.min(Number(f.seats) || next.max_seats, next.max_seats)),
                    }));
                  }}
                >
                  {DEFAULT_CAB_CLASSES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({c.wheels}-wheeler)
                    </option>
                  ))}
                </select>
              </label>
              <label className="log-field">
                <span className="log-fl">Passenger seats</span>
                <select value={form.seats} onChange={set("seats")}>
                  {Array.from({ length: cabMeta.max_seats }, (_, i) => (
                    <option key={i + 1} value={String(i + 1)}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              </>
              ) : (
              <>
              <label className="log-field">
                <span className="log-fl">Type</span>
                <select
                  value={form.vehicle_type}
                  onChange={set("vehicle_type")}
                >
                  {TRUCK_BODY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>

              <div className="log-field" data-field="capacity_value">
                <span className="log-fl">
                  Capacity <span className="log-req">*</span>
                </span>
                <div className="log-weight-row">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.capacity_value}
                    onChange={set("capacity_value")}
                    placeholder="15"
                    required
                    data-testid="unit-capacity"
                  />
                  <select
                    value={form.capacity_unit}
                    onChange={set("capacity_unit")}
                    aria-label="Capacity unit"
                  >
                    <option value="tons">tons</option>
                    <option value="kg">kg</option>
                  </select>
                </div>
                {form.capacity_unit === "kg" && capacityTons != null ? (
                  <span className="log-weight-hint">
                    Stored as <strong>{formatTons(capacityTons)}</strong>
                  </span>
                ) : null}
                {capacityTons != null && capacityTons > 0 ? (
                  <span className="log-weight-hint">
                    Matches loads up to <strong>{formatTons(capacityTons)}</strong>
                  </span>
                ) : null}
              </div>
              </>
              )}
              <label className="log-field">
                <span className="log-fl">Make</span>
                <input
                  value={form.make}
                  onChange={set("make")}
                  placeholder="Isuzu"
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Model</span>
                <input
                  value={form.model}
                  onChange={set("model")}
                  placeholder="FVZ"
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Year</span>
                <input
                  type="number"
                  min="1980"
                  max="2100"
                  value={form.year}
                  onChange={set("year")}
                  placeholder="2019"
                />
              </label>

              <p className="log-sect log-field--full" style={{ marginBottom: 0 }}>
                Identity &amp; verification
              </p>
              <p className="log-hint log-field--full">
                Registration plate and chassis must be unique on Simba Tasker. Plate
                uses capital letters and numbers only.
              </p>
              {/* 30 Nov 2026: plate, chassis and VIN on one row */}
              <div className="log-field--full log-identity-row">
              <label
                data-field="registration"
                className={`log-field${idErrors.registration ? " log-field--error" : ""}`}
              >
                <span className="log-fl">
                  Registration plate <span className="log-req">*</span>
                </span>
                <input
                  value={form.registration}
                  onChange={set("registration")}
                  placeholder="e.g. AEB 1234"
                  autoCapitalize="characters"
                  required
                  aria-invalid={!!idErrors.registration}
                />
                {idErrors.registration ? (
                  <span className="log-field-error">{idErrors.registration}</span>
                ) : null}
              </label>
              <label
                className={`log-field${idErrors.chassis_number ? " log-field--error" : ""}`}
              >
                <span className="log-fl">Chassis number</span>
                <input
                  value={form.chassis_number}
                  onChange={set("chassis_number")}
                  placeholder="e.g. JALFSR34H7K012345"
                  autoCapitalize="characters"
                  aria-invalid={!!idErrors.chassis_number}
                />
                {idErrors.chassis_number ? (
                  <span className="log-field-error">{idErrors.chassis_number}</span>
                ) : null}
              </label>
              <label className="log-field">
                <span className="log-fl">VIN</span>
                <input
                  value={form.vin}
                  onChange={set("vin")}
                  placeholder="e.g. JALFSR34H7K012345"
                />
              </label>
              </div>
              {cab ? (
              <label className="log-check log-field--full" data-field="red_plate">
                <input
                  type="checkbox"
                  checked={Boolean(form.red_plate)}
                  onChange={(e) => setForm((f) => ({ ...f, red_plate: e.target.checked }))}
                />
                <span>
                  <b>Red-plate (commercial) vehicle</b>
                  <small>
                    We remind you before a roadworthy / fitness certificate expires.
                  </small>
                </span>
              </label>
              ) : null}

              {cab ? (
              <p className="log-hint log-field--full">
                Assign an operator after saving — customers can't find or book a
                cab until an operator is assigned. Operators quote and run the rides.
              </p>
              ) : (
              <>
              <p className="log-sect log-field--full" style={{ marginBottom: 0 }}>
                Carriage area
              </p>
              <div className="log-field--full log-carriage-row">
              <label className="log-field">
                <span className="log-fl">Length (ft)</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.carriage_length_ft}
                  onChange={set("carriage_length_ft")}
                  placeholder="20"
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Width (ft)</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.carriage_width_ft}
                  onChange={set("carriage_width_ft")}
                  placeholder="8"
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Height (ft)</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.carriage_height_ft}
                  onChange={set("carriage_height_ft")}
                  placeholder="9"
                />
              </label>
              </div>

              {/* 30 Nov 2026: the choice and its details in one box */}
              <div className="log-field--full log-who-box" data-testid="who-operates-box">
              <WhoOperatesField
                simple
                value={form.operated_by}
                onChange={(v) => setForm((f) => ({ ...f, operated_by: v }))}
              />
              <LogisticsUnitOperatorStep
                mode={form.operated_by}
                value={form.op}
                onChange={(op) => setForm((f) => ({ ...f, op: typeof op === "function" ? op(f.op) : op }))}
              />
              <p className="log-hint log-who-box__hint">
                Every unit needs someone to operate it — customers can't find or
                book it until you or an assigned operator goes live on it.
              </p>
              </div>
              </>
              )}

              <div className="log-field--full">
                <LogisticsLocationField
                  label="Base location"
                  address={form.location}
                  coords={form.location_coords}
                  title="Vehicle base location"
                  hint="Search or pin where this vehicle is based."
                  onChange={({ address, coords }) =>
                    setForm((f) => ({
                      ...f,
                      location: address || "",
                      location_coords: coords,
                    }))
                  }
                />
                <BaseLocationNote
                  base={base}
                  coords={form.location_coords}
                  saveAsBase={saveAsBase}
                  onToggle={setSaveAsBase}
                />
              </div>
              {/* Add screen: the default operating range applies; it can be changed on the unit page */}

              <p className="log-sect log-field--full" style={{ marginBottom: 0 }}>
                Vehicle documents{" "}
                <span className="log-sect__soft">(checked by Simba Tasker before you go live)</span>
              </p>
              <p className="log-hint log-field--full">
                {cab
                  ? "The road licence (ZINARA) is required. Without a valid one the unit is hidden from customers."
                  : "Add the road licence (ZINARA) — a truck can't be added without it, and it must be verified and in date before customers can see the truck. You can add the other documents later on the truck's page."}{" "}
                Once a file is attached, pick its expiry date from the calendar (*). {REMINDER_HINT}
              </p>
              <div className="log-field--full">
                <DocRows
                  items={cab ? CAB_DOCS : LOGISTIC_DOCS.filter((d) => d.required)}
                  kind={cab ? "cab" : "vehicle"}
                  redPlate={Boolean(form.red_plate)}
                  docs={form.docs}
                  onPick={onPickDoc}
                  onExpiry={onDocExpiry}
                />
              </div>
            </div>
          ) : (
            <div className="log-form-grid log-form-grid--plant">
              <div className="log-pick-row log-field--full" data-field="equipment">
                <LogisticsPickField
                  label="Equipment type"
                  value={form.equipment}
                  placeholder={pickPlaceholders.equipment}
                  required
                  onClick={() => setEquipOpen(true)}
                />
                <LogisticsPickField
                  label="Sub type"
                  value={form.subtype}
                  placeholder={pickPlaceholders.subtype}
                  required
                  onClick={() =>
                    form.equipment ? setSubtypeOpen(true) : setEquipOpen(true)
                  }
                />
              </div>
              <p className="log-hint log-field--full">
                Sub type depends on Equipment type — e.g. Tractor → Sub-Compact ·
                Compact · Heavy-Duty.
              </p>

              <label className="log-field" data-field="name">
                <span className="log-fl">
                  Name <span className="log-req">*</span>
                </span>
                <input
                  value={form.name}
                  onChange={set("name")}
                  placeholder="JD Compact 1"
                  required
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Brand</span>
                <input
                  value={form.make}
                  onChange={set("make")}
                  placeholder="John Deere"
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Model / variant</span>
                <input
                  value={form.model}
                  onChange={set("model")}
                  placeholder="e.g. 5075E"
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Size / class</span>
                <input
                  value={form.size_class}
                  onChange={set("size_class")}
                  placeholder="40 hp · Compact band"
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Engine type</span>
                <select
                  value={form.engine_type}
                  onChange={set("engine_type")}
                >
                  <option>Diesel</option>
                  <option>Petrol</option>
                  <option>Electric</option>
                  <option>Other</option>
                </select>
              </label>
              <label className="log-field">
                <span className="log-fl">Weight</span>
                <input
                  value={form.weight_kg}
                  onChange={set("weight_kg")}
                  placeholder="2,850 kg"
                />
              </label>
              <label className="log-field">
                <span className="log-fl">Mobility</span>
                <select value={form.mobility} onChange={set("mobility")}>
                  <option>Wheeled</option>
                  <option>Tracked</option>
                  <option>Neither (not self-mobile)</option>
                </select>
              </label>

              <p className="log-sect log-field--full" style={{ marginBottom: 0 }}>
                Identity &amp; verification
              </p>
              <p className="log-hint log-field--full">
                Chassis and registration must be unique on Simba Tasker. Letters and
                numbers only (capitals).
              </p>
              <label className="log-field">
                <span className="log-fl">VIN</span>
                <input
                  value={form.vin}
                  onChange={set("vin")}
                  placeholder="e.g. 1JD5075EKF1234567"
                />
              </label>
              <label
                className={`log-field${idErrors.chassis_number ? " log-field--error" : ""}`}
              >
                <span className="log-fl">Chassis number</span>
                <input
                  value={form.chassis_number}
                  onChange={set("chassis_number")}
                  placeholder="e.g. JD5075ECH88421"
                  autoCapitalize="characters"
                  aria-invalid={!!idErrors.chassis_number}
                />
                {idErrors.chassis_number ? (
                  <span className="log-field-error">{idErrors.chassis_number}</span>
                ) : null}
              </label>

              <label className="log-check log-field--full">
                <input
                  type="checkbox"
                  checked={form.motor_vehicle}
                  onChange={set("motor_vehicle")}
                />
                <span>
                  <b>Motor vehicle (self-propelled)</b>
                  <small>
                    Tick if this machine needs a road registration plate.
                  </small>
                </span>
              </label>
              {form.motor_vehicle ? (
                <label
                  data-field="registration"
                  className={`log-field log-field--full${idErrors.registration ? " log-field--error" : ""}`}
                >
                  <span className="log-fl">
                    Registration plate <span className="log-req">*</span>
                  </span>
                  <input
                    value={form.registration}
                    onChange={set("registration")}
                    placeholder="e.g. AEBPLANT09"
                    autoCapitalize="characters"
                    required
                    aria-invalid={!!idErrors.registration}
                  />
                  {idErrors.registration ? (
                    <span className="log-field-error">
                      {idErrors.registration}
                    </span>
                  ) : null}
                </label>
              ) : null}

              <div className="log-field--full log-who-box" data-testid="who-operates-box">
              <WhoOperatesField
                simple
                value={form.operated_by}
                onChange={(v) => setForm((f) => ({ ...f, operated_by: v }))}
              />
              <LogisticsUnitOperatorStep
                mode={form.operated_by}
                value={form.op}
                onChange={(op) => setForm((f) => ({ ...f, op: typeof op === "function" ? op(f.op) : op }))}
              />
              </div>

              <div className="log-field--full">
                <LogisticsLocationField
                  label="Base / operating area"
                  address={form.location}
                  coords={form.location_coords}
                  title="Equipment base location"
                  onChange={({ address, coords }) =>
                    setForm((f) => ({
                      ...f,
                      location: address || "",
                      location_coords: coords,
                    }))
                  }
                />
                <BaseLocationNote
                  base={base}
                  coords={form.location_coords}
                  saveAsBase={saveAsBase}
                  onToggle={setSaveAsBase}
                />
              </div>
              <div className="log-field log-rate-field" data-field="price">
                <span className="log-fl">Rate (optional)</span>
                <div className="log-rate-row">
                  <LogisticsMoneyInput
                    value={form.price}
                    onChange={(v) => setForm((f) => ({ ...f, price: v }))}
                    aria-label={form.rate_unit === "hour" ? "Price per hour" : "Price per day"}
                  />
                  <div className="log-rate-toggle" role="radiogroup" aria-label="Rate unit">
                    {[
                      ["day", "Per day"],
                      ["hour", "Per hour"],
                    ].map(([u, label]) => (
                      <button
                        key={u}
                        type="button"
                        role="radio"
                        aria-checked={form.rate_unit === u}
                        className={form.rate_unit === u ? "is-on" : ""}
                        onClick={() => setForm((f) => ({ ...f, rate_unit: u }))}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <p className="log-sect log-field--full" style={{ marginBottom: 0 }}>
                Equipment documents{" "}
                <span className="log-sect__soft">(checked by Simba Tasker before you go live)</span>
              </p>
              <p className="log-hint log-field--full">
                Ownership, insurance and road papers support your listing and stop bogus
                non-owner listings — equipment doesn't need a road licence. Pick each expiry
                date from the calendar (dates marked * are required). {REMINDER_HINT}
              </p>
              <div className="log-field--full">
                <DocRows
                  items={
                    form.motor_vehicle
                      ? [
                          {
                            id: "rego",
                            label: "Road licence (ZINARA)",
                            hint: "Required when motor vehicle is ticked",
                          },
                          ...PLANT_DOCS,
                        ]
                      : PLANT_DOCS
                  }
                  docs={form.docs}
                  kind="equipment"
                  onPick={onPickDoc}
                  onExpiry={onDocExpiry}
                />
              </div>

              <PhotoSlots
                files={form.photos}
                onAdd={onAddPhotos}
                onRemove={onRemovePhoto}
              />
            </div>
          )}

          <div className="log-callout log-field--full" style={{ marginTop: 16 }}>
            <p>
              <strong>Equipment Owner</strong> — Logistic trucks and plant
              share one list. Operators are assigned per asset.
            </p>
          </div>

          {/* 30 Nov 2026: "Allow direct booking" hidden on Add — new units allow it
              (default on); it can still be changed on the unit's page */}

          </fieldset>

          <div className="log-form-actions">
            <button
              type="submit"
              className="logistics-cta logistics-cta--primary"
              disabled={saving || addLocked}
            >
              {saving ? "Saving…" : "Save equipment"}
            </button>
          </div>
        </form>
      ) : null}

      {justSaved && !showForm ? (
        <LogisticsUnitSavedPanel
          saved={justSaved}
          unit={assets.find((x) => String(x._id) === String(justSaved.id))}
          onClose={() => setJustSaved(null)}
        />
      ) : null}
      {loading ? (
        <LogisticsGridSkeleton cards={6} label="Loading fleet" />
      ) : assets.length ? (
        <div className={`log-fleet-list${showForm ? " log-fleet-list--under-form" : ""}`}>
          {hubFeature && assets.some((x) => x.kind === "vehicle") ? (
            <p className={`log-feature-note${hubFeature.eligible ? "" : " is-locked"}`}>
              <span aria-hidden="true">★</span>
              <span className="log-feature-note__text">
              {hubFeature.eligible ? (
                <>
                  One of your logistic trucks is shown in the Hub&rsquo;s{" "}
                  <b>Top logistics providers</b>. Tap <b>Feature</b> to choose it —
                  otherwise we pick your best-rated truck (then most jobs, then first added).
                </>
              ) : (
                <>
                  Upgrade to <Link to="/logistics/owner/subscription">Paid</Link> to show
                  a truck in the Hub&rsquo;s <b>Top logistics providers</b> and pick which one.
                </>
              )}
              </span>
            </p>
          ) : null}
          <div className="log-jobs-table-wrap log-fleet-table-wrap log-card-table-wrap">
            <table className="log-jobs-table log-fleet-table log-card-table">
              <thead>
                <tr>
                  <th>Vehicle</th>
                  <th>Type</th>
                  <th>Registration</th>
                  <th>Operators</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pageAssets.map((a) => {
                  const chip = unitStatusChip(a);
                  const listed = Number(a.is_active) === 1;
                  const cap = formatCapacity(a.capacity);
                  const cat =
                    a.services?.[0] ||
                    (a.kind === "equipment" ? "Equipment" : a.kind === "cab" ? "Cab" : "Logistic");
                  // 17 Nov (client): no bare lowercase "regular"
                  const type = ownerBodyTypeLabel(
                    a.capabilities?.find((c) => !String(c).includes(":")),
                    a.kind === "equipment" ? "Equipment" : a.kind === "cab" ? "Cab" : "Vehicle"
                  );
                  return (
                    <tr key={a._id}>
                      <td className="log-fleet-table__name log-card-table__title">
                        <b>{a.name}</b>
                        {hubFeature?.featured_asset_id === a._id ? (
                          <span
                            className="log-feature-tag"
                            title={
                              hubFeature.pinned_asset_id === a._id
                                ? "You picked this truck for the Hub"
                                : "Auto-picked: best rating, then most jobs, then first added"
                            }
                          >
                            ★ In Hub
                            {hubFeature.pinned_asset_id === a._id ? "" : " · auto"}
                          </span>
                        ) : null}
                        {cap ? (
                          <div className="log-hint">{cap}</div>
                        ) : null}
                      </td>
                      <td data-label="Type">
                        {String(cat).charAt(0).toUpperCase() +
                          String(cat).slice(1)}{" "}
                        · {type}
                      </td>
                      <td data-label="Registration">{a.registration || "—"}</td>
                      <td data-label="Operators">
                        {a.assigned_sub_user_ids?.length
                          ? a.assigned_sub_user_ids.length
                          : a.owner_operating
                            ? "You"
                            : "None"}
                      </td>
                      <td data-label="Status">
                        {!listed ? (
                          <span
                            className={`log-chip log-chip--closed${a.plan_locked ? " log-chip--plan" : ""}`}
                            title={a.plan_locked ? "Above your plan limit — choose active units in Plans" : undefined}
                          >
                            {a.plan_locked ? "Plan limit" : "Disabled"}
                          </span>
                        ) : (
                          <span className={`log-chip log-chip--${chip.tone}`}>
                            {chip.label}
                          </span>
                        )}
                      </td>
                      <td className="log-fleet-table__actions log-card-table__actions">
                        <div className="log-fleet-row-actions">
                          <UnitOperateControl asset={a} onChanged={load} compact />
                          {a.kind === "vehicle" && listed ? (
                            <FeatureButton
                              asset={a}
                              hubFeature={hubFeature}
                              busy={featuringId === a._id}
                              onToggle={toggleFeature}
                            />
                          ) : null}
                          <Link
                            className="log-jobs-table__open"
                            to={`/logistics/owner/fleet/${a._id}`}
                          >
                            View
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!pageAssets.length ? (
                  <tr>
                    <td colSpan={6} className="logistics-empty">
                      No equipment matches these filters
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          {showPagination ? (
            <div className="log-jobs-pager" role="navigation" aria-label="Pages">
              <button
                type="button"
                className="logistics-cta logistics-cta--ghost"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <span className="log-jobs-pager__pages">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                className="logistics-cta logistics-cta--ghost"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </button>
            </div>
          ) : null}
        </div>
      ) : !showForm ? (
        <div className="log-fleet-empty">
          <span className="log-fleet-empty__icon" aria-hidden="true">
            <svg
              width="40"
              height="40"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <path d="M3 7h13l5 5v5H3V7Z" />
              <path d="M16 7v5h5" />
              <circle cx="7.5" cy="17.5" r="1.5" />
              <circle cx="17.5" cy="17.5" r="1.5" />
            </svg>
          </span>
          <b>No equipment yet</b>
          <p>Add trucks or plant so customers can search and hire from you.</p>
          <button
            type="button"
            className={`logistics-cta logistics-cta--primary${approvalLocked ? " is-locked" : ""}`}
            onClick={approvalLocked ? undefined : openAdd}
            disabled={approvalLocked}
            title={approvalLocked ? ADD_LOCKED_TITLE : undefined}
          >
            Add your first equipment
          </button>
        </div>
      ) : null}

      <EquipmentPickerModal
        open={equipOpen}
        category={form.category}
        onClose={() => setEquipOpen(false)}
        onSelect={(equipment) =>
          setForm((f) => ({
            ...f,
            equipment,
            subtype: "",
          }))
        }
      />
      <SubtypePickerModal
        open={subtypeOpen}
        category={form.category}
        equipment={form.equipment}
        onClose={() => setSubtypeOpen(false)}
        onSelect={(subtype) => setForm((f) => ({ ...f, subtype }))}
      />
    </LogisticsPageShell>
  );
}

/** Fleet row: pin / unpin a logistic truck as the owner's Hub featured truck (Paid only). */
function FeatureButton({ asset, hubFeature, busy, onToggle }) {
  const eligible = !!hubFeature?.eligible;
  const pinned = eligible && hubFeature?.pinned_asset_id === asset._id;
  const label = !eligible ? "Feature" : pinned ? "Unfeature" : "Feature";
  const title = !eligible
    ? "Paid plan: show this truck in the Hub's Top logistics providers"
    : pinned
      ? "Stop pinning — the Hub will auto-pick your top-rated truck"
      : "Show this truck in the Hub's Top logistics providers";
  return (
    <button
      type="button"
      className={`log-feature-btn${pinned ? " is-on" : ""}${eligible ? "" : " is-locked"}`}
      onClick={() => onToggle(asset, !pinned)}
      disabled={busy}
      title={title}
      aria-pressed={pinned}
    >
      <span aria-hidden="true">{pinned ? "★" : eligible ? "☆" : "🔒"}</span>
      {busy ? "…" : label}
    </button>
  );
}

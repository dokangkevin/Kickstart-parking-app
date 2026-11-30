"use client";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Clock3,
  FileCheck2,
  GripVertical,
  ImagePlus,
  MapPin,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { useApp } from "@/lib/store";
import { getDemoFile, saveDemoFile } from "@/lib/indexed-db";
import { DestinationAutocomplete } from "@/components/destination-autocomplete";
import { ParkingMap } from "@/components/map";
import type { DestinationSuggestion } from "@/lib/geocoding";
type Upload = {
  id: string;
  name: string;
  size: number;
  url: string;
  category: string;
  cover?: boolean;
  progress: number;
};
const steps = [
  "Business",
  "Verification",
  "Parking lot",
  "Photographs",
  "Availability & pricing",
  "Review",
];
const photoCats = ["Entrance", "Lot overview", "Individual spaces"];
const demoInitial = {
  legalName: "Cedar Business Centre Ltd.",
  publicName: "Cedar Business Centre",
  category: "Corporate office",
  registration: "BC-DEMO-48271",
  contact: "Jordan Lee",
  email: "jordan@example.com",
  phone: "604-555-0142",
  website: "https://example.com",
  businessDescription: "A fictional professional services office in Vancouver.",
  address: "1100 E 12th Ave, Vancouver, BC",
  lot: "Cedar Business Centre After-Hours",
  capacity: "14",
  accessible: "1",
  latitude: "49.2584",
  longitude: "-123.0787",
  description: "Well-lit commercial parking near the Broadway corridor.",
  height: "2.1 m",
  size: "Standard passenger vehicles",
  entrance: "Enter from the east lane and follow Vacante signage.",
  rules: "Park only in marked visitor stalls. No overnight storage.",
  privateAccess:
    "Confirmed drivers receive gate instructions with their permit.",
  min: "1.50",
  max: "3.50",
  base: "2.25",
  covered: "false",
  gated: "false",
  lighting: "true",
  dynamicPricing: "true",
};
const connectedInitial = (email: string, name: string) => ({
  legalName: "",
  publicName: "",
  category: "Corporate office",
  registration: "",
  contact: name,
  email,
  phone: "",
  website: "",
  businessDescription: "",
  address: "",
  lot: "",
  capacity: "",
  accessible: "0",
  latitude: "",
  longitude: "",
  description: "",
  height: "2.1 m",
  size: "Standard passenger vehicles",
  entrance: "",
  rules: "",
  privateAccess:
    "Confirmed drivers receive access instructions with their permit.",
  min: "1.50",
  max: "3.50",
  base: "2.25",
  covered: "false",
  gated: "false",
  lighting: "true",
  dynamicPricing: "true",
});
const defaultHours = [0, 6]
  .map((weekday) => ({ weekday, opensAt: "", closesAt: "", isClosed: true }))
  .concat(
    [1, 2, 3, 4, 5].map((weekday) => ({
      weekday,
      opensAt: "09:00",
      closesAt: "17:00",
      isClosed: false,
    })),
  )
  .sort((a, b) => a.weekday - b.weekday);
export default function Onboarding() {
  const {
    role,
    setRole,
    addListing,
    dataMode,
    uploadParkingPhoto,
    uploadBusinessDocument,
    updateProfile,
    profile,
    loadBusinessDraft,
    saveBusinessDraft,
    clearBusinessDraft,
  } = useApp();
  const router = useRouter();
  const loadBusinessDraftRef = useRef(loadBusinessDraft);
  const initial =
    dataMode === "demo"
      ? demoInitial
      : connectedInitial(
          profile.email,
          [profile.firstName, profile.lastName].filter(Boolean).join(" "),
        );
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(initial);
  const [operatingHours, setOperatingHours] = useState(defaultHours);
  const [submissionKey, setSubmissionKey] = useState(() => crypto.randomUUID());
  const [destination, setDestination] = useState<
    DestinationSuggestion | undefined
  >(() =>
    dataMode === "demo"
      ? {
          id: "demo-address",
          label: demoInitial.address,
          secondary: "Vancouver, BC",
          kind: "address",
          lat: Number(demoInitial.latitude),
          lng: Number(demoInitial.longitude),
          source: "photon",
        }
      : undefined,
  );
  const [coordinatesVerified, setCoordinatesVerified] = useState(
    dataMode === "demo",
  );
  const [docs, setDocs] = useState<Upload[]>([]);
  const [photos, setPhotos] = useState<Upload[]>([]);
  const [permission, setPermission] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(async () => {
      if (dataMode === "supabase") {
        try {
          const saved = await loadBusinessDraftRef.current();
          if (saved?.draft) {
            const d = saved.draft as Record<string, unknown>;
            if (d.form)
              setForm((current) => ({
                ...current,
                ...(d.form as typeof form),
              }));
            if (Array.isArray(d.operatingHours))
              setOperatingHours(d.operatingHours as typeof operatingHours);
            if (typeof d.submissionKey === "string")
              setSubmissionKey(d.submissionKey);
            setStep(saved.step || 0);
            setPermission(Boolean(d.permission));
            setCoordinatesVerified(Boolean(d.coordinatesVerified));
            if (d.coordinatesVerified && d.form) {
              const f = d.form as typeof form;
              setDestination({
                id: "saved-draft",
                label: f.address,
                secondary: "Saved verified coordinate",
                kind: "address",
                lat: Number(f.latitude),
                lng: Number(f.longitude),
                source: "photon",
              });
            }
          }
        } catch (reason) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Draft could not be restored.",
          );
        }
        setDraftReady(true);
        return;
      }
      const saved = localStorage.getItem("vacante-onboarding-draft");
      if (saved) {
        try {
          const d = JSON.parse(saved);
          setForm({ ...demoInitial, ...d.form });
          setStep(d.step || 0);
          setPermission(Boolean(d.permission));
          setConfirmed(Boolean(d.confirmed));
          const restore = async (items: Upload[] = []) =>
            (
              await Promise.all(
                items.map(async (item) => {
                  const file = await getDemoFile(item.id).catch(
                    () => undefined,
                  );
                  return file
                    ? {
                        ...item,
                        url: file.type.startsWith("image/")
                          ? URL.createObjectURL(file)
                          : "",
                      }
                    : null;
                }),
              )
            ).filter(Boolean) as Upload[];
          setDocs(await restore(d.docs));
          setPhotos(await restore(d.photos));
        } catch {}
      }
      setDraftReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [dataMode]);
  useEffect(() => {
    if (!draftReady || dataMode === "supabase") return;
    const serialize = (items: Upload[]) =>
      items.map((v) => ({
        id: v.id,
        name: v.name,
        size: v.size,
        url: "",
        category: v.category,
        cover: v.cover,
        progress: v.progress,
      }));
    localStorage.setItem(
      "vacante-onboarding-draft",
      JSON.stringify({
        form,
        step,
        permission,
        confirmed,
        docs: serialize(docs),
        photos: serialize(photos),
      }),
    );
  }, [draftReady, dataMode, form, step, permission, confirmed, docs, photos]);
  useEffect(() => {
    if (!draftReady || dataMode !== "supabase") return;
    queueMicrotask(() => setDirty(true));
    const timer = window.setTimeout(() => {
      void saveBusinessDraft(step, {
        form,
        operatingHours,
        permission,
        coordinatesVerified,
        submissionKey,
      })
        .then(() => setDirty(false))
        .catch((reason) =>
          setError(
            reason instanceof Error
              ? reason.message
              : "Draft could not be saved.",
          ),
        );
    }, 700);
    return () => window.clearTimeout(timer);
  }, [
    draftReady,
    dataMode,
    form,
    operatingHours,
    permission,
    coordinatesVerified,
    submissionKey,
    step,
    saveBusinessDraft,
  ]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const field = (k: keyof typeof form, v: string) =>
    setForm({ ...form, [k]: v });
  const selectAddress = (result: DestinationSuggestion) => {
    setDestination(result);
    setCoordinatesVerified(true);
    setForm((current) => ({
      ...current,
      address: result.label,
      latitude: String(result.lat),
      longitude: String(result.lng),
    }));
    setError("");
  };
  const moveEntrance = useCallback((point: { lat: number; lng: number }) => {
    setDestination((current) =>
      current ? { ...current, ...point } : undefined,
    );
    setCoordinatesVerified(true);
    setForm((current) => ({
      ...current,
      latitude: String(point.lat),
      longitude: String(point.lng),
    }));
  }, []);
  const addFiles = async (
    files: FileList | null,
    kind: "doc" | "photo",
    category = "Additional",
  ) => {
    if (!files) return;
    setError("");
    for (const file of Array.from(files)) {
      const allowed =
        kind === "doc"
          ? ["application/pdf", "image/jpeg", "image/png"]
          : ["image/jpeg", "image/png", "image/webp"];
      if (!allowed.includes(file.type) || file.size > 8 * 1024 * 1024) {
        setError(`${file.name} must be an allowed file under 8 MB.`);
        continue;
      }
      if (kind === "photo" && photos.length >= 10) {
        setError("A listing can contain up to 10 photographs.");
        break;
      }
      const id = `${kind}-${Date.now()}-${Math.random()}`;
      const upload = {
        id,
        name: file.name,
        size: file.size,
        url: file.type.startsWith("image/") ? URL.createObjectURL(file) : "",
        category,
        cover: kind === "photo" && photos.length === 0,
        progress: 15,
      };
      if (kind === "doc")
        setDocs((x) => [...x.filter((d) => d.category !== category), upload]);
      else setPhotos((x) => [...x, upload]);
      try {
        await saveDemoFile(id, file);
        if (kind === "doc")
          setDocs((x) =>
            x.map((v) => (v.id === id ? { ...v, progress: 100 } : v)),
          );
        else
          setPhotos((x) =>
            x.map((v) => (v.id === id ? { ...v, progress: 100 } : v)),
          );
      } catch {
        setError(
          "Preview ready. This browser could not persist the file in IndexedDB.",
        );
      }
    }
  };
  const next = () => {
    setError("");
    if (
      step === 1 &&
      (!["Registration document", "Property authorization"].every((c) =>
        docs.some((d) => d.category === c),
      ) ||
        !permission)
    ) {
      setError(
        "Upload both required private documents and confirm commercial rental permission.",
      );
      return;
    }
    if (step === 2 && !coordinatesVerified) {
      setError(
        "Select the parking address from the geographic suggestions before continuing.",
      );
      return;
    }
    if (
      step === 3 &&
      !photoCats.every((c) => photos.some((p) => p.category === c))
    ) {
      setError(
        "Add an Entrance, Lot overview, and Individual spaces photograph before continuing.",
      );
      return;
    }
    setStep((x) => Math.min(5, x + 1));
  };
  const submit = async () => {
    if (!confirmed) {
      setError("Confirm that the listing accurately represents the property.");
      return;
    }
    const lat = Number(form.latitude),
      lng = Number(form.longitude),
      min = Number(form.min),
      max = Number(form.max),
      base = Number(form.base);
    if (
      !coordinatesVerified ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < 49 ||
      lat > 49.5 ||
      lng < -123.4 ||
      lng > -122.8
    ) {
      setError("Select and verify a parking entrance within Metro Vancouver.");
      return;
    }
    if (!(min > 0 && base >= min && base <= max)) {
      setError("Base price must be within the minimum and maximum rates.");
      return;
    }
    try {
      const listing = await addListing({
        submissionKey,
        legalName: form.legalName,
        publicName: form.publicName,
        category: form.category,
        registrationNumber: form.registration,
        contactName: form.contact,
        contactEmail: form.email,
        phone: form.phone,
        website: form.website,
        businessDescription: form.businessDescription,
        businessAddress: form.address,
        lotName: form.lot,
        address: form.address,
        lat,
        lng,
        coordinatesVerified: true,
        capacity: Number(form.capacity),
        accessibleSpaces: Number(form.accessible),
        covered: form.covered === "true",
        gated: form.gated === "true",
        lighting: form.lighting === "true",
        heightRestriction: form.height,
        vehicleRestrictions: form.size,
        lotDescription: form.description,
        entranceInstructions: form.entrance,
        parkingRules: form.rules,
        privateInstructions: form.privateAccess,
        minRate: min,
        maxRate: max,
        baseRate: base,
        dynamicPricingEnabled: form.dynamicPricing === "true",
        neighborhood: "Vancouver",
        operatingHours,
      });
      if (dataMode === "supabase" && listing) {
        for (const [index, item] of photos.entries()) {
          const file = await getDemoFile(item.id);
          if (file) {
            setPhotos((current) =>
              current.map((value) =>
                value.id === item.id ? { ...value, progress: 55 } : value,
              ),
            );
            await uploadParkingPhoto(
              listing.id,
              file,
              item.category.toLowerCase().replaceAll(" ", "_"),
              Boolean(item.cover || index === 0),
            );
            setPhotos((current) =>
              current.map((value) =>
                value.id === item.id ? { ...value, progress: 100 } : value,
              ),
            );
          }
        }
        if (listing.businessId)
          for (const item of docs) {
            const file = await getDemoFile(item.id);
            if (file) {
              setDocs((current) =>
                current.map((value) =>
                  value.id === item.id ? { ...value, progress: 55 } : value,
                ),
              );
              await uploadBusinessDocument(
                listing.businessId,
                file,
                item.category,
              );
              setDocs((current) =>
                current.map((value) =>
                  value.id === item.id ? { ...value, progress: 100 } : value,
                ),
              );
            }
          }
        await updateProfile({ onboardingComplete: true });
        await clearBusinessDraft();
      }
      if (dataMode === "demo")
        localStorage.removeItem("vacante-onboarding-draft");
      setDirty(false);
      router.push("/business");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Listing submission failed. Your database transaction can be safely retried.",
      );
    }
  };
  if (role !== "business")
    return (
      <main className="guard">
        <h1>List your commercial parking</h1>
        <p>
          {dataMode === "demo"
            ? "Start a demo business session to continue."
            : "Sign in with a verified business account to continue."}
        </p>
        {dataMode === "demo" ? (
          <button className="button" onClick={() => setRole("business")}>
            Continue as Business
          </button>
        ) : (
          <button className="button" onClick={() => router.push("/auth")}>
            Sign in
          </button>
        )}
      </main>
    );
  return (
    <main className="host-onboarding">
      <aside>
        <span className="eyebrow light">Business verification</span>
        <h1>Build a listing drivers can trust.</h1>
        <p>
          {dataMode === "demo"
            ? "Your draft saves automatically in this browser."
            : "Your verified listing is saved securely when submitted."}
        </p>
        <div className="progress-track">
          <i style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
        </div>
        <small>
          {step + 1} of {steps.length} · {steps.length - step - 1} steps
          remaining
        </small>
        <ol>
          {steps.map((s, i) => (
            <li
              className={i === step ? "active" : i < step ? "done" : ""}
              key={s}
            >
              <span>{i < step ? <Check /> : i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
      </aside>
      <section>
        <div className="form-head">
          <span>
            Step {step + 1} of {steps.length}
          </span>
          <h2>{steps[step]}</h2>
        </div>
        {step === 0 && (
          <div className="form-grid">
            <label>
              Legal business name
              <input
                required
                value={form.legalName}
                onChange={(e) => field("legalName", e.target.value)}
              />
            </label>
            <label>
              Public business name
              <input
                required
                value={form.publicName}
                onChange={(e) => field("publicName", e.target.value)}
              />
            </label>
            <label>
              Business category
              <select
                value={form.category}
                onChange={(e) => field("category", e.target.value)}
              >
                <option>Corporate office</option>
                <option>Dental clinic</option>
                <option>Medical office</option>
                <option>Bank</option>
                <option>Retail</option>
                <option>Restaurant</option>
              </select>
            </label>
            <label>
              Registration number
              <input
                required
                value={form.registration}
                onChange={(e) => field("registration", e.target.value)}
              />
            </label>
            <label className="wide">
              Business address
              <input
                required
                value={form.address}
                onChange={(e) => field("address", e.target.value)}
              />
            </label>
            <label>
              Contact person
              <input
                required
                value={form.contact}
                onChange={(e) => field("contact", e.target.value)}
              />
            </label>
            <label>
              Business email
              <input
                required
                type="email"
                value={form.email}
                onChange={(e) => field("email", e.target.value)}
              />
            </label>
            <label>
              Phone
              <input
                required
                value={form.phone}
                onChange={(e) => field("phone", e.target.value)}
              />
            </label>
            <label>
              Website (optional)
              <input
                value={form.website}
                onChange={(e) => field("website", e.target.value)}
              />
            </label>
            <label className="wide">
              Short description
              <textarea
                value={form.businessDescription}
                onChange={(e) => field("businessDescription", e.target.value)}
              />
            </label>
          </div>
        )}
        {step === 1 && (
          <>
            <div className="privacy-callout">
              <ShieldCheck />
              <div>
                <strong>Private verification documents</strong>
                <p>
                  These files are visible only to authorized administrators and
                  never appear on public listings.
                </p>
              </div>
            </div>
            <div className="verification-uploads">
              {[
                [
                  "Registration document",
                  "Business licence or registration certificate",
                ],
                [
                  "Property authorization",
                  "Ownership, lease, or written authorization",
                ],
              ].map(([cat, help]) => (
                <label className="file-drop" key={cat}>
                  <FileCheck2 />
                  <strong>{cat}</strong>
                  <span>{help} · PDF, JPG or PNG · 8 MB max</span>
                  {docs.find((d) => d.category === cat) ? (
                    <div className="file-chip">
                      <Check />
                      {docs.find((d) => d.category === cat)?.name}
                      <small>
                        {(
                          (docs.find((d) => d.category === cat)?.size || 0) /
                          1024 /
                          1024
                        ).toFixed(1)}{" "}
                        MB
                      </small>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setDocs((x) => x.filter((d) => d.category !== cat));
                        }}
                        aria-label={`Remove ${cat}`}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  ) : (
                    <em>Choose a private file</em>
                  )}
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    onChange={(e) => addFiles(e.target.files, "doc", cat)}
                  />
                </label>
              ))}
            </div>
            <label className="confirmation-check">
              <input
                type="checkbox"
                checked={permission}
                onChange={(e) => setPermission(e.target.checked)}
              />
              I confirm this business has permission to commercially rent these
              parking spaces.
            </label>
          </>
        )}
        {step === 2 && (
          <div className="form-grid">
            <label className="wide">
              Parking lot name
              <input
                value={form.lot}
                onChange={(e) => field("lot", e.target.value)}
              />
            </label>
            <label className="wide onboarding-address">
              Parking address
              <DestinationAutocomplete
                value={form.address}
                onChange={(value) => {
                  field("address", value);
                  setCoordinatesVerified(false);
                  setDestination(undefined);
                }}
                onSelect={selectAddress}
                required
              />
              <small>
                Choose a geographic result, then drag the blue entrance pin if
                needed.
              </small>
            </label>
            {destination && (
              <div className="wide entrance-map">
                <ParkingMap
                  lots={[]}
                  selected={undefined}
                  onSelect={() => {}}
                  destination={destination}
                  draggableDestination
                  onDestinationChange={moveEntrance}
                />
                <span>
                  <MapPin />
                  Entrance pin · {Number(form.latitude).toFixed(5)},{" "}
                  {Number(form.longitude).toFixed(5)}
                </span>
              </div>
            )}
            <label>
              Total capacity
              <input
                type="number"
                min="1"
                value={form.capacity}
                onChange={(e) => field("capacity", e.target.value)}
              />
            </label>
            <label>
              Accessible spaces
              <input
                type="number"
                min="0"
                max={form.capacity}
                value={form.accessible}
                onChange={(e) => field("accessible", e.target.value)}
              />
            </label>
            <label>
              Coverage
              <select
                value={form.covered}
                onChange={(e) => field("covered", e.target.value)}
              >
                <option value="false">Outdoor</option>
                <option value="true">Covered</option>
              </select>
            </label>
            <label>
              Access
              <select
                value={form.gated}
                onChange={(e) => field("gated", e.target.value)}
              >
                <option value="false">Ungated</option>
                <option value="true">Gated</option>
              </select>
            </label>
            <label>
              Lighting
              <select
                value={form.lighting}
                onChange={(e) => field("lighting", e.target.value)}
              >
                <option value="true">Lighting available</option>
                <option value="false">No lighting</option>
              </select>
            </label>
            <label>
              Height restriction
              <input
                value={form.height}
                onChange={(e) => field("height", e.target.value)}
              />
            </label>
            <label className="wide">
              Vehicle size restrictions
              <input
                value={form.size}
                onChange={(e) => field("size", e.target.value)}
              />
            </label>
            <label className="wide">
              Description
              <textarea
                value={form.description}
                onChange={(e) => field("description", e.target.value)}
              />
            </label>
            <label className="wide">
              Entrance and exit instructions
              <textarea
                value={form.entrance}
                onChange={(e) => field("entrance", e.target.value)}
              />
            </label>
            <label className="wide">
              Parking rules
              <textarea
                value={form.rules}
                onChange={(e) => field("rules", e.target.value)}
              />
            </label>
            <label className="wide private-field">
              Private gate instructions
              <textarea
                value={form.privateAccess}
                onChange={(e) => field("privateAccess", e.target.value)}
              />
              <small>Never shown publicly; confirmed reservations only.</small>
            </label>
          </div>
        )}
        {step === 3 && (
          <>
            <div className="photo-guidance">
              <ImagePlus />
              <div>
                <h3>Show drivers exactly what to expect</h3>
                <p>
                  Upload 3–10 JPG, PNG or WebP images. Avoid people, license
                  plates, confidential information, and access codes.
                </p>
              </div>
            </div>
            <div className="mandatory-photos">
              {photoCats.map((cat) => (
                <label
                  className={
                    photos.some((p) => p.category === cat)
                      ? "photo-requirement complete"
                      : "photo-requirement"
                  }
                  key={cat}
                >
                  {photos.find((p) => p.category === cat)?.url ? (
                    <Image
                      src={photos.find((p) => p.category === cat)!.url}
                      alt="Upload preview"
                      fill
                      unoptimized
                    />
                  ) : (
                    <UploadCloud />
                  )}
                  <span>
                    <strong>{cat}</strong>
                    <small>
                      {photos.some((p) => p.category === cat)
                        ? "Ready"
                        : "Required"}
                    </small>
                  </span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => addFiles(e.target.files, "photo", cat)}
                  />
                </label>
              ))}
            </div>
            <label
              className="photo-drop"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                addFiles(e.dataTransfer.files, "photo");
              }}
            >
              <UploadCloud />
              <strong>Drag additional photos here</strong>
              <span>or select files · up to 10 total</span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => addFiles(e.target.files, "photo")}
              />
            </label>
            <div className="upload-previews">
              {photos.map((p, i) => (
                <article key={p.id}>
                  {p.url && (
                    <Image
                      src={p.url}
                      alt={`${p.category} preview`}
                      fill
                      unoptimized
                    />
                  )}
                  <div className="photo-actions">
                    <span>
                      <GripVertical />
                      {p.category}
                    </span>
                    <div>
                      <button
                        type="button"
                        onClick={() =>
                          setPhotos((x) =>
                            x.map((v) => ({ ...v, cover: v.id === p.id })),
                          )
                        }
                      >
                        {p.cover ? <Star fill="currentColor" /> : <Star />}
                      </button>
                      <button
                        type="button"
                        disabled={i === 0}
                        onClick={() =>
                          setPhotos((x) => {
                            const n = [...x];
                            [n[i - 1], n[i]] = [n[i], n[i - 1]];
                            return n;
                          })
                        }
                      >
                        <ArrowLeft />
                      </button>
                      <button
                        type="button"
                        disabled={i === photos.length - 1}
                        onClick={() =>
                          setPhotos((x) => {
                            const n = [...x];
                            [n[i + 1], n[i]] = [n[i], n[i + 1]];
                            return n;
                          })
                        }
                      >
                        <ArrowRight />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPhotos((x) => x.filter((v) => v.id !== p.id))
                        }
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                  <i style={{ width: `${p.progress}%` }} />
                </article>
              ))}
            </div>
          </>
        )}
        {step === 4 && (
          <div className="availability-pricing">
            <section className="schedule">
              <Clock3 />
              <h3>Weekly business hours</h3>
              <p>Parking becomes rentable outside these hours.</p>
              {operatingHours.map((hour) => (
                <div key={hour.weekday}>
                  <strong>
                    {
                      [
                        "Sunday",
                        "Monday",
                        "Tuesday",
                        "Wednesday",
                        "Thursday",
                        "Friday",
                        "Saturday",
                      ][hour.weekday]
                    }
                  </strong>
                  <label>
                    <input
                      type="checkbox"
                      checked={hour.isClosed}
                      onChange={(e) =>
                        setOperatingHours((current) =>
                          current.map((value) =>
                            value.weekday === hour.weekday
                              ? { ...value, isClosed: e.target.checked }
                              : value,
                          ),
                        )
                      }
                    />
                    Closed
                  </label>
                  {!hour.isClosed && (
                    <>
                      <input
                        aria-label={`${hour.weekday} opening time`}
                        type="time"
                        value={hour.opensAt}
                        onChange={(e) =>
                          setOperatingHours((current) =>
                            current.map((value) =>
                              value.weekday === hour.weekday
                                ? { ...value, opensAt: e.target.value }
                                : value,
                            ),
                          )
                        }
                      />
                      <span>to</span>
                      <input
                        aria-label={`${hour.weekday} closing time`}
                        type="time"
                        value={hour.closesAt}
                        onChange={(e) =>
                          setOperatingHours((current) =>
                            current.map((value) =>
                              value.weekday === hour.weekday
                                ? { ...value, closesAt: e.target.value }
                                : value,
                            ),
                          )
                        }
                      />
                    </>
                  )}
                </div>
              ))}
            </section>
            <section className="pricing-setup">
              <Sparkles />
              <h3>AI pricing guardrails</h3>
              <div className="form-grid">
                <label>
                  Rentable capacity
                  <input
                    type="number"
                    value={form.capacity}
                    onChange={(e) => field("capacity", e.target.value)}
                  />
                </label>
                <label>
                  Minimum rate
                  <input
                    type="number"
                    step=".25"
                    value={form.min}
                    onChange={(e) => field("min", e.target.value)}
                  />
                </label>
                <label>
                  Base rate
                  <input
                    type="number"
                    step=".25"
                    value={form.base}
                    onChange={(e) => field("base", e.target.value)}
                  />
                </label>
                <label>
                  Maximum rate
                  <input
                    type="number"
                    step=".25"
                    value={form.max}
                    onChange={(e) => field("max", e.target.value)}
                  />
                </label>
                <label>
                  Dynamic pricing
                  <select
                    value={form.dynamicPricing}
                    onChange={(e) => field("dynamicPricing", e.target.value)}
                  >
                    <option value="true">Enabled within limits</option>
                    <option value="false">Use base rate only</option>
                  </select>
                </label>
              </div>
            </section>
          </div>
        )}
        {step === 5 && (
          <div className="listing-review">
            <div className="review-preview">
              <div className="review-photo">
                <Image
                  src={
                    photos.find((p) => p.cover)?.url || "/parking/entrance.jpg"
                  }
                  alt="Listing cover preview"
                  fill
                  unoptimized={Boolean(photos.find((p) => p.cover)?.url)}
                />
                <span>Cover photo</span>
              </div>
              <div>
                <span className="eyebrow">Pending verification</span>
                <h3>{form.lot}</h3>
                <p>
                  <MapPin />
                  {form.address}
                </p>
                <div className="preview-facts">
                  <span>
                    <Building2 />
                    {form.category}
                  </span>
                  <span>
                    <Star />
                    New listing
                  </span>
                  <span>{form.capacity} spaces</span>
                  <strong>
                    CA${form.min}–${form.max}/hr
                  </strong>
                </div>
              </div>
            </div>
            <div className="review-checklist">
              <h3>Submission checklist</h3>
              <span>
                <Check />
                Business information complete
              </span>
              <span>
                <Check />
                {docs.length} private verification documents
              </span>
              <span>
                <Check />
                {photos.length} parking photographs
              </span>
              <span>
                <Check />
                After-hours schedule configured
              </span>
            </div>
            <label className="confirmation-check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I confirm this information and these photographs accurately
              represent the commercial parking property.
            </label>
          </div>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="form-actions">
          <button
            className="button secondary"
            onClick={async () => {
              if (dataMode === "supabase")
                await saveBusinessDraft(step, {
                  form,
                  operatingHours,
                  permission,
                  coordinatesVerified,
                  submissionKey,
                });
              setDirty(false);
              router.push("/");
            }}
          >
            Exit setup · continue later
          </button>
          <button
            className="button secondary"
            disabled={step === 0}
            onClick={() => setStep(step - 1)}
          >
            <ArrowLeft />
            Back
          </button>
          {step < 5 ? (
            <button className="button" onClick={next}>
              Continue
              <ArrowRight />
            </button>
          ) : (
            <button className="button" onClick={submit}>
              Submit for verification
            </button>
          )}
        </div>
      </section>
    </main>
  );
}

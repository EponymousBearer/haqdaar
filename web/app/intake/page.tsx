"use client";
import { useEffect, useState } from "react";
import { get, ngoId } from "@/lib/api";
import { FORMAT_HINT, formatOk } from "@/lib/checks";
import { enqueue } from "@/lib/outbox";
import Icon from "../_ui/icons";
import { Notice, PageHead } from "../_ui/parts";
import { SyncState, useShell } from "../_ui/Shell";

const EMPTY = { name: "", father_name: "", cnic: "", phone: "", address: "", area: "", family_size: "" };
type Field = keyof typeof EMPTY;
const FIELDS: { key: Field; label: string; wide?: boolean; extra?: React.InputHTMLAttributes<HTMLInputElement> }[] = [
  { key: "name", label: "Name (Roman or Urdu)" },
  { key: "father_name", label: "Father / husband name" },
  { key: "cnic", label: "CNIC (13 digits)", extra: { inputMode: "numeric", placeholder: "42101-1234567-1" } },
  { key: "phone", label: "Phone", extra: { inputMode: "tel", placeholder: "0321-1234567" } },
  { key: "address", label: "Address", wide: true },
  { key: "area", label: "Area" },
  { key: "family_size", label: "Family size", extra: { inputMode: "numeric" } },
];
const KINDS = [["food", "Food", "کھانا"], ["ration", "Ration", "راشن"], ["medical", "Medical", "طبی"]];

/** Shrink the photo on the phone: a 4 MB camera image becomes ~200 KB before it is queued. */
async function shrink(file: File, max = 1400): Promise<string> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

export default function Intake() {
  const { refresh } = useShell();
  const [locations, setLocations] = useState<any[]>([]);
  const [locationId, setLocationId] = useState<number>(1);
  const [kind, setKind] = useState("food");
  const [form, setForm] = useState({ ...EMPTY });
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [photo, setPhoto] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  useEffect(() => {
    // Locations are cached so the form still works with no signal.
    const key = `locations-${ngoId()}`;
    const use = (l: any[]) => { setLocations(l); if (l[0]) setLocationId(l[0].id); };
    const cached = localStorage.getItem(key);
    if (cached) use(JSON.parse(cached));
    get(`/locations?ngo_id=${ngoId()}`).then((l) => { use(l); localStorage.setItem(key, JSON.stringify(l)); }).catch(() => {});
  }, []);

  const pick = async (f?: File) => {
    if (!f) return;
    try { setPhoto(await shrink(f)); setNote(null); }
    catch { setNote({ tone: "warn", text: "That file could not be opened as a photo. Take the photo again, or type the form." }); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasTyped = Object.values(form).some((v) => v.trim() !== "");
    if (!photo && !hasTyped) { setNote({ tone: "warn", text: "Add a photo or fill in the form." }); return; }
    const body: any = { ngo_id: ngoId(), location_id: locationId, kind };
    if (photo) body.photo_b64 = photo; else body.fields = { ...form, need: kind };
    await enqueue("/requests", body, photo ? "Form photo" : form.name || "Typed form");
    setForm({ ...EMPTY }); setTouched({}); setPhoto(null);
    setNote({ tone: "ok", text: "Saved on this phone. It will send as soon as there is signal." });
    window.scrollTo({ top: 0 });
    refresh();
  };

  // A hint only. An unusual number is still saved, because the paper may really say that.
  const odd = (k: Field) => !!touched[k] && form[k].trim() !== "" && !formatOk(k, form[k]);

  return (
    <form onSubmit={submit} className="intake">
      <PageHead title="Intake" urdu="درخواست">Take a photo of the paper form, or type it in.</PageHead>
      <div className="only-mobile"><SyncState /></div>
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}

      <div className="intake-top">
        <div className="field">
          <label htmlFor="location">Location</label>
          <select id="location" value={locationId} onChange={(e) => setLocationId(Number(e.target.value))}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <fieldset className="field">
          <legend>Need</legend>
          <div className="segments">
            {KINDS.map(([v, en, ur]) => (
              <label key={v}>
                <input type="radio" name="kind" value={v} checked={kind === v} onChange={() => setKind(v)} />
                <span>{en}<span className="ur" lang="ur">{ur}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="intake-main" data-photo={!!photo || undefined}>
        {photo ? (
          <figure className="photo">
            <img src={photo} alt="Form preview" />
            <figcaption>
              <span>The reader will fill in the fields from this photo. You check them in Requests before anything is decided.</span>
              <button type="button" onClick={() => setPhoto(null)}>Remove photo</button>
            </figcaption>
          </figure>
        ) : (
          <>
            <label className="drop">
              <input type="file" accept="image/*" capture="environment" aria-label="Photo of the form" onChange={(e) => pick(e.target.files?.[0])} />
              <span className="drop-icon"><Icon name="camera" size={32} /></span>
              <strong>Photo of the form</strong>
              <span>Lay the paper flat and fill the frame.</span>
            </label>
            <section className="panel" aria-labelledby="typed">
              <h2 id="typed">Or type it</h2>
              <div className="fields">
                {FIELDS.map(({ key, label, wide, extra }) => (
                  <div className="field" data-wide={wide} key={key}>
                    <label htmlFor={key}>{label}</label>
                    <input id={key} name={key} autoComplete="off" dir="auto" className={odd(key) ? "low" : undefined} aria-describedby={odd(key) ? `${key}-hint` : undefined}
                      value={form[key]} onBlur={() => setTouched((t) => ({ ...t, [key]: true }))}
                      onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...extra} />
                    {odd(key) ? <span className="hint" id={`${key}-hint`}>Check this: {FORMAT_HINT[key]}</span> : null}
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>

      <div className="savebar"><button className="primary lg" type="submit">Save request</button></div>
    </form>
  );
}

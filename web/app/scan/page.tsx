"use client";
import { useEffect, useRef, useState } from "react";
import nacl from "tweetnacl";
import { get, ngoId } from "@/lib/api";
import { enqueue } from "@/lib/outbox";
import Icon from "../_ui/icons";
import { Notice, PageHead } from "../_ui/parts";
import { SyncState, useShell } from "../_ui/Shell";

const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Check the signature on the phone. No network, no database lookup. */
function verify(pass: string, publicKey: string): any | null {
  const [m, s] = pass.trim().split(".");
  if (!m || !s) return null;
  try {
    const msg = fromB64u(m);
    if (!nacl.sign.detached.verify(msg, fromB64u(s), fromB64u(publicKey))) return null;
    return JSON.parse(new TextDecoder().decode(msg));
  } catch {
    return null;
  }
}

export default function Scan() {
  const { refresh } = useShell();
  const [key, setKey] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState<{ ok: boolean; payload?: any } | null>(null);
  const [locationId, setLocationId] = useState(1);
  const [locations, setLocations] = useState<any[]>([]);
  const [note, setNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setScanning(false);
  };

  useEffect(() => {
    // The public key is cached, so passes verify offline after the first visit.
    const cached = localStorage.getItem("pass-key");
    if (cached) setKey(cached);
    get("/pass/public-key").then((k) => { setKey(k.key); localStorage.setItem("pass-key", k.key); }).catch(() => {});
    const use = (l: any[]) => { setLocations(l); if (l[0]) setLocationId(l[0].id); };
    const l = localStorage.getItem(`locations-${ngoId()}`);
    if (l) use(JSON.parse(l));
    get(`/locations?ngo_id=${ngoId()}`).then(use).catch(() => {});
    return () => stream.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const check = (value: string) => {
    if (!key) { setNote({ tone: "warn", text: "Open this page once with signal so the verification key can be saved." }); return; }
    const payload = verify(value, key);
    setResult(payload ? { ok: true, payload } : { ok: false });
    setNote(null);
  };

  // Camera scanning uses the browser's built-in BarcodeDetector (Chrome on Android).
  // The camera needs HTTPS or localhost; over plain http on a phone, paste the code instead.
  const startCamera = async () => {
    const Detector = (window as any).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices) { setNote({ tone: "warn", text: "Camera scanning is not available in this browser. Paste the pass text instead." }); return; }
    setResult(null); setNote(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    } catch {
      setNote({ tone: "warn", text: "The camera could not be opened. Allow camera access in the browser, or paste the pass text." });
      return;
    }
    setScanning(true);
    const v = video.current!;
    v.srcObject = stream.current;
    await v.play().catch(() => {});
    const detector = new Detector({ formats: ["qr_code"] });
    const loop = async () => {
      if (!v.srcObject) return;
      const codes = await detector.detect(v).catch(() => []);
      if (codes[0]?.rawValue) {
        stopCamera();
        setText(codes[0].rawValue);
        check(codes[0].rawValue);
        return;
      }
      requestAnimationFrame(loop);
    };
    loop();
  };

  const deliver = async () => {
    await enqueue("/deliveries", { pass: text.trim(), location_id: locationId, kind: "food", ngo_id: ngoId() }, "Delivery");
    setNote({ tone: "ok", text: "Delivery saved on this phone. It will send as soon as there is signal." });
    setResult(null); setText("");
    refresh();
  };

  const p = result?.payload;
  return (
    <div className="narrow">
      <PageHead title="Scan pass">The signature is checked on this phone, so it works with no signal. A repeat on the same day is caught when the delivery syncs.</PageHead>
      <div className="only-mobile"><SyncState /></div>
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}

      {!result?.ok ? (
        <div className="scanner">
          <div className="viewfinder" data-live={scanning || undefined}>
            <video ref={video} muted playsInline aria-label="Camera view" />
            <span className="frame" aria-hidden="true" />
            {scanning
              ? <button onClick={stopCamera}>Stop camera</button>
              : <button className="primary lg" onClick={startCamera}><Icon name="camera" />Scan with camera</button>}
          </div>
          <form className="paste" onSubmit={(e) => { e.preventDefault(); check(text); }}>
            <div className="field">
              <label htmlFor="pass">Or paste the pass text</label>
              <input id="pass" autoComplete="off" spellCheck={false} placeholder="Pass text" value={text} onChange={(e) => { setText(e.target.value); setResult(null); }} />
            </div>
            <button disabled={!text.trim()}>Verify</button>
          </form>
        </div>
      ) : null}

      {result && !result.ok ? <Notice tone="bad" title="Not a valid Haqdaar Pass">The signature does not match. Do not record a delivery on this pass.</Notice> : null}

      {result?.ok ? (
        <div className="slip-wrap">
          <div className="slip verdict">
            <div className="slip-stub" role="status">
              <span className="verdict-mark"><Icon name="check" size={30} /></span>
              <span><strong>Valid pass</strong><span>Signed by Haqdaar</span></span>
            </div>
            <div className="slip-body">
              <dl className="facts">
                <div><dt>Family size</dt><dd className="fact-lead">{p.s ?? "not recorded"}</dd></div>
                <div><dt>Area</dt><dd className="fact-lead" dir="auto">{p.a ?? "not recorded"}</dd></div>
                <div><dt>Registered with</dt><dd>{p.n}</dd></div>
                <div><dt>Issued</dt><dd>{new Date(p.iat * 1000).toLocaleString()}</dd></div>
                <div data-wide><dt>Family ID</dt><dd><code>{p.h}</code></dd></div>
              </dl>
              <div className="field">
                <label htmlFor="deliver-at">Delivered at</label>
                <select id="deliver-at" value={locationId} onChange={(e) => setLocationId(Number(e.target.value))}>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
              <div className="actions">
                <button className="primary lg" onClick={deliver}>Record delivery</button>
                <button className="lg" onClick={() => { setResult(null); setText(""); }}>Scan another</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

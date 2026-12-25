"use client";
import { useEffect, useState } from "react";
import { NGOS, ngoId } from "@/lib/api";

/** Lets one person play both organisations. A demo aid, not a login. */
export default function NgoSwitcher() {
  const [ngo, setNgo] = useState("saylani");
  useEffect(() => setNgo(ngoId()), []);
  return (
    <label className="ngo" data-other={ngo !== "saylani" || undefined}>
      <span>Acting as</span>
      <select value={ngo} onChange={(e) => { localStorage.setItem("ngo", e.target.value); window.location.reload(); }}>
        {NGOS.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
      </select>
    </label>
  );
}

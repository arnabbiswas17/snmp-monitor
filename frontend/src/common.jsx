import { useEffect, useState } from "react";

export const IN_COLOR = "#0f766e";
export const OUT_COLOR = "#c2410c";

export const pad = (n) => String(n).padStart(2, "0");

export function fmtBps(v) {
  if (v == null || isNaN(v)) return "-";
  const u = ["bps", "Kbps", "Mbps", "Gbps", "Tbps"];
  let i = 0;
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
  return `${v.toFixed(v >= 100 ? 0 : 2)} ${u[i]}`;
}

export function fmtBytes(v) {
  if (v == null || isNaN(v)) return "-";
  const u = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 ? 0 : 2)} ${u[i]}`;
}

export function fmtClock(t, withSec) {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}${withSec ? ":" + pad(d.getSeconds()) : ""}`;
}

export function fmtDateTime(t) {
  const d = new Date(t);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${fmtClock(t, false)}`;
}

export function Legend({ items }) {
  return (
    <div className="legend">
      {items.map(([c, label, dashed]) => (
        <span key={label}>
          <i style={{
            background: dashed ? "transparent" : c,
            borderTop: dashed ? `2px dashed ${c}` : "none",
          }} />
          {label}
        </span>
      ))}
    </div>
  );
}

// epoch ms -> value for <input type="datetime-local"> (local time)
export function toInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// a turning circle with the seconds waited so far
export function Spinner({ text, hint }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="spin-box" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <div>
        <div className="strong">{text} <span className="muted">· {sec} s</span></div>
        {hint && <div className="muted">{hint}</div>}
      </div>
    </div>
  );
}

/* ---------- time range: presets ending now, or a fixed From / To ---------- */
export const RANGES = [
  { label: "1 h", sec: 3600 },
  { label: "6 h", sec: 6 * 3600 },
  { label: "24 h", sec: 86400 },
  { label: "7 d", sec: 7 * 86400 },
  { label: "30 d", sec: 30 * 86400 },
  { label: "1 y", sec: 365 * 86400 },
];

export function useTimeRange(initial = 86400) {
  const [range, setRange] = useState(initial);
  const [custom, setCustom] = useState(null);   // {start, end} in seconds; null = preset ending now
  const [tick, setTick] = useState(() => Date.now());
  const end = custom ? custom.end : Math.floor(tick / 1000);
  const start = custom ? custom.start : end - range;
  const refresh = () => setTick(Date.now());
  const preset = (sec) => { setRange(sec); setCustom(null); refresh(); };
  const shift = (dir) => {
    const span = end - start;
    const ns = start + dir * span, ne = end + dir * span;
    if (ne >= Math.floor(Date.now() / 1000)) { setRange(span); setCustom(null); refresh(); }
    else setCustom({ start: ns, end: ne });
  };
  return { range, custom, tick, start, end, refresh, preset, shift, setCustom };
}

export function RangePicker({ t, children }) {
  const [fromStr, setFromStr] = useState("");
  const [toStr, setToStr] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    setFromStr(toInput(t.start * 1000));
    setToStr(toInput(t.end * 1000));
  }, [t.range, t.custom]); // eslint-disable-line react-hooks/exhaustive-deps

  function apply(e) {
    e.preventDefault();
    const s = Math.floor(new Date(fromStr).getTime() / 1000), en = Math.floor(new Date(toStr).getTime() / 1000);
    if (isNaN(s) || isNaN(en)) { setErr("Pick both a From and a To date"); return; }
    if (s >= en) { setErr("From must be before To"); return; }
    setErr("");
    t.setCustom({ start: s, end: en });
  }

  return (
    <div className="range-box">
      <div className="toolbar">
        <div className="seg">
          {RANGES.map((r) => (
            <button key={r.sec} className={!t.custom && r.sec === t.range ? "on" : ""} onClick={() => t.preset(r.sec)}>{r.label}</button>
          ))}
        </div>
        {children}
      </div>
      <form className="range-row" onSubmit={apply}>
        <button type="button" className="chip" onClick={() => t.shift(-1)} title="Shift the time span back">◀</button>
        <label>From
          <input className="field" type="datetime-local" value={fromStr} max={toStr} onChange={(e) => setFromStr(e.target.value)} />
        </label>
        <label>To
          <input className="field" type="datetime-local" value={toStr} min={fromStr} onChange={(e) => setToStr(e.target.value)} />
        </label>
        <button type="submit" className={`chip ${t.custom ? "on" : ""}`}>Apply</button>
        <button type="button" className="chip" onClick={() => t.shift(1)} title="Shift the time span forward">▶</button>
        {t.custom && <button type="button" className="chip" onClick={() => t.preset(t.range)}>Back to live</button>}
        {err && <span className="bad">{err}</span>}
      </form>
    </div>
  );
}

/* ---------- In / Out wording ----------
   In / Out are as seen on MISL's router. On a provider link, In is what MISL downloads from the provider;
   on a customer (downstream) link, In is what the customer uploads. The words in brackets say this. */
export const DIR = {
  provider: { in: "Download", out: "Upload" },
  customer: { in: "Upload", out: "Download" },
};
export const IN_P = "In (Download)", OUT_P = "Out (Upload)";     // providers
export const IN_C = "In (Upload)", OUT_C = "Out (Download)";     // customers / downstream

// "provider" for provider links (and the Getting list), "customer" for the Providing list, otherwise null
export function sideOf(n, names, groups) {
  if (names?.[n] || groups?.getting?.includes(n) || groups?.cache?.includes(n)) return "provider";
  if (groups?.providing?.includes(n)) return "customer";
  return null;
}
// "Incoming (Download)" etc.; plain when the side of the link is not known
export function dirLabel(word, dir, side) {
  return DIR[side] ? `${word} (${DIR[side][dir]})` : word;
}

/* ---------- provider names for interfaces ---------- */
// {iface: {provider, group, label}} from /api/providers
export function nameMap(prov) {
  const m = {};
  for (const g of prov?.groups || []) {
    for (const p of g.providers) {
      for (const lk of p.links) m[lk.iface] = { provider: p.name, group: g.name, label: lk.label };
    }
  }
  return m;
}

// "SCL · Primary" for provider links, otherwise the router's description, otherwise the interface name
export function displayName(n, names, ifaces) {
  const p = names[n];
  if (p) return p.label && p.label !== n ? `${p.provider} · ${p.label}` : p.provider;
  return ifaces?.[n]?.desc || n;
}

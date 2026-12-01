import { useEffect, useMemo, useState } from "react";
import {
  Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  IN_C, IN_COLOR, IN_P, OUT_C, OUT_COLOR, OUT_P, Legend, displayName, fmtBps, fmtClock, fmtDateTime, toInput,
} from "./common.jsx";

const CACHE_COLOR = "#7c3aed";
const RANGES = [
  { label: "6 h", hours: 6 },
  { label: "24 h", hours: 24 },
  { label: "7 d", hours: 168 },
  { label: "30 d", hours: 720 },
];
const ACTIVE_BPS = 1e6; // interfaces below this are listed as idle

const val = (ifaces, n, key) => ifaces[n]?.[key] || 0;
const total = (ifaces, names, key) => names.reduce((s, n) => s + val(ifaces, n, key), 0);

function Card({ color, label, value, sub }) {
  return (
    <div className="card">
      <span className="card-label"><span className="dot" style={{ background: color }} />{label}</span>
      <strong>{fmtBps(value)}</strong>
      {sub && <span className="muted">{sub}</span>}
    </div>
  );
}

// one list (getting / providing / cache): the counted direction is bold
function GroupTable({ title, hint, names, ifaces, dir, onOpen, labels }) {
  const [showIdle, setShowIdle] = useState(false);
  const key = dir === "in" ? "in_avg_bps" : "out_avg_bps";
  const other = dir === "in" ? "out_avg_bps" : "in_avg_bps";
  const sorted = [...names].sort((a, b) => val(ifaces, b, key) - val(ifaces, a, key));
  const idle = sorted.filter((n) => val(ifaces, n, key) < ACTIVE_BPS).length;
  const rows = showIdle ? sorted : sorted.filter((n) => val(ifaces, n, key) >= ACTIVE_BPS || !ifaces[n]);
  const sum = total(ifaces, names, key);
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          <p className="muted">{hint}</p>
        </div>
        <span className="count">{names.length - idle} active / {names.length}</span>
      </div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Name</th><th>Interface</th>
              <th className="num" title="Counted in the total">{dir === "in" ? `${IN_P} · counted` : `${OUT_C} · counted`}</th>
              <th className="num">{dir === "in" ? OUT_P : IN_C}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => {
              const found = !!ifaces[n];
              const v = val(ifaces, n, key);
              return (
                <tr key={n} className={v < ACTIVE_BPS ? "idle" : ""}>
                  <td>
                    {found
                      ? <button className="link" onClick={() => onOpen(n)}>{displayName(n, labels, ifaces)}</button>
                      : <span className="bad" title="Not found on the device">{displayName(n, labels, ifaces)} ?</span>}
                  </td>
                  <td className="desc"><code>{n}</code>{labels[n] && ifaces[n]?.desc ? <span className="muted"> {ifaces[n].desc}</span> : ""}</td>
                  <td className="num strong">{fmtBps(v)}</td>
                  <td className="num">{fmtBps(val(ifaces, n, other))}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {idle > 0 && (
              <tr className="more">
                <td colSpan={4}>
                  <button className="link" onClick={() => setShowIdle(!showIdle)}>
                    {showIdle ? "Hide idle interfaces" : `Show ${idle} idle interface${idle > 1 ? "s" : ""} (under 1 Mbps)`}
                  </button>
                </td>
              </tr>
            )}
            <tr>
              <td colSpan={2}>Total</td>
              <td className="num strong">{fmtBps(sum)}</td>
              <td className="num">{fmtBps(total(ifaces, names, other))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function History({ groups }) {
  const hasP = groups.providing.length > 0, hasC = groups.cache.length > 0;
  const [hours, setHours] = useState(24);
  const [custom, setCustom] = useState(null);  // {start, end} in ms, or null = preset
  const [draft, setDraft] = useState(() => ({ from: toInput(Date.now() - 86400000), to: toInput(Date.now()) }));
  const [draftErr, setDraftErr] = useState("");
  const [data, setData] = useState(null);

  useEffect(() => {
    let alive = true;
    const q = custom
      ? `start=${Math.floor(custom.start / 1000)}&end=${Math.floor(custom.end / 1000)}`
      : `hours=${hours}`;
    const load = () => fetch(`/api/summary?${q}`).then((r) => r.json())
      .then((d) => alive && setData(d)).catch(() => {});
    setData(null);
    load();
    const id = custom ? null : setInterval(load, 60000);  // a fixed range does not change
    return () => { alive = false; clearInterval(id); };
  }, [hours, custom]);

  const pickPreset = (h) => {
    setHours(h);
    setCustom(null);
    setDraft({ from: toInput(Date.now() - h * 3600000), to: toInput(Date.now()) });
    setDraftErr("");
  };
  const applyDraft = () => {
    const f = new Date(draft.from).getTime();
    const t = new Date(draft.to).getTime();
    if (isNaN(f) || isNaN(t) || t <= f) { setDraftErr("Invalid range (From must be before To)"); return; }
    setDraftErr("");
    setCustom({ start: f, end: t });
  };

  const pts = data?.points || [];
  const stats = useMemo(() => {
    if (!pts.length) return null;
    const avg = (k) => pts.reduce((s, p) => s + p[k], 0) / pts.length;
    const max = (k) => Math.max(...pts.map((p) => p[k]));
    return { gAvg: avg("getting_in"), gMax: max("getting_in"), pAvg: avg("providing_out"), pMax: max("providing_out") };
  }, [pts]);
  const long = (custom ? (custom.end - custom.start) / 3600000 : hours) > 24;

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>History</h2>
          <p className="muted">{hasP ? "Getting (Download from providers) vs Providing (customers' Download)" : "Getting (Download from providers)"}, from the stored 5-minute data</p>
        </div>
        <div className="seg">
          {RANGES.map((r) => (
            <button key={r.hours} className={!custom && r.hours === hours ? "on" : ""} onClick={() => pickPreset(r.hours)}>{r.label}</button>
          ))}
        </div>
      </div>
      <div className="range-row">
        <label>From
          <input className="field" type="datetime-local" value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
        </label>
        <label>To
          <input className="field" type="datetime-local" value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
        </label>
        <button className="chip on" onClick={applyDraft}>Show</button>
        {custom && <button className="chip" onClick={() => pickPreset(hours)}>Back to live</button>}
        {custom && <span>{fmtDateTime(custom.start)} → {fmtDateTime(custom.end)}</span>}
        {draftErr && <span className="bad">{draftErr}</span>}
      </div>
      <Legend items={[[IN_COLOR, "Getting (Download)"], ...(hasP ? [[OUT_COLOR, "Providing (customers' Download)"]] : []), ...(hasC ? [[CACHE_COLOR, "Cache", true]] : [])]} />
      <div className="chart">
        {pts.length > 1 ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={pts} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
              <CartesianGrid stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]}
                tickFormatter={(t) => (long ? fmtDateTime(t) : fmtClock(t))} stroke="#64748b" fontSize={12} minTickGap={50} />
              <YAxis tickFormatter={fmtBps} stroke="#64748b" fontSize={12} width={96} />
              <Tooltip labelFormatter={(t) => fmtDateTime(t)} formatter={(v, n) => [fmtBps(v), n]} />
              <Area type="monotone" dataKey="getting_in" name="Getting (Download)" stroke={IN_COLOR} strokeWidth={2}
                fill={IN_COLOR} fillOpacity={0.12} isAnimationActive={false} dot={false} />
              {hasP && <Area type="monotone" dataKey="providing_out" name="Providing (customers' Download)" stroke={OUT_COLOR} strokeWidth={2}
                fill={OUT_COLOR} fillOpacity={0.08} isAnimationActive={false} dot={false} />}
              {hasC && <Line type="monotone" dataKey="cache_in" name="Cache" stroke={CACHE_COLOR} strokeWidth={1.5}
                strokeDasharray="5 4" isAnimationActive={false} dot={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <div className="empty">{data ? "No stored data for this range yet" : "Loading..."}</div>
        )}
      </div>
      {stats && (
        <div className="totals">
          <span>Getting: avg <b>{fmtBps(stats.gAvg)}</b> · peak <b>{fmtBps(stats.gMax)}</b></span>
          {hasP && <span>Providing: avg <b>{fmtBps(stats.pAvg)}</b> · peak <b>{fmtBps(stats.pMax)}</b></span>}
        </div>
      )}
    </section>
  );
}

export default function Summary({ ifaces, groups, names: labels = {}, onOpen }) {
  if (!groups) return <div className="panel"><p className="muted">Loading...</p></div>;
  const configured = groups.getting.length || groups.providing.length;
  if (!configured) {
    return (
      <section className="panel">
        <h2>Getting is not configured</h2>
        <p className="muted">
          Set <code>GETTING_IFACES</code> (and optionally <code>PROVIDING_IFACES</code>, <code>CACHE_IFACES</code>,{" "}
          <code>EXCLUDED_IFACES</code>) in config.env, then restart the app. See config.env.example.
        </p>
      </section>
    );
  }
  const g = groups;
  return (
    <>
      {g.warnings.map((w) => <div key={w} className="warn">{w}</div>)}

      <p className="muted">Live figures are 60-second averages per interface, refreshed every 10 seconds.</p>

      <section className="cards">
        <Card color={IN_COLOR} label="Getting (Download from providers)" value={total(ifaces, g.getting, "in_avg_bps")}
          sub={`Out (Upload) to providers: ${fmtBps(total(ifaces, g.getting, "out_avg_bps"))}`} />
        {g.providing.length > 0 && (
          <Card color={OUT_COLOR} label="Providing (customers' Download)" value={total(ifaces, g.providing, "out_avg_bps")}
            sub={`In (Upload) from customers: ${fmtBps(total(ifaces, g.providing, "in_avg_bps"))}`} />
        )}
        {g.cache.length > 0 && (
          <Card color={CACHE_COLOR} label="Cache (Download from GGC / CDN)" value={total(ifaces, g.cache, "in_avg_bps")}
            sub={`${g.cache.length} interfaces`} />
        )}
      </section>

      <History groups={g} />

      <div className={g.providing.length > 0 ? "grid" : "stack"}>
        <div className="stack">
          <GroupTable title="Getting" hint="Provider links - In (Download) is counted" names={g.getting}
            ifaces={ifaces} dir="in" onOpen={onOpen} labels={labels} />
          {g.cache.length > 0 && (
            <GroupTable title="Cache" hint="Cache / CDN links - In (Download), shown separately" names={g.cache}
              ifaces={ifaces} dir="in" onOpen={onOpen} labels={labels} />
          )}
        </div>
        {g.providing.length > 0 && (
          <GroupTable title="Providing" hint="Downstream / customer links - Out (Download to customers) is counted" names={g.providing}
            ifaces={ifaces} dir="out" onOpen={onOpen} labels={labels} />
        )}
      </div>

    </>
  );
}

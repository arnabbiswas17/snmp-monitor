import { useEffect, useState } from "react";
import { IN_P, OUT_P, RangePicker, Spinner, fmtBps, fmtDateTime, useTimeRange } from "./common.jsx";

const METRICS = [
  { key: "current", label: "Current" },
  { key: "average", label: "Average" },
  { key: "peak", label: "Maximum" },
];
const REFRESH_MS = 60000;
const KIND_COUNT = { group: "provider", provider: "link" };

export default function Providers({ onOpen }) {
  const t = useTimeRange(86400);
  const [metric, setMetric] = useState("average");
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // ranges ending now follow the clock (new 5-minute data, and Current every minute)
  useEffect(() => {
    if (t.custom) return undefined;
    const id = setInterval(t.refresh, REFRESH_MS);
    return () => clearInterval(id);
  }, [t.custom]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let alive = true;
    setBusy(true);
    setErr("");
    fetch(`/api/provider-totals?start=${t.start}&end=${t.end}`).then((r) => r.json())
      .then((d) => { if (!alive) return; if (d.error) setErr(d.error); else setRes(d); })
      .catch(() => alive && setErr("Cannot reach the backend"))
      .finally(() => alive && setBusy(false));
    return () => { alive = false; };
  }, [t.start, t.end]);

  const fmt = (st, dir) => (st ? fmtBps(st[dir][metric]) : "-");

  // tree rows: group > provider > link; a row's key is its path ("IPT", "IPT/SCL", "IPT/SCL/Primary")
  const rows = [];
  if (res) {
    const walk = (n, depth, path, last) => {
      const key = [...path, n.name].join("/");
      rows.push({ n, depth, key, path, last });
      n.children.forEach((c, i) => walk(c, depth + 1, [...path, n.name], i === n.children.length - 1));
    };
    res.groups.forEach((g) => walk(g, 0, [], false));
  }

  // selection: a selected row includes everything under it
  const [ticked, setTicked] = useState([]);
  const ancestors = (path) => path.map((_, i) => path.slice(0, i + 1).join("/"));
  const viaParent = (r) => ancestors(r.path).some((a) => ticked.includes(a));
  const picked = rows.filter((r) => ticked.includes(r.key) && !viaParent(r));
  const pickKey = picked.map((r) => r.key).join("|");
  const toggle = (r) => setTicked((cur) => (cur.includes(r.key) ? cur.filter((x) => x !== r.key)
    : [...cur.filter((x) => !x.startsWith(`${r.key}/`)), r.key]));

  const [selRes, setSelRes] = useState(null);
  const [selBusy, setSelBusy] = useState(false);
  const [selErr, setSelErr] = useState("");
  useEffect(() => {
    setSelErr("");
    if (picked.length < 2) { setSelRes(null); setSelBusy(false); return undefined; }
    let alive = true;
    const qs = new URLSearchParams({ start: res.start, end: res.end });
    [...new Set(picked.flatMap((r) => r.n.ifaces))].forEach((i) => qs.append("iface", i));
    setSelBusy(true);
    fetch(`/api/provider-totals/selection?${qs}`).then((r) => r.json())
      .then((d) => { if (!alive) return; if (d.error) setSelErr(d.error); else setSelRes(d); })
      .catch(() => alive && setSelErr("Cannot reach the backend"))
      .finally(() => alive && setSelBusy(false));
    return () => { alive = false; };
  }, [pickKey, res?.start, res?.end]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalStats = picked.length === 1 ? picked[0].n.stats : picked.length > 1 ? selRes?.stats : res?.total?.stats;
  const s = res?.total?.stats;
  const openRow = (n, title) => onOpen(n.ifaces, title);
  const rowTitle = (r) => (r.n.kind === "link" ? `${r.path[1]} · ${r.n.name}` : r.n.name);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Provider bandwidth</h2>
          <p className="muted">Measured directly on {res?.router || "the router"} over SNMP</p>
        </div>
        <RangePicker t={t}>
          <div className="seg">
            {METRICS.map((m) => (
              <button key={m.key} className={m.key === metric ? "on" : ""} onClick={() => setMetric(m.key)}>{m.label}</button>
            ))}
          </div>
        </RangePicker>
      </div>

      <p className="muted">
        <b>{IN_P}</b> = traffic MISL receives from the provider, <b>{OUT_P}</b> = traffic MISL sends to it.
        {" "}Each total adds up its links per 5-minute step, so Maximum is of the combined traffic.
        {" "}{metric === "current" ? "Current = the last 60 seconds." : "Values in bits/s."}
        {s?.from && <> Stored data {fmtDateTime(s.from)} … {fmtDateTime(s.to)}.</>}
      </p>

      {busy && !res && <Spinner text="Loading provider totals…" />}
      {err && <div className="error">{err}</div>}
      {res && !s?.steps && metric !== "current" && (
        <div className="warn">No stored 5-minute data in this period yet. The app stores a new step every 5 minutes.</div>
      )}

      {res && (
        <div className={`tbl-wrap ${busy ? "loading" : ""}`}>
          <div className={`tick-bar ${picked.length ? "on" : ""}`}>
            {picked.length ? (
              <>
                <span className="strong">Selected</span>
                {picked.map((r) => <span key={r.key} className="tag sel">{rowTitle(r)}</span>)}
                <span className="muted">The last row is the total of these only.</span>
                <button className="chip" onClick={() => setTicked([])}>Clear selection</button>
              </>
            ) : (
              <span className="muted">Click a group, a provider or a link to see only its total in the last row. Click several to add them up.</span>
            )}
          </div>
          <table className="tbl totals ptree">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Interface</th>
                <th className="num">{IN_P}</th>
                <th className="num">{OUT_P}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const { n, depth, key, last } = r;
                const via = viaParent(r);
                const on = ticked.includes(key) || via;
                const dim = picked.length > 0 && !on;
                return (
                  <tr key={key} className={`${n.kind} selectable ${on ? "picked" : ""} ${via ? "via-group" : ""} ${dim ? "unpicked" : ""}`}
                    tabIndex={0} aria-selected={on} aria-label={`${on ? "Unselect" : "Select"} ${rowTitle(r)}`}
                    title={via ? "Included in the selected row above" : on ? "Click to unselect" : `Click to show only the total of ${rowTitle(r)}`}
                    onClick={() => !via && toggle(r)}
                    onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); if (!via) toggle(r); } }}>
                    <td className={`pname depth-${depth}`}>
                      <span className={`sel-mark ${on ? "on" : ""}`} aria-hidden="true">✓</span>
                      {depth > 0 && <span className="branch" aria-hidden="true">{last ? "└" : "├"}</span>}
                      <button className="name-btn" onClick={(e) => { e.stopPropagation(); openRow(n, rowTitle(r)); }}
                        title={`Open the graphs of ${rowTitle(r)}`}>
                        {n.name}
                      </button>
                      {KIND_COUNT[n.kind] && (
                        <span className="count">{n.children.length} {KIND_COUNT[n.kind]}{n.children.length === 1 ? "" : "s"}</span>
                      )}
                      {n.kind === "link" && n.found === false && <span className="tag bad">not found on the router</span>}
                    </td>
                    <td className="iface-cell">
                      {n.kind === "link" ? <><code>{n.iface}</code>{n.desc && <span className="muted"> {n.desc}</span>}</> : ""}
                    </td>
                    <td className="num">{fmt(n.stats, "in")}</td>
                    <td className="num">{fmt(n.stats, "out")}</td>
                  </tr>
                );
              })}
              <tr className={`total ${picked.length ? "total-picked" : ""} ${selBusy ? "loading-row" : ""}`}>
                <td colSpan={2}>
                  {picked.length ? (
                    <span>Total of selected: {picked.map(rowTitle).join(" + ")}</span>
                  ) : (
                    <button className="name-btn" onClick={() => openRow(res.total, "All providers")}>All providers</button>
                  )}
                  {selBusy && <span className="spinner small" aria-label="Calculating" />}
                </td>
                <td className="num">{fmt(totalStats, "in")}</td>
                <td className="num">{fmt(totalStats, "out")}</td>
              </tr>
            </tbody>
          </table>
          {selErr && <div className="error">{selErr}</div>}
        </div>
      )}

      {res?.elsewhere?.length > 0 && (
        <div className="elsewhere">
          <h3>Not on this router</h3>
          <p className="muted">
            These Rego providers connect on other routers, so SNMP from {res.router} cannot see them. Use Rego (Cacti) for them.
          </p>
          <div className="chips">
            {res.elsewhere.map((e) => (
              <span key={e.name} className="chip static" title={`Connects on ${e.where}`}>
                <span className="muted">{e.group}</span> {e.name}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

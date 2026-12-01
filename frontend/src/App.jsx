import { useEffect, useMemo, useRef, useState } from "react";
import {
  Area, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import CactiPanel from "./CactiPanel.jsx";
import Providers from "./Providers.jsx";
import Summary from "./Summary.jsx";
import {
  IN_COLOR, OUT_COLOR, Legend, Spinner, dirLabel, displayName, fmtBps, fmtClock, nameMap, sideOf,
} from "./common.jsx";

const LIVE_KEEP = 900; // seconds (same as the backend ring buffer)
const LIVE_WINDOWS = [
  { label: "1 min", sec: 60 },
  { label: "5 min", sec: 300 },
  { label: "15 min", sec: 900 },
];
const PAGES = [
  { key: "providers", label: "Providers" },
  { key: "overview", label: "Getting" },
  { key: "graphs", label: "Graphs" },
];

// natural order: ae2.17 before ae2.100, et-0/0/2 before et-0/0/10
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });

// addresses: #/providers  #/overview  #/graphs/ae3.751,ae3.754  (old #summary / #interfaces still work)
function parseHash() {
  const h = location.hash.replace(/^#\/?/, "");
  const cut = h.indexOf("/");
  const page = cut < 0 ? h : h.slice(0, cut);
  let rest = cut < 0 ? "" : h.slice(cut + 1);
  try { rest = decodeURIComponent(rest); } catch { /* keep it as typed */ }
  const old = { summary: "overview", interfaces: "graphs" }[page];
  const key = old || (PAGES.some((p) => p.key === page) ? page : "providers");
  // interface names never contain commas, but do contain slashes (et-0/0/1)
  const list = key === "graphs" && rest ? rest.split(",").map((s) => s.trim()).filter(Boolean) : [];
  return { page: key, ifaces: list };
}
const pageHash = (page, list) => (page === "graphs" && list?.length
  ? `#/graphs/${list.join(",")}` : `#/${page}`);

function LiveChart({ data, inName, outName }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
        <defs>
          <linearGradient id="gin" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={IN_COLOR} stopOpacity={0.3} />
            <stop offset="100%" stopColor={IN_COLOR} stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="gout" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={OUT_COLOR} stopOpacity={0.28} />
            <stop offset="100%" stopColor={OUT_COLOR} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="#e3e7ea" vertical={false} />
        <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]}
          tickFormatter={(t) => fmtClock(t, true)} stroke="#4b5a70" fontSize={12} minTickGap={40} />
        <YAxis tickFormatter={fmtBps} stroke="#4b5a70" fontSize={12} width={96} />
        <Tooltip labelFormatter={(t) => new Date(t).toLocaleTimeString()} formatter={(v, n) => [fmtBps(v), n]} />
        <Area type="monotone" dataKey="in" name={inName} stroke={IN_COLOR} strokeWidth={2}
          fill="url(#gin)" isAnimationActive={false} dot={false} />
        <Area type="monotone" dataKey="out" name={outName} stroke={OUT_COLOR} strokeWidth={2}
          fill="url(#gout)" isAnimationActive={false} dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export default function App() {
  const [ifaces, setIfaces] = useState({});
  const [route, setRoute] = useState(parseHash);
  const [selected, setSelected] = useState(() => parseHash().ifaces[0] || "");
  const [opened, setOpened] = useState(() => ({ list: parseHash().ifaces, title: "" }));
  const [groups, setGroups] = useState(null);
  const [prov, setProv] = useState(null);
  const [live, setLive] = useState([]);
  const [liveWin, setLiveWin] = useState(300);
  const [wsOk, setWsOk] = useState(false);
  const [status, setStatus] = useState(null);
  const [netError, setNetError] = useState(null);
  const [tick, setTick] = useState(Date.now());
  const selRef = useRef("");

  useEffect(() => { selRef.current = selected; }, [selected]);
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (route.page === "graphs" && route.ifaces.length && !route.ifaces.includes(selRef.current)) {
      setSelected(route.ifaces[0]);
      setOpened((cur) => (cur.list.join(",") === route.ifaces.join(",") ? cur : { list: route.ifaces, title: "" }));
    }
  }, [route]);

  // interface list + status + provider names
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const [list, st, grp, pv] = await Promise.all([
          fetch("/api/interfaces").then((r) => r.json()),
          fetch("/api/status").then((r) => r.json()),
          fetch("/api/groups").then((r) => r.json()),
          fetch("/api/providers").then((r) => r.json()),
        ]);
        if (!alive) return;
        setNetError(null);
        setStatus(st);
        setGroups(grp);
        setProv(pv);
        setIfaces((prev) => {
          const next = {};
          for (const i of list) next[i.name] = { ...prev[i.name], ...i };
          return next;
        });
      } catch {
        if (alive) setNetError("Cannot reach the backend");
      }
    }
    load();
    const id = setInterval(load, 10000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  // WebSocket: per-second live data
  useEffect(() => {
    let ws, timer, closed = false;
    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
    const connect = () => {
      ws = new WebSocket(url);
      ws.onopen = () => setWsOk(true);
      ws.onclose = () => {
        setWsOk(false);
        if (!closed) timer = setTimeout(connect, 2000);
      };
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        setIfaces((prev) => {
          const next = { ...prev };
          for (const [n, [i, o]] of Object.entries(m.rates)) {
            next[n] = { ...(next[n] || { name: n }), in_bps: i, out_bps: o };
          }
          return next;
        });
        const r = selRef.current && m.rates[selRef.current];
        if (r) {
          setLive((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.t >= m.ts) return prev;
            const cutoff = m.ts - LIVE_KEEP * 1000;
            const arr = prev.filter((p) => p.t >= cutoff);
            arr.push({ t: m.ts, in: r[0], out: r[1] });
            return arr;
          });
        }
      };
    };
    connect();
    return () => { closed = true; clearTimeout(timer); ws && ws.close(); };
  }, []);

  // load live history when the interface changes
  useEffect(() => {
    if (!selected) return;
    let alive = true;
    setLive([]);
    fetch(`/api/realtime?iface=${encodeURIComponent(selected)}&seconds=${LIVE_KEEP}`)
      .then((r) => r.json())
      .then((hist) => {
        if (!alive) return;
        setLive((cur) => {
          const lastT = hist.length ? hist[hist.length - 1].t : 0;
          return [...hist, ...cur.filter((p) => p.t > lastT)];
        });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [selected]);

  const liveVisible = useMemo(() => {
    if (!live.length) return live;
    const cutoff = live[live.length - 1].t - liveWin * 1000;
    return live.filter((p) => p.t >= cutoff);
  }, [live, liveWin]);

  const names = useMemo(() => nameMap(prov), [prov]);
  const cur = ifaces[selected];
  const all = useMemo(() => Object.keys(ifaces).sort(byName), [ifaces]);
  const provIfaces = useMemo(() => Object.keys(names).filter((n) => ifaces[n]), [names, ifaces]);
  const others = useMemo(() => all.filter((n) => !names[n]), [all, names]);
  const error = netError || status?.error;
  const nice = (n) => displayName(n, names, ifaces);
  const side = sideOf(selected, names, groups);
  const inName = dirLabel("Incoming", "in", side), outName = dirLabel("Outgoing", "out", side);
  const option = (n) => {
    const d = nice(n);
    const sp = ifaces[n]?.speed_mbps ? `  ·  ${ifaces[n].speed_mbps >= 1000 ? `${ifaces[n].speed_mbps / 1000} G` : `${ifaces[n].speed_mbps} M`}` : "";
    return d === n ? `${n}${sp}` : `${d}  —  ${n}${sp}`;
  };

  function go(page, list) { location.hash = pageHash(page, list); }
  // from the Providers / Getting lists: open those interfaces' graphs
  function openIfaces(list, title = "") {
    const l = list.filter(Boolean);
    if (!l.length) return;
    setOpened({ list: l, title });
    setSelected(l[0]);
    go("graphs", l);
    window.scrollTo(0, 0);
  }
  function pick(n) {
    setSelected(n);
    if (!opened.list.includes(n)) setOpened({ list: n ? [n] : [], title: "" });
    go("graphs", n ? (opened.list.includes(n) ? opened.list : [n]) : []);
  }

  const conn = status && !netError && !status.error;
  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 17 9 11 13 15 21 7" /><polyline points="15 7 21 7 21 13" />
            </svg>
          </span>
          <div>
            <h1>Rego Bandwidth Tracker <span className="brand-tag">SNMP</span></h1>
            <p className="brand-sub">Live provider bandwidth from {prov?.router || "the router"}</p>
          </div>
        </div>
        <div className="conn-row">
          {status?.demo && <span className="demo-badge">DEMO · simulated data</span>}
          <div className={`conn ${conn ? "up" : status ? "down" : ""}`} title={status ? `Polling every ${status.interval} s` : ""}>
            <span className="conn-dot" aria-hidden="true" />
            {conn ? `Polling ${status.host}` : status ? "Router not answering" : "Connecting…"}
            <span className="conn-url">{wsOk ? "Live" : "Live off"}</span>
          </div>
        </div>
      </header>

      <nav className="tabs">
        {PAGES.map((p) => (
          <a key={p.key} href={pageHash(p.key, p.key === "graphs" ? opened.list : [])} className={route.page === p.key ? "on" : ""}>
            {p.label}{p.key === "graphs" && <span className="tab-count">{all.length}</span>}
          </a>
        ))}
      </nav>

      {error && <div className="error">{error}</div>}
      {!status && !netError && <div className="panel"><Spinner text="Connecting to the SNMP monitor…" /></div>}

      <div className="view" hidden={route.page !== "providers"}>
        <Providers onOpen={openIfaces} />
      </div>
      <div className="view" hidden={route.page !== "overview"}>
        {route.page === "overview" && <Summary ifaces={ifaces} groups={groups} names={names} onOpen={(n) => openIfaces([n])} />}
      </div>

      <div className="view" hidden={route.page !== "graphs"}>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>{selected ? nice(selected) : "Graphs"}</h2>
              <p className="muted">
                {selected
                  ? <>Interface <code>{selected}</code>{ifaces[selected]?.desc && ifaces[selected].desc !== nice(selected) ? ` · ${ifaces[selected].desc}` : ""}
                    {cur?.speed_mbps ? ` · ${cur.speed_mbps} Mbps` : ""}</>
                  : "Pick an interface, or open a provider from the Providers page."}
              </p>
            </div>
            <label className="picker">
              <span>Interface</span>
              <select className="field" value={selected} onChange={(e) => pick(e.target.value)}>
                <option value="">{all.length ? "Select an interface" : "Waiting for data…"}</option>
                {provIfaces.length > 0 && (
                  <optgroup label="Providers">
                    {provIfaces.map((n) => <option key={n} value={n}>{option(n)}</option>)}
                  </optgroup>
                )}
                <optgroup label="All other interfaces">
                  {others.map((n) => <option key={n} value={n}>{option(n)}</option>)}
                </optgroup>
              </select>
            </label>
          </div>
          {opened.list.length > 1 && (
            <div className="toolbar">
              <span className="muted">{opened.title || "Opened"}:</span>
              {opened.list.map((n) => (
                <button key={n} className={`chip ${n === selected ? "on" : ""}`} onClick={() => pick(n)}>{nice(n)}</button>
              ))}
            </div>
          )}
          {selected && (
            <div className="now">
              <div><span className="dot" style={{ background: IN_COLOR }} /> {inName}<strong>{fmtBps(cur?.in_bps)}</strong></div>
              <div><span className="dot" style={{ background: OUT_COLOR }} /> {outName}<strong>{fmtBps(cur?.out_bps)}</strong></div>
              {side && (
                <p className="muted dir-note">
                  {side === "provider"
                    ? "Provider link: Incoming = download from the provider, Outgoing = upload to it."
                    : "Customer link: Incoming = the customer's upload, Outgoing = the customer's download."}
                </p>
              )}
            </div>
          )}
        </section>

        {selected && (
          <div className="grid">
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2>Live traffic</h2>
                  <p className="muted">Updates every second</p>
                </div>
                <div className="seg">
                  {LIVE_WINDOWS.map((w) => (
                    <button key={w.sec} className={w.sec === liveWin ? "on" : ""} onClick={() => setLiveWin(w.sec)}>{w.label}</button>
                  ))}
                </div>
              </div>
              <Legend items={[[IN_COLOR, inName], [OUT_COLOR, outName]]} />
              <div className="chart">
                {liveVisible.length > 1 ? <LiveChart data={liveVisible} inName={inName} outName={outName} /> : <div className="empty">Waiting for live data…</div>}
              </div>
            </section>
            <CactiPanel iface={selected} title={nice(selected)} side={side} tick={tick} />
          </div>
        )}
      </div>
    </div>
  );
}

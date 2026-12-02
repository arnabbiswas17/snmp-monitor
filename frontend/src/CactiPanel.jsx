import { useEffect, useRef, useState } from "react";
import { RangePicker, fmtDateTime, useTimeRange } from "./common.jsx";

const MIN_SPAN = 900;                // smallest range when zooming by dragging: 15 minutes (seconds)
const GRAPH_H = 150;
const REFRESH_MS = 60000;            // same as the Cacti app's graphs

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function Message({ err, loading }) {
  if (err === "rrdtool_missing") {
    return (
      <div className="cacti-msg">
        <b>rrdtool is not installed.</b> Run in a terminal: <code>sudo apt install rrdtool</code><br />
        Then restart the backend. The data collected so far will be imported into the RRD files automatically.
      </div>
    );
  }
  if (err === "no_rrd") return <div className="cacti-msg">Creating the RRD file, please wait a few seconds...</div>;
  if (err) return <div className="cacti-msg bad">Problem drawing the graph: {err}</div>;
  return <div className="cacti-msg">{loading ? "Loading graph..." : ""}</div>;
}

export default function CactiPanel({ iface, title, side }) {
  const t = useTimeRange(86400);             // same ranges and default (24 h) as the Cacti app
  const [auto, setAuto] = useState(true);
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [plotW, setPlotW] = useState(620);
  const [sel, setSel] = useState(null);      // part selected by dragging {x0,x1}
  const wrapRef = useRef(null);
  const boxRef = useRef(null);
  const selDrag = useRef(null);
  const selRef = useRef(null);
  selRef.current = sel;

  const geomRef = useRef(null);
  geomRef.current = data ? {
    left: data.graph_left, top: data.graph_top, w: data.graph_width, h: data.graph_height,
    t0: data.graph_start, t1: data.graph_end,
  } : null;

  // ---- graph width follows the screen width ----
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setPlotW(clamp(Math.floor(el.clientWidth) - 100, 300, 2000));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- auto-refresh every minute while showing a range that ends now ----
  useEffect(() => {
    if (!auto || t.custom) return;
    const id = setInterval(t.refresh, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, t.custom]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- load graph ----
  useEffect(() => { setData(null); setErr(""); }, [iface]);
  useEffect(() => {
    if (!iface) return;
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch(
          `/api/graph?iface=${encodeURIComponent(iface)}&start=${t.start}&end=${t.end}&width=${plotW}&height=${GRAPH_H}`
          + (title && title !== iface ? `&title=${encodeURIComponent(title)}` : "")
          + (side ? `&side=${side}` : ""));
        const d = await r.json();
        if (!alive) return;
        if (!r.ok) { setErr(d.error || "Unknown error"); return; }
        setErr("");
        setData(d);
      } catch {
        if (alive) setErr("Cannot reach the backend");
      }
    };
    const id = setTimeout(load, 150);
    return () => { alive = false; clearTimeout(id); };
  }, [iface, title, side, t.start, t.end, plotW]);

  // ---- drag to select a range and zoom (like Cacti) ----
  const rel = (e) => {
    const r = boxRef.current.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onPointerDown = (e) => {
    const g = geomRef.current;
    if (!g || e.button !== 0) return;
    const { x, y } = rel(e);
    if (x < g.left || x > g.left + g.w || y < g.top || y > g.top + g.h) return;
    selDrag.current = { x0: x };
    setSel({ x0: x, x1: x });
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!selDrag.current) return;
    const g = geomRef.current;
    const x = clamp(rel(e).x, g.left, g.left + g.w);
    setSel({ x0: selDrag.current.x0, x1: x });
  };
  const onPointerUp = () => {
    const d = selDrag.current;
    const s = selRef.current;
    selDrag.current = null;
    setSel(null);
    const g = geomRef.current;
    if (!d || !s || !g) return;
    const a = Math.min(s.x0, s.x1), b = Math.max(s.x0, s.x1);
    if (b - a < 8) return;                     // ignore tiny clicks
    const sp = g.t1 - g.t0;
    let tA = Math.floor(g.t0 + ((a - g.left) / g.w) * sp);
    const tB = Math.floor(g.t0 + ((b - g.left) / g.w) * sp);
    if (tB - tA < MIN_SPAN) tA = tB - MIN_SPAN;
    t.setCustom({ start: tA, end: tB });
  };

  const g = geomRef.current;
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Traffic graph</h2>
          <p className="muted">Stored 5-minute data · drag on the graph to zoom in</p>
        </div>
      </div>
      <RangePicker t={t}>
        <button className={`chip ${auto ? "on" : ""}`} onClick={() => setAuto(!auto)}>
          {auto ? "● Auto-refresh 1 min" : "Auto-refresh off"}
        </button>
        <button className="chip" onClick={t.refresh}>Refresh now</button>
      </RangePicker>

      <div ref={wrapRef} className="cacti-wrap">
        {data ? (
          <div ref={boxRef} className="cacti-box"
            style={{ width: data.image_width, height: data.image_height }}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
            <img src={data.image} width={data.image_width} height={data.image_height}
              draggable={false} alt={`${iface} traffic graph`} />
            {sel && g && (
              <div className="sel" style={{
                left: Math.min(sel.x0, sel.x1), width: Math.abs(sel.x1 - sel.x0),
                top: g.top, height: g.h,
              }} />
            )}
          </div>
        ) : (
          <Message err={err} loading={!!iface} />
        )}
        {data && err && <Message err={err} />}
      </div>

      <div className="totals">
        <span>{fmtDateTime(t.start * 1000)} → {fmtDateTime(t.end * 1000)}</span>
        {data?.data_first && <span className="muted">Data since {fmtDateTime(data.data_first)}</span>}
      </div>
    </section>
  );
}

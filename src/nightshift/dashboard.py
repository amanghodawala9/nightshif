"""Self-contained, script-free job monitor. All external text is escaped."""

from datetime import datetime
from html import escape as esc
from textwrap import shorten

CSS = """
*{box-sizing:border-box}body{background:#f4f5f9;color:#18223b;font:15px/1.55 system-ui;margin:0}
main{margin:auto;max-width:1120px;padding:26px 32px 60px}header,.row{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
header{margin-bottom:24px;font-weight:700;font-size:20px;letter-spacing:-.5px}
small,time,code,pre,.tag{font:13px/1.6 ui-monospace,monospace;letter-spacing:0}
small,time,footer{color:#606b82}article,section,.metrics{border-radius:16px;border:1px solid #dfe3ed;background:white;overflow-wrap:anywhere}
article{background:#18223b;color:white;padding:28px;border:0}article small{color:#bbc6e5}
h1,h2,p{margin:0}h1{font-size:32px;letter-spacing:-1px}h2{font-size:17px;margin-bottom:16px}
p{margin:12px 0;white-space:pre-wrap}article p{max-width:84ch;font-size:16px}
.tag{border-radius:6px;padding:4px 10px;color:#18223b;background:#bfcafe;font-weight:bold}
.done{background:#8ae8cc}.paused,.blocked{background:#ffd6a0}
.metrics,.grid{display:grid;gap:16px;margin-top:16px}
.metrics{grid-template-columns:repeat(4,1fr);padding:22px 26px}
strong{display:block;font-size:26px;font-weight:600;letter-spacing:-.8px;font-variant-numeric:tabular-nums}
.grid{grid-template-columns:1.25fr 1fr;align-items:start}section{padding:24px;min-width:0;margin-bottom:16px}
ol{list-style:none;margin:0;padding:0}li{display:flex;align-items:baseline;gap:12px;padding:10px 0;border-top:1px solid #ecedf3}
time{white-space:nowrap;flex:none}li b{font-size:13px;color:#4c5ddd}li span{min-width:0}li i{color:#0c7966;font-style:normal}
pre{background:#eff4f7;padding:14px;white-space:pre-wrap;border-radius:8px;margin-bottom:0}code{display:block}
footer{font-size:13px}progress{width:100%;height:6px;accent-color:#5364ea}
@media(max-width:760px){main{padding:16px}.metrics{grid-template-columns:1fr 1fr}.grid{display:block}article,section{padding:18px}}
"""


def render(j, name, events, retries):
    def fmt(t, pattern="%d %b · %H:%M:%S"):
        return datetime.fromtimestamp(t).strftime(pattern)

    status = j["status"]
    refresh = (
        '<meta http-equiv="refresh" content="20">'
        if status in ("running", "ready")
        else ""
    )
    milestones = "".join(
        f"<li><i>✓</i><span>{esc(m)}</span></li>" for m in j["completed"]
    )
    milestones += "".join(f"<li><b>○</b><span>{esc(m)}</span></li>" for m in j["plan"])
    files = "".join(f"<code>work/{esc(f)}</code>" for f in j["changed"])
    log = "".join(
        f"<li><time>{fmt(t, '%H:%M:%S')}</time><span><b>{esc(kind.upper())}</b> "
        f"{esc(shorten(msg.partition(chr(10))[0], width=115, placeholder='…'))}</span></li>"
        for t, kind, msg in reversed(events)
    )
    updated = fmt(events[-1][0]) if events else "—"
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
{refresh}<title>Nightshift · {esc(name)}</title><style>{CSS}</style>
<main><header>◒ &nbsp;Nightshift <small>Updated {updated}</small></header>
<article><div class="row"><h1>{esc(name)}</h1><span class="tag {status}">{status.upper()}</span></div>
<p>{esc(j["goal"])}</p>
<div class="row"><small>{esc(j["model"])}</small><small>Deadline {fmt(j["deadline"])}</small></div></article>
<div class="metrics">
<div><small>Milestones</small><strong>{len(j["completed"])} / {len(j["completed"]) + len(j["plan"])}</strong></div>
<div><small>API attempts</small><strong>{j["calls"]} / {j["limit"]}</strong>
<progress value="{j["calls"]}" max="{j["limit"]}"></progress></div>
<div><small>Reported tokens</small><strong>{j["input"] + j["output"]:,}</strong></div>
<div><small>Retries scheduled</small><strong>{retries}</strong></div>
</div>
<div class="grid"><div>
<section><h2>{"Summary" if j["reason"] else "Current phase · " + esc(j["phase"])}</h2>
<p>{esc(j["reason"])}</p><ol>{milestones or "Waiting for a plan."}</ol></section>
<section><h2>Deliverables</h2>{files or "No files written yet."}</section>
<section><h2>Latest verification</h2><pre>{esc(j["checks"])}</pre></section>
</div><section><h2>Recent activity</h2><ol>{log}</ol></section></div>
<footer>Job started {fmt(j["created"])} · {j["input"]:,} input and {j["output"]:,} output tokens reported</footer>
</main></html>"""

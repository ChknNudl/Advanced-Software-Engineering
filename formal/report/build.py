"""Build the Task 3 PDF report from report.html, the TLC logs and the spec.

Usage (from the repository root):
    python formal/report/build.py

Writes formal/report/report.built.html and app/output/pdf/marksync-task3-report.pdf
(the PDF is printed with headless Microsoft Edge or Chrome).
"""

import html
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FORMAL = ROOT / "formal"
LOGS = FORMAL / "logs"
CFG = FORMAL / "cfg"
OUT_HTML = FORMAL / "report" / "report.built.html"
OUT_PDF = ROOT / "app" / "output" / "pdf" / "marksync-task3-report.pdf"

# (log file, config file, kind, label) for the final model, in table order.
FINAL_RUNS = [
    ("safety-2c-m2.txt", "Safety_2c_m2.cfg", "safety", "Safety, exhaustive"),
    ("safety-2c-m3.txt", "MarkSyncProtocol.cfg", "safety", "Safety, exhaustive (main)"),
    ("safety-3c-m2-partial.txt", "Safety_3c_m2.cfg", "partial", "Safety, stopped early (not exhaustive)"),
    ("liveness-2c-m1.txt", "MarkSyncLiveness.cfg", "liveness", "Liveness + action properties, exhaustive"),
    ("liveness-2c-m2.txt", "Liveness_2c_m2.cfg", "liveness", "Liveness + action properties, exhaustive"),
    ("simulate-3c-m5.txt", "MarkSyncSimulate.cfg", "simulate", "Safety + action properties, random simulation"),
]
# Only include runs whose log exists (the larger liveness run is optional).
FINAL_RUNS = [r for r in FINAL_RUNS if (LOGS / r[0]).exists()]


def clean(text: str) -> str:
    """Drop progress chatter and local paths from a TLC log."""
    keep = []
    noted = False
    for line in text.splitlines():
        if line.startswith(("Progress(", "Checkpointing", "Implied-temporal checking")):
            continue
        if line.startswith(("Parsing file", "Semantic processing", "Linting of module",
                            "Warning: Please run the Java VM", "(Use the -nowarning")):
            if not noted:
                keep.append("[parser, semantic-processing and JVM-warning lines omitted; see the full log in formal/logs/]")
                noted = True
            continue
        line = re.sub(r"[A-Za-z]:[\\/][^\s]*?([\\/][^\\/\s]+\.(?:tla|cfg|jar))", r"...\1", line)
        line = re.sub(r"-metadir \S+", "-metadir <tmp>", line)
        line = re.sub(r"(Trace exploration spec path: ).*", r"\1<omitted>", line)
        keep.append(line.rstrip())
    return "\n".join(keep).strip()


def pre(text: str, cls: str = "") -> str:
    c = f' class="{cls}"' if cls else ""
    return f"<pre{c}>{html.escape(text)}</pre>"


def stat(pattern: str, text: str, default: str = "–") -> str:
    m = re.search(pattern, text)
    return m.group(1) if m else default


def sim_traces(text: str) -> int:
    """Number of random traces in a simulation log (last progress report)."""
    found = re.findall(r"(\d+) traces generated", text)
    return int(found[-1]) if found else 0


def constants(cfg_text: str) -> dict:
    return dict(re.findall(r"^\s*(\w+)\s*=\s*(.+?)\s*$", cfg_text, re.M))


def results_table() -> str:
    rows = []
    for log, cfg, kind, label in FINAL_RUNS:
        text = (LOGS / log).read_text(encoding="utf-8", errors="replace")
        consts = constants((FORMAL / cfg if cfg.startswith("MarkSync") else CFG / cfg).read_text())
        clients = consts.get("Clients", "?").count(",") + 1
        ok = "No error has been found" in text or (kind == "simulate" and "Finished in" in text and "Error:" not in text)
        res = '<span class="pass">pass</span>' if ok else '<span class="fail">FAIL</span>'
        if kind == "partial":
            last = re.findall(r"([\d,]+) distinct states found", text)[-1]
            distinct = f"{last} (queue not empty)"
            depth = "≥ " + re.findall(r"Progress\((\d+)\)", text)[-1]
            time = "stopped"
            res = "no violation found"
            rows.append(
                f"<tr><td>{label}<br><span class='small'>all invariants</span></td>"
                f"<td class='num'>{clients} + server</td><td class='num'>{consts.get('MaxClock')}</td>"
                f"<td class='num'>{distinct}</td><td class='num'>{depth}</td>"
                f"<td class='num'>{time}</td><td>{res}</td><td class='small'>{log}</td></tr>"
            )
            continue
        if kind == "simulate":
            states = int(stat(r"number of states generated: (\d+)", text, "0"))
            traces = sim_traces(text)
            distinct = f"{states:,} generated<br>{traces:,} random traces"
            means = re.findall(r"trace length: mean=(\d+)", text)
            depth = "≤ " + stat(r"-depth (\d+)", text) + (f"<br>mean {means[-1]}" if means else "")
        else:
            distinct = f'{int(stat(r"([\d,]+) distinct states found, 0 states left", text, "0").replace(",", "")):,}'
            depth = stat(r"depth of the complete state graph search is (\d+)", text)
        time = stat(r"Finished in (.+?) at \(", text)
        props = "all invariants" if kind == "safety" else (
            "EventualConvergence, Monotonicity, KnownMonotone" if kind == "liveness"
            else "all invariants, Monotonicity, KnownMonotone")
        rows.append(
            f"<tr><td>{label}<br><span class='small'>{props}</span></td>"
            f"<td class='num'>{clients} + server</td><td class='num'>{consts.get('MaxClock')}</td>"
            f"<td class='num'>{distinct}</td><td class='num'>{depth}</td>"
            f"<td class='num'>{time}</td><td>{res}</td><td class='small'>{log}</td></tr>"
        )
    head = ("<table><tr><th>Run</th><th>Nodes</th><th>MaxClock</th><th>Distinct states</th>"
            "<th>Depth</th><th>Time</th><th>Result</th><th>Log</th></tr>")
    return head + "".join(rows) + "</table>"


def final_logs() -> str:
    parts = []
    for log, _cfg, _kind, label in FINAL_RUNS:
        text = clean((LOGS / log).read_text(encoding="utf-8", errors="replace"))
        parts.append(f"<h3>{html.escape(log)} — {html.escape(label)}</h3>{pre(text)}")
    return "\n".join(parts)


def cfgs() -> str:
    files = [FORMAL / "MarkSyncProtocol.cfg", FORMAL / "MarkSyncLiveness.cfg", FORMAL / "MarkSyncSimulate.cfg"]
    return "\n".join(
        f"<p class='small'><code>{f.relative_to(ROOT).as_posix()}</code></p>{pre(f.read_text())}" for f in files
    )


def browser() -> str:
    for p in (
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ):
        if os.path.exists(p):
            return p
    for name in ("msedge", "google-chrome", "chromium", "chrome"):
        if shutil.which(name):
            return shutil.which(name)
    sys.exit("No Edge/Chrome found to print the PDF.")


def main() -> None:
    src = (FORMAL / "report" / "report.html").read_text(encoding="utf-8")
    first = (LOGS / FINAL_RUNS[0][0]).read_text(encoding="utf-8", errors="replace")
    src = src.replace("{{TLC_VERSION}}", html.escape(stat(r"(TLC2 Version \S+)", first, "TLC2")))
    src = src.replace("{{CPU}}", html.escape(stat(r"with \d+ workers? on (\d+) cores", first, "multi") + "-core"))
    src = src.replace("{{RESULTS_TABLE}}", results_table())
    sim = (LOGS / "simulate-3c-m5.txt").read_text(encoding="utf-8", errors="replace")
    src = src.replace("{{SIM_TRACES}}", f"{sim_traces(sim):,}")
    src = src.replace("{{FINAL_LOGS}}", final_logs())
    src = src.replace("{{SPEC}}", pre((FORMAL / "MarkSyncProtocol.tla").read_text(encoding="utf-8"), "spec"))
    src = src.replace("{{CFGS}}", cfgs())
    src = re.sub(
        r"\{\{LOG:([^}]+)\}\}",
        lambda m: pre(clean((LOGS / m.group(1)).read_text(encoding="utf-8", errors="replace"))),
        src,
    )
    assert "{{" not in src, re.findall(r"\{\{[^}]+\}\}", src)
    OUT_HTML.write_text(src, encoding="utf-8")
    OUT_PDF.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [browser(), "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
         f"--print-to-pdf={OUT_PDF}", OUT_HTML.as_uri()],
        check=True, capture_output=True, timeout=120,
    )
    print(f"Wrote {OUT_PDF.relative_to(ROOT)} ({OUT_PDF.stat().st_size // 1024} KiB)")


if __name__ == "__main__":
    main()

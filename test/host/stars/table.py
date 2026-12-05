#!/usr/bin/env python3
"""The table in README.md, from a bench log: each row's range over the runs.

    python3 test/host/stars/table.py test/host/stars/bench-2026-12-03-m5.txt

A run is a section headed "== after ..." or "== before ..."; a row is one line
of bench's output. A row a run stopped at says how many runs went over the
budget, and a row no run of that side reached says so.
"""
import re
import sys

UNITS = {"ns": 1e-9, "us": 1e-6, "ms": 1e-3, "s": 1.0}
ROW = re.compile(r"^  (.+?)\s+r=\d+\s+([\d.]+) (ns|us|ms|s)\s+\(")
OVER = re.compile(r"^  (.+?)\s+over budget")


def show(seconds):
    for unit, scale in (("ns", 1e-9), ("µs", 1e-6), ("ms", 1e-3)):
        if seconds < scale * 1000:
            v = seconds / scale
            break
    else:
        unit, v = "s", seconds
    return f"{v:#.3g} {unit}" if v < 100 else f"{v:.0f} {unit}"


def main():
    side, runs, rows, order = None, {"after": 0, "before": 0}, {}, []
    for line in open(sys.argv[1]):
        if line.startswith("== "):
            side = "after" if line.startswith("== after") else "before"
            runs[side] += 1
            continue
        m, o = ROW.match(line), OVER.match(line)
        if not side or not (m or o):
            continue
        label = (m or o).group(1).rstrip()
        if label not in rows:
            rows[label] = {"after": [], "before": [], "over": {"after": 0, "before": 0}}
            order.append(label)
        if m:
            rows[label][side].append(float(m.group(2)) * UNITS[m.group(3)])
        else:
            rows[label]["over"][side] += 1
    if not runs["after"] or not runs["before"] or not order:
        print(f"{sys.argv[1]}: no runs of both sides, or no rows, in it")
        return 1
    print(f"| one match | before ({runs['before']} runs) | after ({runs['after']} runs) |")
    print("|---|---|---|")
    for label in order:
        cells = []
        for s in ("before", "after"):
            v, over = rows[label][s], rows[label]["over"][s]
            if v:
                cell = f"{show(min(v))} – {show(max(v))}"
                if len(v) < runs[s]:
                    cell += f" ({len(v)} runs)"
            elif over:
                cell = f"past the budget in {over} of {runs[s]}"
            else:
                cell = "not reached"
            cells.append(cell)
        print(f"| `{label}` | {cells[0]} | {cells[1]} |")
    return 0


if __name__ == "__main__":
    sys.exit(main())

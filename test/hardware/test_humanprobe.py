#!/usr/bin/env python3
"""Self-test for humanprobe.py's report: a simulated board on a pty, no
hardware and no hands.

humanprobe waits for something only a person can cause. A fake board that
causes it by itself, on a script of reads, exercises everything after the
wait. These cases run here:

  * three encoders: at the fake's third /enc read encoder 1 counts one down
    and encoder 2 one up, in the same reply, and at the fourth encoder 0
    counts one up. With --dir the report must name encoder 1, DOWN: the first
    reply in which a position changed, and in it the lowest-numbered encoder
    that did. Before 2026-12-04 humanprobe took a direction only from
    one-value replies, so it named none for any /enc;
  * a /light that rises by 5 at its third read: --dir must still say UP;
  * three encoders that never move: exit 1 and "never changed", and no
    direction named.

The fake is test_contractprobe.py's FakeBoard, for its pty plumbing, with
its own handle().

Run: python3 test/hardware/test_humanprobe.py   (no arguments; three cases,
15 s measured on 2026-12-04, Apple M5, Python 3.14.8)
"""

import os
import pty
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from test_contractprobe import FakeBoard   # noqa: E402


class Turned(FakeBoard):
    """Three encoders and a light sensor, moved by a script of reads. /enc
    answers a position and a delta per encoder, each delta since the last
    /enc sent; /enc/zero zeroes both and answers /enc (ADDRESSES.md)."""

    def __init__(self, fd, still=False):
        super().__init__(fd)
        self.still = still
        self.pos, self.base = [0, 0, 0], [0, 0, 0]
        self.enc_reads = self.light_reads = 0
        self.light = 100

    def enc(self):
        out = tuple(v for p, b in zip(self.pos, self.base) for v in (p, p - b))
        self.base = list(self.pos)
        return ('/enc', out)

    def handle(self, addr, args):
        if addr == '/enc/zero':
            self.pos, self.base = [0, 0, 0], [0, 0, 0]
            return [self.enc()]
        if addr == '/enc':
            self.enc_reads += 1
            if not self.still and self.enc_reads == 3:
                self.pos[1] -= 1
                self.pos[2] += 1
            if not self.still and self.enc_reads == 4:
                self.pos[0] += 1
            return [self.enc()]
        if addr == '/light':
            self.light_reads += 1
            if not self.still and self.light_reads == 3:
                self.light += 5
            return [('/light', (self.light,))]
        return []


def run(label, argv, still, rc_want, want, absent=()):
    """humanprobe on a fresh fake; True if it exits rc_want, prints a line
    containing each of `want` and no line containing any of `absent`."""
    master, slave = pty.openpty()
    board = Turned(master, still=still)
    board.start()
    try:
        r = subprocess.run([sys.executable, os.path.join(HERE, 'humanprobe.py'),
                            os.ttyname(slave), *argv],
                           capture_output=True, text=True, timeout=60)
    finally:
        board.stop_flag = True
        os.close(slave)
        try:
            os.close(master)
        except OSError:
            pass
    lines = r.stdout.splitlines()
    has = lambda text: any(text in line for line in lines)
    ok = r.returncode == rc_want and all(map(has, want)) and not any(map(has, absent))
    print(f"{'ok  ' if ok else 'FAIL'}  {label}: exit {r.returncode}")
    for line in lines:
        if line.startswith(('/', '      ', 'VERDICT')):
            print('        ' + line.strip())
    if not ok:
        print(r.stdout)
        print(r.stderr)
    return ok


if __name__ == '__main__':
    results = [
        run('/enc --dir names the first encoder to move, and which way',
            ['/enc', '--dir', 'turn the knobs', '--secs=20'], still=False, rc_want=0,
            want=['/enc: ', '-- MOVED',
                  'first motion: encoder 1 counted DOWN -- so the direction you were '
                  'asked for is NEGATIVE']),
        run('/light --dir still names its direction',
            ['/light', '--dir', 'cover the sensor', '--secs=20'], still=False, rc_want=0,
            want=['/light: ', 'values 100..105 -- MOVED',
                  'first motion counted UP -- so the direction you were asked for is positive']),
        run('encoders that never move: exit 1, never changed, no direction',
            ['/enc', '--dir', 'leave the knobs', '--secs=2'], still=True, rc_want=1,
            want=['one value (0, 0, 0, 0, 0, 0) -- never changed', 'VERDICT: nothing moved'],
            absent=['first motion']),
    ]
    passed = all(results)
    print(f"\ntest_humanprobe: {'PASS' if passed else 'FAIL'} "
          f"({sum(results)} of {len(results)} cases as expected)")
    sys.exit(0 if passed else 1)

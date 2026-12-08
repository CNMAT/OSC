#!/usr/bin/env python3
"""Mutation grading for test_contractprobe.py's count, /enc/zero, LED and key
cases.

Each MUTANT below breaks one promise of contractprobe.py's count, /enc/zero,
LED and key checks, and the self-test must catch it on the case or cases named
beside it, while every other case still comes out as expected. A mutant the
self-test lets through is a check that cannot fail. The unmutated copy runs
too, as the control: it must pass with nothing flipped, or the grading
proves nothing.

Every run is on a copy of this directory's three files in a temporary
directory, so the tree is never edited; the runs go in parallel.

Run by hand: python3 test/hardware/mutants_contractprobe.py
(the self-test it runs fourteen times, in parallel, is mostly waiting)
"""

import concurrent.futures
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = ('contractprobe.py', 'test_contractprobe.py', 'oscprobe.py')

# name, text in contractprobe.py, its replacement, the cases that must flip
MUTANTS = [
    ('a count left out lets /enc carry any number of values',
     "want = 2 * (shape[0] if shape else 1)",
     "want = 2 * shape[0] if shape else None",
     {'one encoder, count left out, two pairs answered, must be caught'}),
    ('more values than announced pass',
     "len(a) == want, a)",
     "len(a) >= want, a)",
     {'three encoders announced, four pairs answered, must be caught',
      'one encoder, count left out, two pairs answered, must be caught'}),
    ('/s/l/0 asked of a board announcing one LED',
     "elif shape[0] > 1:",
     "elif shape[0] >= 1:",
     {'/enq/led 1, only /s/l answered, must pass'}),
    ('/s/l/0 accepted as echoed on any /s/l address',
     "any(m[0] == '/s/l/0' and m[1] == [0] for m in r), r)",
     "any(m[0].startswith('/s/l') for m in r), r)",
     {'/s/l/0 echoed on /s/l by a four-LED board must be caught'}),
    ('the LED count not checked for an int',
     'if not count_ok:\n                    check("/enq/led count is an int"',
     'if False:\n                    check("/enq/led count is an int"',
     {'an LED count sent as a string must be caught'}),
    ('a counted reading\'s count not checked for an int',
     "if want in ('enq', 'enq1', 'enq2') and not count_ok:",
     "if False:",
     {'an encoder count sent as a string must be caught'}),
    ('/enc/zero passes when it answers nothing',
     "bool(z) and set(z[0]) == {0}",
     "not z or set(z[0]) == {0}",
     {'/enc/zero answered with nothing must be caught'}),
    ('/enc/zero\'s answer checked for its positions alone',
     "bool(z) and set(z[0]) == {0}",
     "bool(z) and set(z[0][0::2]) == {0}",
     {'/enc/zero answered with stale deltas must be caught'}),
    ('key not taken as a capability of the contract',
     "set(CAPS) - set(ACTUATORS) - set(EVENTS) - set(PASSIVE)",
     "set(CAPS) - set(ACTUATORS) - set(PASSIVE)",
     # the broken key boards still fail on their count's own row, as expected
     {'conformant board must pass'}),
    ('/enq/key passes with its count left out',
     "len(shape) == 1 and count_ok and shape[0] >= 1",
     "count_ok and (not shape or shape[0] >= 1)",
     {'/enq/key with its count left out must be caught'}),
    ('/enq/key\'s count taken as it reads, string or int',
     "len(shape) == 1 and count_ok and shape[0] >= 1",
     "len(shape) == 1 and int(shape[0]) >= 1",
     {'a key count sent as a string must be caught'}),
    ('/enq/key passes with a count of 0',
     "count_ok and shape[0] >= 1",
     "count_ok and shape[0] >= 0",
     {'a key count of 0 must be caught'}),
    ('key events let through the stream unannounced',
     "stray = sorted(roots - set(enq) - {'d', 'a', 's', 'tone'})",
     "stray = sorted(roots - set(enq) - {'d', 'a', 's', 'tone', 'key'})",
     {'key events streamed without /enq/key must be caught'}),
]

CASE = re.compile(r'^=== (.*): exit -?\d+ \((as expected|NOT as expected)\)$')


def run(name, old, new):
    """The self-test on a copy, with `old` replaced by `new` in contractprobe.py
    (no replacement for the control). Returns (exit status, cases flipped,
    cases seen, note)."""
    d = tempfile.mkdtemp(prefix='mutant-contractprobe-')
    try:
        for f in FILES:
            shutil.copy(os.path.join(HERE, f), d)
        if old is not None:
            path = os.path.join(d, 'contractprobe.py')
            src = open(path, encoding='utf-8').read()
            if src.count(old) != 1:
                return None, set(), 0, f'its text occurs {src.count(old)} times, not once: it does not apply'
            open(path, 'w', encoding='utf-8').write(src.replace(old, new))
        r = subprocess.run([sys.executable, '-I', os.path.join(d, 'test_contractprobe.py')],
                           capture_output=True, text=True, timeout=900)
        seen = [m.groups() for m in map(CASE.match, r.stdout.splitlines()) if m]
        return r.returncode, {c for c, how in seen if how != 'as expected'}, len(seen), ''
    finally:
        shutil.rmtree(d, ignore_errors=True)


def main():
    jobs = [('control', None, None, set())] + MUTANTS
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        results = list(pool.map(lambda j: run(j[0], j[1], j[2]), jobs))
    good = True
    for (name, _, _, want), (rc, flipped, seen, note) in zip(jobs, results):
        if note:
            ok = False
        elif name == 'control':
            ok = rc == 0 and not flipped and seen > 0
            note = f'exit {rc}, {seen} cases, flipped: {sorted(flipped) or "none"}'
        else:
            ok = rc == 1 and flipped == want
            note = f'exit {rc}, flipped: {sorted(flipped) or "none"}'
        good &= ok
        print(f"{'caught ' if ok else 'MISSED '} {name}: {note}")
    print(f"\nmutants_contractprobe: {'all caught, control clean' if good else 'FAILED'}")
    return 0 if good else 1


if __name__ == '__main__':
    sys.exit(main())

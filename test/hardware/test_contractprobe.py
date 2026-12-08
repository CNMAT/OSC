#!/usr/bin/env python3
"""Self-test for contractprobe.py: a simulated board on a pty, no hardware.

contractprobe drives itself from what a board announces, so its logic can be
exercised without a board -- by a fake that speaks the contract over a
pseudo-terminal. These fakes run here:

  * a CONFORMANT board, which must pass every check; its `/wii` is a
    Nunchuk's, seven ints and two floats, as ADDRESSES.md's `/wii <i|f>…`
    and its wii fields table allow. It announces three encoders and four
    LEDs (`/enq/enc 3`, `/enq/led 4`), so the counted forms are exercised on
    the passing path too. It is the one passing board that announces keys
    (`/enq/key 27`), and while its stream runs it sends a key's press,
    pressure and release in bundles of their own, as ADDRESSES.md's key row
    says;
  * two more that must pass: one encoder and one LED with their counts left
    out, answering the one pair of `/enc` values the contract had before
    counts; and one announcing `/enq/led 1`, which, having one LED, answers
    only `/s/l`;
  * BROKEN boards, each of which must be caught. A probe that passes one of
    these is not checking anything, so the negative cases are the real test
    of the test:
      - `/enq/imu 6` announced, three ints answered;
      - a `/wii` carrying a string, which no wii field is;
      - three encoders announced and one pair answered; three announced and
        four pairs answered; one encoder, its count left out, and two pairs
        answered; an encoder count sent as a string;
      - `/enc/zero` answered with nothing; `/enc/zero` answered with each
        delta counted from the last read instead of from the 0 it set;
      - four LEDs, and `/s/l/0` not echoed; four LEDs, and `/s/l/0` echoed
        on `/s/l`; an LED count sent as a string;
      - `/enq/key` with its count left out, sent as a string, or 0; key
        events streamed by a board that never announced `/enq/key`.

Each broken board must fail on its own row, a FAIL line naming it, not
merely exit non-zero.

Run: python3 test/hardware/test_contractprobe.py     (no arguments; eighteen
cases, mostly waiting on the probe's timeouts; mutants_contractprobe.py grades
them)
"""

import os
import pty
import struct
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import importlib.util
_spec = importlib.util.spec_from_file_location('oscprobe', os.path.join(HERE, 'oscprobe.py'))
op = importlib.util.module_from_spec(_spec)
_argv, sys.argv = sys.argv, ['oscprobe', '/dev/null']
try:
    _spec.loader.exec_module(op)
except SystemExit:
    pass
finally:
    sys.argv = _argv


def f32(x):
    """A float argument, so the fake sends 'f' where the contract says float."""
    return float(x)


class FakeBoard(threading.Thread):
    """Answers the contract over a pty master. `encs` and `leds` are the
    counts its /enq lines announce; None leaves a count out, which means one.
    `keys` is /enq/key's count, None for a board without keys; one that has
    them sends key 0's press, pressure and release while its stream runs.
    `broken` names the one promise it breaks: 'imu', 'wii', 'enc' (one pair
    answered), 'enc+' (a pair more than it has), 'encstr' (the encoder count
    sent as a string), 'enczero' (/enc/zero answered with nothing),
    'enczero-stale' (/enc/zero answered with each delta from the last read's
    position, not from 0), 'led' (no /s/l/<n> echo), 'led/s/l' (/s/l/<n>
    echoed on /s/l), 'ledstr' (the LED count sent as a string), 'keynone'
    (/enq/key with no count), 'keystr' (the key count sent as a string) or
    'key0' (a key count of 0) or 'keyunannounced' (key events streamed with
    no /enq/key)."""

    daemon = True

    def __init__(self, fd, broken=None, encs=3, leds=4, keys=None):
        super().__init__()
        self.fd = fd
        self.broken = broken
        self.encs = encs
        self.leds = leds
        self.n_encs = 1 if encs is None else encs
        self.n_leds = 1 if leds is None else leds
        self.keys = keys
        self.seq = 0
        self.rate = 0
        self.stop_flag = False
        self.buf = b''

    # --- outbound -------------------------------------------------------
    def send(self, msgs):
        os.write(self.fd, op.slip_encode(op.bundle(
            [op.msg(a, tuple(v)) for a, v in msgs])))

    def enq(self):
        return [('/enq', ('FakeBoard',)),
                ('/enq/btn', (2,)),
                ('/enq/imu', (6,)),
                ('/enq/temp', ()),
                ('/enq/rgb', (1,)),
                ('/enq/buzz', ()),
                ('/enq/wii', ('Nunchuk',)),
                ('/enq/enc', (str(self.n_encs),) if self.broken == 'encstr'
                             else () if self.encs is None else (self.encs,)),
                ('/enq/led', (str(self.n_leds),) if self.broken == 'ledstr'
                             else () if self.leds is None else (self.leds,)),
                ('/enq/touch', (240, 240))] + (  # passive: must be skipped
               [] if self.keys is None else
               [('/enq/key', {'keynone': (), 'keystr': (str(self.keys),),
                              'key0': (0,)}.get(self.broken, (self.keys,)))])

    def key_events(self):
        """Key 0's events on stream tick `seq`, each tick's in a bundle of
        their own: pressed at velocity 100, pressed harder, released (a
        release sets the pressure to 0 with no /key/p for it). A board
        without keys sends none, except 'keyunannounced', which sends them
        all the same."""
        if self.keys is None and self.broken != 'keyunannounced':
            return []
        return {3: [('/key', (0, 100))], 4: [('/key/p', (0, 20))],
                6: [('/key', (0, 0))]}.get(self.seq, [])

    def imu(self):
        if self.broken == 'imu':
            return ('/imu', (1, 2, 3))           # ints, and only three
        return ('/imu', tuple(f32(v) for v in (0.01, -0.02, 0.99, 0.0, 0.1, -0.1)))

    def wii(self):
        if self.broken == 'wii':
            return ('/wii', (123, 129, 'x'))     # a string is no field's type
        # joyX joyY accelX accelY accelZ buttonC buttonZ, then rollAngle and
        # pitchAngle, the two floats in ADDRESSES.md's Nunchuk row
        return ('/wii', (123, 129, 584, 655, 641, 0, 0, f32(29.3), f32(-47.9)))

    # --- inbound --------------------------------------------------------
    def handle(self, addr, args):
        if addr == '/enq':
            return self.enq()
        if addr == '/state':
            return [('/state', (self.seq, int(time.time() * 1000) & 0x7fffffff))]
        if addr == '/s/l':
            return [('/s/l', tuple(args))]
        if addr.startswith('/s/l/'):
            if self.n_leds < 2 or self.broken == 'led':      # one LED answers only /s/l
                return []
            return [('/s/l' if self.broken == 'led/s/l' else addr, tuple(args))]
        if addr == '/enc':
            pairs = {'enc': 1, 'enc+': self.n_encs + 1}.get(self.broken, self.n_encs)
            return [('/enc', tuple(v for i in range(pairs) for v in (i, 0)))]
        if addr == '/enc/zero':
            if self.broken == 'enczero':
                return []
            # Every position is now 0. A read left encoder i at position i
            # with its baseline there, so a board that zeroes the position and
            # keeps that baseline answers a delta of 0 - i.
            stale = self.broken == 'enczero-stale'
            return [('/enc', tuple(v for i in range(self.n_encs) for v in (0, -i if stale else 0)))]
        if addr == '/s/m':
            return [('/s/m', (int(time.time() * 1e6) & 0x7fffffff,))]
        if addr == '/rate':
            self.rate = args[0] if args else 0
            return [('/rate', (self.rate,))]
        if addr == '/btn':
            return [('/btn', (0, 1))]
        if addr == '/imu':
            return [self.imu()]
        if addr == '/temp':
            return [('/temp', (f32(21.5),))]
        if addr == '/rgb':
            return [('/rgb', tuple(args))]
        if addr == '/buzz':
            return [('/buzz', tuple(args))]
        if addr == '/wii':
            return [self.wii()]
        return []                                 # retired addresses: silence

    def run(self):
        # Non-blocking, or the read below parks the thread and the /rate
        # stream below it never ticks -- which looks exactly like a board
        # that ignores /rate.
        os.set_blocking(self.fd, False)
        next_tick = None
        while not self.stop_flag:
            try:
                chunk = os.read(self.fd, 4096)
            except BlockingIOError:
                chunk = b''
            except OSError:
                return
            if chunk:
                self.buf += chunk
                *frames, self.buf = self._split(self.buf)
                out = []
                for fr in frames:
                    d = op.decode(fr)
                    for addr, args in (d[1] if d[0] == 'bundle' else [d]):
                        out += self.handle(addr, args)
                if out:
                    self.send(out)
                if self.rate:
                    next_tick = time.time()
            if self.rate:
                now = time.time()
                if next_tick is None or now >= next_tick:
                    self.seq += 1
                    self.send([('/state', (self.seq, int(now * 1000) & 0x7fffffff)),
                               self.imu()])
                    if self.key_events():
                        self.send(self.key_events())
                    next_tick = now + self.rate / 1000.0
            time.sleep(0.002)

    @staticmethod
    def _split(buf):
        """Return complete SLIP frames plus the trailing partial."""
        END = b'\xc0'
        parts = buf.split(END)
        tail = parts.pop()
        frames = []
        for p in parts:
            if not p:
                continue
            frames.append(op.slip_frames(END + p + END)[0])
        return frames + [tail]


def run_case(label, broken, expect_fail, expect_text=None, encs=3, leds=4, keys=None):
    master, slave = pty.openpty()
    board = FakeBoard(master, broken=broken, encs=encs, leds=leds, keys=keys)
    board.start()
    r = subprocess.run(
        [sys.executable, os.path.join(HERE, 'contractprobe.py'),
         os.ttyname(slave), 'FakeBoard', '/fake', '/fake/led'],
        capture_output=True, text=True, timeout=120)
    board.stop_flag = True
    os.close(slave)
    try:
        os.close(master)
    except OSError:
        pass
    failed = r.returncode != 0
    named = expect_text is None or any(line.strip().startswith('FAIL') and expect_text in line
                                       for line in r.stdout.splitlines())
    ok = failed == expect_fail and named
    print(f"\n=== {label}: exit {r.returncode} "
          f"({'as expected' if ok else 'NOT as expected'})")
    for line in r.stdout.splitlines():
        if line.strip().startswith('FAIL') or 'passed,' in line or '--   ' in line:
            print('   ' + line.strip())
    if not ok:
        print(r.stdout)
        print(r.stderr)
    return ok


if __name__ == '__main__':
    results = [
        run_case('conformant board must pass', broken=None, expect_fail=False, keys=27),
        run_case('broken board must be caught', broken='imu', expect_fail=True,
                 expect_text='/imu carries 6 value(s) as announced'),
        run_case('a /wii carrying a string must be caught', broken='wii', expect_fail=True,
                 expect_text='every value is a i|f'),
        run_case('a one-encoder, one-LED board, counts left out, must pass', broken=None,
                 expect_fail=False, encs=None, leds=None),
        run_case('/enq/led 1, only /s/l answered, must pass', broken=None,
                 expect_fail=False, leds=1),
        run_case('three encoders announced, one pair answered, must be caught', broken='enc',
                 expect_fail=True, expect_text='/enc carries 6 value(s) as announced'),
        run_case('three encoders announced, four pairs answered, must be caught', broken='enc+',
                 expect_fail=True, expect_text='/enc carries 6 value(s) as announced'),
        run_case('one encoder, count left out, two pairs answered, must be caught', broken='enc+',
                 expect_fail=True, expect_text='/enc carries 2 value(s) as announced', encs=None),
        run_case('an encoder count sent as a string must be caught', broken='encstr',
                 expect_fail=True, expect_text='/enq/enc count is an int'),
        run_case('/enc/zero answered with nothing must be caught', broken='enczero',
                 expect_fail=True, expect_text='/enc/zero answers on /enc'),
        run_case('/enc/zero answered with stale deltas must be caught', broken='enczero-stale',
                 expect_fail=True, expect_text='/enc/zero answers on /enc'),
        run_case('/s/l/0 not echoed by a four-LED board must be caught', broken='led',
                 expect_fail=True, expect_text='/s/l/0 0 echoed'),
        run_case('/s/l/0 echoed on /s/l by a four-LED board must be caught', broken='led/s/l',
                 expect_fail=True, expect_text='/s/l/0 0 echoed'),
        run_case('an LED count sent as a string must be caught', broken='ledstr',
                 expect_fail=True, expect_text='/enq/led count is an int'),
        run_case('/enq/key with its count left out must be caught', broken='keynone',
                 expect_fail=True, expect_text='/enq/key carries a count', keys=27),
        run_case('a key count sent as a string must be caught', broken='keystr',
                 expect_fail=True, expect_text='/enq/key carries a count', keys=27),
        run_case('a key count of 0 must be caught', broken='key0',
                 expect_fail=True, expect_text='/enq/key carries a count', keys=27),
        run_case('key events streamed without /enq/key must be caught', broken='keyunannounced',
                 expect_fail=True, expect_text='every streamed capability was announced'),
    ]
    passed = all(results)
    print(f"\nself-test: {'PASS' if passed else 'FAIL'} ({sum(results)} of {len(results)} cases as expected)")
    sys.exit(0 if passed else 1)

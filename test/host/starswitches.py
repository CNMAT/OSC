#!/usr/bin/env python3
"""OSCMatch.c with its star switches off.

OSC_MATCH_ENABLE_2STARS and OSC_MATCH_ENABLE_NSTARS, defined at the top of
OSCMatch.c, turn off matching a pattern part with two stars, and with more
than two. This builds OSCMatch.c as C, the way a board compiles it, four
times: as it is, with each switch at 0, and with both at 0. As it is, every
case below must match. With a switch off, a part with that many stars must
match nothing, at the end of the address too, and the other counts must match
as before. A build that warns (-Wall -Wextra) fails, and so does a match that
does not finish within LIMIT seconds.

    python3 test/host/starswitches.py [path/to/OSCMatch.c]

The header comes from this tree. Exit status 0 only if all four builds behave
so.
"""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(os.path.dirname(HERE))
CC = os.environ.get("CC", "cc")
LIMIT = 10  # seconds a build's matches may take; four builds stay inside mutants.py's 120

DRIVER = r"""
#include <stdio.h>
#include "OSCMatch.h"
int main(int argc, char **argv){
  for(int i = 1; i + 1 < argc; i += 2){
    int po, ao;
    printf("%d\n", osc_match(argv[i], argv[i + 1], &po, &ao));
  }
  return 0;
}
"""

# pattern, address, stars in the pattern's part
CASES = [
    ("/a*b", "/axb", 1),
    ("/a*", "/a", 1),
    ("/a**b", "/axb", 2),
    ("/a*b*", "/axb", 2),
    ("/a**", "/a", 2),
    ("/a***b", "/axb", 3),
    ("/a*b*c*", "/axbxc", 3),
    ("/a***", "/a", 3),
]

TWO = "#define OSC_MATCH_ENABLE_2STARS 1\n"
MORE = "#define OSC_MATCH_ENABLE_NSTARS 1\n"
# the switch lines set to 0, and the star counts that then match nothing
BUILDS = [
    ((), ()),
    ((TWO,), (2,)),
    ((MORE,), (3,)),
    ((TWO, MORE), (2, 3)),
]


def main():
    source = sys.argv[1] if len(sys.argv) > 1 else os.path.join(LIB, "OSCMatch.c")
    original = open(source).read()
    for line in (TWO, MORE):
        if original.count(line) != 1:
            print(f"  the line {line.strip()!r} is not in {source} exactly once")
            return 1
    bad = 0
    with tempfile.TemporaryDirectory(prefix="osc-star-switches-") as work:
        open(os.path.join(work, "driver.c"), "w").write(DRIVER)
        for lines, off in BUILDS:
            name = " and ".join(l.split()[1] for l in lines) + " 0" if lines else "as it is"
            text = original
            for line in lines:
                text = text.replace(line, line.replace(" 1\n", " 0\n"))
            open(os.path.join(work, "OSCMatch.c"), "w").write(text)
            exe = os.path.join(work, "driver")
            build = subprocess.run(
                [CC, "-std=c99", "-Wall", "-Wextra", "-I", LIB, "-o", exe,
                 os.path.join(work, "driver.c"), os.path.join(work, "OSCMatch.c")],
                capture_output=True, text=True)
            if build.returncode != 0 or build.stderr.strip():
                print(f"  FAIL {name}: {'does not build' if build.returncode else 'warns'}\n"
                      f"{build.stderr}")
                bad += 1
                continue
            args = [s for p, a, _ in CASES for s in (p, a)]
            try:
                got = subprocess.run([exe] + args, check=True, capture_output=True,
                                     text=True, timeout=LIMIT).stdout.split()
            except subprocess.TimeoutExpired:
                print(f"  FAIL {name}: the matches did not finish in {LIMIT} s")
                bad += 1
                continue
            if len(got) != len(CASES):
                print(f"  FAIL {name}: {len(got)} results for {len(CASES)} cases")
                bad += 1
                continue
            for (pattern, address, stars), r in zip(CASES, got):
                want = stars not in off
                if (r == "3") != want:
                    bad += 1
                    print(f"  FAIL {name}: {pattern} against {address} returned {r},"
                          f" want {'a full match' if want else 'none'}")
    if bad:
        print(f"star switches: {bad} failures")
        return 1
    print(f"star switches: {len(CASES)} cases in {len(BUILDS)} builds, each switch"
          " turning off its own count of stars and no other")
    return 0


if __name__ == "__main__":
    sys.exit(main())

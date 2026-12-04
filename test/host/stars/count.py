#!/usr/bin/env python3
"""Count the calls and the depth of the old recursive star search.

Takes OSCMatch.c as it was at a revision that still has osc_match_star_r()
(default b4150b6), wraps that function in a counter, and matches "/" + k '*' +
"z" against "/display" for growing k:

    python3 test/host/stars/count.py [revision]

Prints the calls beside C(n+k, k) for n = 7, and the deepest recursion.
"""
import os
import subprocess
import sys
import tempfile
from math import comb

REV = sys.argv[1] if len(sys.argv) > 1 else "b4150b6"
HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))

DRIVER = r"""
#include <stdio.h>
#include <string.h>
#include "OSCMatch.h"
extern long calls, depth, maxdepth;
int main(void){
  static char pat[4100];
  const int ks[] = {3, 5, 10, 15, 20, 25, 30, 4000};
  for (unsigned i = 0; i < sizeof ks / sizeof *ks; i++) {
    int k = ks[i], po, ao;
    pat[0] = '/'; memset(pat + 1, '*', k); strcpy(pat + 1 + k, k < 4000 ? "z" : "");
    calls = depth = maxdepth = 0;
    int r = osc_match(pat, "/display", &po, &ao);
    printf("%d %ld %ld %d\n", k, calls, maxdepth, r);
  }
  return 0;
}
"""

HEAD = "static int osc_match_star_r(const char *pattern, const char *address)\n{\n"
WRAP = (HEAD +
        "\tcalls++; if(++depth > maxdepth) maxdepth = depth;\n"
        "\tint r = osc_match_star_r_counted(pattern, address);\n"
        "\tdepth--;\n\treturn r;\n}\n"
        "static int osc_match_star_r_counted(const char *pattern, const char *address)\n{\n")


def main():
    src = subprocess.run(["git", "-C", LIB, "show", f"{REV}:OSCMatch.c"],
                         check=True, capture_output=True, text=True).stdout
    if src.count(HEAD) != 1:
        print(f"{REV}:OSCMatch.c has no osc_match_star_r() to count")
        return 1
    src = src.replace(HEAD, WRAP)
    src = src.replace('#include "OSCMatch.h"\n',
                      '#include "OSCMatch.h"\nlong calls, depth, maxdepth;\n'
                      'static int osc_match_star_r_counted(const char *, const char *);\n', 1)
    with tempfile.TemporaryDirectory(prefix="osc-star-count-") as work:
        open(os.path.join(work, "OSCMatch.c"), "w").write(src)
        open(os.path.join(work, "driver.c"), "w").write(DRIVER)
        exe = os.path.join(work, "count")
        subprocess.run(["cc", "-std=c99", "-O1", "-w", "-I", LIB, "-o", exe,
                        os.path.join(work, "driver.c"), os.path.join(work, "OSCMatch.c")],
                       check=True)
        out = subprocess.run([exe], check=True, capture_output=True, text=True).stdout
    print(f"OSCMatch.c at {REV}: \"/\" + k '*' + \"z\" against \"/display\" (n = 7)")
    print(f"  {'k':>5} {'calls':>12} {'C(n+k,k)':>12} {'2C-1':>12} {'depth':>6}")
    for line in out.split("\n"):
        if not line:
            continue
        k, calls, depth, r = (int(x) for x in line.split())
        if k == 4000:   # no 'z': it matches on the first path, so only the depth means anything
            print(f"  {k:>5} {calls:>12} {'-':>12} {'-':>12} {depth:>6}   (\"/\" + 4000 '*', no \"z\": r={r})")
        else:
            c = comb(7 + k, k)
            print(f"  {k:>5} {calls:>12} {c:>12} {2 * c - 1:>12} {depth:>6}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

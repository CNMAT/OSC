#!/usr/bin/env python3
"""Grade the star tests by mutation.

Each mutant is one deliberate break of OSCMatch.c's star and part handling,
or of the test that checks it. For each, this builds `patterns` and
`regressions` the way ../Makefile does, with the broken file in place of the
real one, runs them, and runs ../starswitches.py on the broken OSCMatch.c. A
mutant is caught when any of the three exits non-zero or is killed by the
time limit. A mutant whose text is not found exactly once is reported as not
applied, never as caught.

    python3 test/host/stars/mutants.py          # plain build
    python3 test/host/stars/mutants.py --asan   # under ASan and UBSan, slower

Exit status 0 only if every mutant applied and was caught.
"""
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = os.path.dirname(HERE)
LIB = os.path.dirname(os.path.dirname(HOST))
CXX = os.environ.get("CXX", "c++")
FLAGS = ["-std=c++11", "-I", os.path.join(HOST, "shim"), "-I", LIB, "-w"]
SAN = ["-fsanitize=address,undefined", "-fno-omit-frame-pointer"]
SUITES = ["patterns", "regressions"]
SWITCHES = os.path.join(HOST, "starswitches.py")
LIMIT = 120  # seconds per suite run; the suites' own alarms fire well before

# (name, file, text, replacement)
MUTANTS = [
    ("trailing stars are not stepped over", "OSCMatch.c",
     "if(*address == '\\0' && *pattern == '*' && osc_match_star(pattern, address)){",
     "if(0){"),
    ("trailing stars are stepped over with more after them", "OSCMatch.c",
     "*pattern == '*' && osc_match_star(pattern, address)){",
     "*pattern == '*'){"),
    ("trailing stars go round the switches", "OSCMatch.c",
     "&& osc_match_star(pattern, address)){",
     "&& osc_match_star_n(pattern, address)){"),
    ("the switch for two stars turns off three too", "OSCMatch.c",
     "if(num_stars == 2){",
     "if(num_stars >= 2){"),
    ("the switch for more than two turns off two too", "OSCMatch.c",
     "if(num_stars > 2){",
     "if(num_stars >= 2){"),
    ("'?' and a [...] may take a '/' of the address", "OSCMatch.c",
     "if(*address == '/' && *pattern != '/'){",
     "if(0){"),
    ("a [...] in osc_match()'s loop may reach past the part's '/'", "OSCMatch.c",
     "while(*pattern != ']' && *pattern != '/' && *pattern != '\\0'){",
     "while(*pattern != ']' && *pattern != '\\0'){"),
    ("a {...} in osc_match()'s loop may reach past the part's '/'", "OSCMatch.c",
     "while(*pattern != '}' && *pattern != '/' && *pattern != '\\0'){",
     "while(*pattern != '}' && *pattern != '\\0'){"),
    ("no backing up to the most recent star", "OSCMatch.c",
     "\t\tp = star_p;\n\t\ta = ++star_a;",
     "\t\treturn 0;"),
    ("backing up does not move the address on", "OSCMatch.c",
     "\t\ta = ++star_a;",
     "\t\ta = star_a;"),
    ("backing up goes to the first star, not the most recent", "OSCMatch.c",
     "\t\t\tstar_p = ++p;\n\t\t\tstar_a = a;",
     "\t\t\tif(star_p == 0){ star_p = p + 1; star_a = a; }\n\t\t\t++p;"),
    ("a {...} takes one character", "OSCMatch.c",
     "\t\t\t\ta += n;",
     "\t\t\t\ta += 1;"),
    ("an address part used up is given up on, not backed up from", "OSCMatch.c",
     "\t\t/* a mismatch, or one side ran out: the most recent '*' takes one more */",
     "\t\tif(a_end) return 0;"),
    ("a star may take the '/' that ends the part", "OSCMatch.c",
     "if(star_p == 0 || *star_a == '/' || *star_a == '\\0'){",
     "if(star_p == 0 || *star_a == '\\0'){"),
    ("a [...] may reach past the '/' that ends the part", "OSCMatch.c",
     "while(*next != closer && *next != '/' && *next != '\\0'){",
     "while(*next != closer && *next != '\\0'){"),
    ("a part's end is not checked before its elements", "OSCMatch.c",
     "\t\tif(p_end && a_end){\n\t\t\treturn 1;\n\t\t}",
     "\t\tif(p_end){\n\t\t\treturn 1;\n\t\t}"),
    # the guard that keeps the comparison with the spec from being vacuous: a
    # 'q' leading every random pattern part, where no address has one, leaves
    # nothing to match, and the library agrees with the spec on all of it
    ("the random patterns can match nothing", "test/host/patterns.cpp",
     'strcat(pat,"/");',
     'strcat(pat,"/q");'),
]


def build(work, srcdir, suite, asan):
    out = os.path.join(work, suite)
    srcs = [os.path.join(srcdir, "test/host", suite + ".cpp")] + [
        os.path.join(srcdir, f) for f in
        ("OSCData.cpp", "OSCMessage.cpp", "OSCBundle.cpp", "OSCMatch.c")]
    # the headers come from the real tree (-I LIB); no mutant touches them
    cmd = [CXX] + FLAGS + (SAN if asan else []) + srcs + ["-o", out]
    subprocess.run(cmd, check=True, capture_output=True)
    return out


def run(binary, *args):
    env = dict(os.environ, ASAN_OPTIONS="detect_leaks=0")
    try:
        p = subprocess.run([binary, *args], capture_output=True, text=True, timeout=LIMIT, env=env)
        tail = (p.stdout.strip().splitlines() or [""])[-1]
        return p.returncode, tail
    except subprocess.TimeoutExpired:
        return "timeout", ""


def main():
    asan = "--asan" in sys.argv
    work = tempfile.mkdtemp(prefix="osc-star-mutants-")
    try:
        src = os.path.join(work, "src")
        os.makedirs(os.path.join(src, "test/host"))
        for f in ("OSCData.cpp", "OSCMessage.cpp", "OSCBundle.cpp", "OSCMatch.c"):
            shutil.copy(os.path.join(LIB, f), src)
        for s in SUITES:
            shutil.copy(os.path.join(HOST, s + ".cpp"), os.path.join(src, "test/host"))

        # the unbroken file first: every check must pass, or nothing below means anything
        for s in SUITES:
            code, tail = run(build(work, src, s, asan))
            if code != 0:
                print(f"control: {s} fails on the unbroken files ({code}): {tail}")
                return 1
        code, tail = run(sys.executable, SWITCHES, os.path.join(src, "OSCMatch.c"))
        if code != 0:
            print(f"control: starswitches.py fails on the unbroken files ({code}): {tail}")
            return 1
        print(f"control: {', '.join(SUITES)} and starswitches.py pass on the unbroken files")

        caught = applied = 0
        for name, rel, text, repl in MUTANTS:
            path = os.path.join(src, rel)
            original = open(path).read()
            if original.count(text) != 1:
                print(f"  NOT APPLIED ({original.count(text)} matches)  {name}")
                continue
            applied += 1
            open(path, "w").write(original.replace(text, repl))
            try:
                verdicts = []
                for s in SUITES:
                    code, tail = run(build(work, src, s, asan))
                    if code != 0:
                        verdicts.append(f"{s} {'timed out' if code == 'timeout' else 'exit ' + str(code)}")
                if rel == "OSCMatch.c":
                    code, tail = run(sys.executable, SWITCHES, path)
                    if code != 0:
                        verdicts.append(f"starswitches {'timed out' if code == 'timeout' else 'exit ' + str(code)}")
                if verdicts:
                    caught += 1
                    print(f"  caught       {name}: {', '.join(verdicts)}")
                else:
                    print(f"  NOT CAUGHT   {name}")
            finally:
                open(path, "w").write(original)
        print(f"{caught} of {len(MUTANTS)} mutants caught, {applied} applied"
              f"{' (ASan + UBSan)' if asan else ''}")
        return 0 if caught == applied == len(MUTANTS) else 1
    finally:
        shutil.rmtree(work)


if __name__ == "__main__":
    sys.exit(main())

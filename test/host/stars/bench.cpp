// How long one osc_match() takes as the stars in a part grow, after one with
// no star at all. Build it against any OSCMatch.c, before and after a change;
// README.md has the lines.
//
//   ./bench [budget-seconds]
//
// A call that takes over 0.2 s is timed 3 times and the median shown. A faster
// one is timed in batches of about a millisecond, at least 5 batches and 0.2 s
// in all, and the median batch divided by its size shown. A call that runs past
// the budget (default 30 s) ends the run with its row marked.
#include "OSCMatch.h"
#include <chrono>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <algorithm>
#include <vector>

static char row[160];
static size_t rowLen;
static void overBudget(int) {
    static const char tail[] = "   over budget, stopped\n";
    if (write(1, row, rowLen) < 0 || write(1, tail, sizeof tail - 1) < 0) {}
    _exit(0);
}
static double now() {
    return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
static void time_one(const char *label, const char *pattern, const char *address, int budget) {
    snprintf(row, sizeof row, "  %-44s", label);
    rowLen = strlen(row);
    fflush(stdout);
    std::vector<double> t;   // seconds per call, one entry per sample
    int r = 0, po, ao;
    long batch = 1, calls = 0;
    alarm(budget);
    double t0 = now();
    r = osc_match(pattern, address, &po, &ao);
    double first = now() - t0;
    alarm(0);
    calls = 1;
    if (first > 0.2) {
        t.push_back(first);
        for (int i = 0; i < 2; i++) {
            alarm(budget); t0 = now();
            osc_match(pattern, address, &po, &ao);
            t.push_back(now() - t0); alarm(0); calls++;
        }
    } else {
        batch = first > 0 ? (long)(1e-3 / first) : 1000000;
        if (batch < 1) batch = 1;
        if (batch > 1000000) batch = 1000000;
        double total = 0;
        alarm(budget);
        while (total < 0.2 || t.size() < 5) {
            t0 = now();
            for (long i = 0; i < batch; i++) r |= osc_match(pattern, address, &po, &ao);
            double dt = now() - t0;
            t.push_back(dt / batch);
            total += dt; calls += batch;
        }
        alarm(0);
    }
    std::sort(t.begin(), t.end());
    double med = t[t.size() / 2];
    const char *unit = "s"; double v = med;
    if (med < 1e-6) { v = med * 1e9; unit = "ns"; }
    else if (med < 1e-3) { v = med * 1e6; unit = "us"; }
    else if (med < 1) { v = med * 1e3; unit = "ms"; }
    printf("%s  r=%d  %10.3f %-2s  (%ld calls)\n", row, r, v, unit, calls);
}

int main(int argc, char **argv) {
    int budget = argc > 1 ? atoi(argv[1]) : 30;
    signal(SIGALRM, overBudget);
#ifdef __OPTIMIZE__
    const char *opt = "optimised";
#else
    const char *opt = "not optimised";
#endif
    printf("compiler: %s, %s; budget %d s a call\n", __VERSION__, opt, budget);
    printf("one match, pattern against address; r is osc_match()'s return\n");
    static char pat[8200];
    char label[64];
    // no star: osc_match()'s own loop, character by character to the last
    time_one("\"/display/x\" vs \"/display/y\", no star", "/display/x", "/display/y", budget);
    {   // one star with a long run after it: the old code walked to the end of
        // each part and refused at the first comparison back from there;
        // osc_match_star_n() backs up once per character of the address part
        // and rescans what is left
        static char a1000[1002];
        a1000[0] = '/'; memset(a1000 + 1, 'a', 1000); a1000[1001] = 0;
        pat[0] = '/'; pat[1] = '*'; memset(pat + 2, 'a', 1000); strcpy(pat + 1002, "b");
        time_one("\"/*\" + 1000 'a' + \"b\" vs \"/\" + 1000 'a'", pat, a1000, budget);
    }
    const int ks[] = {1, 2, 3, 5, 10, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80, 100, 400, 4000};
    for (size_t i = 0; i < sizeof ks / sizeof *ks; i++) {
        int k = ks[i];
        pat[0] = '/'; memset(pat + 1, '*', k); strcpy(pat + 1 + k, "z");
        snprintf(label, sizeof label, "\"/\" + %d '*' + \"z\" vs /display", k);
        time_one(label, pat, "/display", budget);
    }
    {   // stars between literals each could take: the old search tried every way
        char *p = pat; *p++ = '/';
        for (int i = 0; i < 100; i++) { *p++ = '*'; *p++ = 'a'; }
        strcpy(p, "*b");
        char a32[34] = "/"; memset(a32 + 1, 'a', 32); a32[33] = 0;
        time_one("\"/\" + \"*a\" x 100 + \"*b\" vs \"/\" + 32 'a'", pat, a32, budget);
    }
    {   // the new search's slowest shape: a long run after the last star, rescanned
        // once per character of the address part (1001*1002/2 + 3 steps)
        static char a1000[1002];
        a1000[0] = '/'; memset(a1000 + 1, 'a', 1000); a1000[1001] = 0;
        pat[0] = '/'; memset(pat + 1, '*', 3); memset(pat + 4, 'a', 1000); strcpy(pat + 1004, "b");
        time_one("\"/***\" + 1000 'a' + \"b\" vs \"/\" + 1000 'a'", pat, a1000, budget);
    }
    return 0;
}

// Pattern-matching semantics, so the bounds added to OSCMatch.c can be shown
// not to have changed what matches. osc_match(pattern, address, ...).
#include "OSCMatch.h"
#include "OSCMessage.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <signal.h>
#include <unistd.h>
static int fails=0;
// a matcher that loops forever fails the suite instead of stalling it
static void hung(int){
  static const char m[]="  FAIL patterns did not finish in 60 s\n";
  if(write(1,m,sizeof m-1)<0){}
  _exit(1);
}
static bool full(const char*pat,const char*addr){
  int po=0,ao=0; int r=osc_match(pat,addr,&po,&ao);
  return (r & OSC_MATCH_ADDRESS_COMPLETE) && (r & OSC_MATCH_PATTERN_COMPLETE);
}
static void t(const char*pat,const char*addr,bool want){
  bool got=full(pat,addr);
  if(got!=want){ fails++; printf("  FAIL %-16s vs %-14s got %d want %d\n",pat,addr,got,want); }
}
// the return code, and how far into each string it got
static void rc(const char*pat,const char*addr,int want,int want_po,int want_ao){
  int po=-1,ao=-1; int r=osc_match(pat,addr,&po,&ao);
  if(r!=want||po!=want_po||ao!=want_ao){ fails++;
    printf("  FAIL %-16s vs %-14s got %d (%d,%d) want %d (%d,%d)\n",pat,addr,r,po,ao,want,want_po,want_ao); }
}

// ---------------------------------------------------------------------------
// The rules again, written from the OSC 1.0 specification and sharing no code
// with OSCMatch.c: https://opensoundcontrol.stanford.edu/spec-1_0.html, "OSC
// Message Dispatching and Pattern Matching". It tries every way a part can
// match, so it is exact and slow, which is fine for parts this short.
// ---------------------------------------------------------------------------
static bool ref_part(const char*p,const char*pe,const char*a,const char*ae){
  if(p==pe) return a==ae;
  if(*p=='*'){                            // "any sequence of zero or more characters"
    for(const char*s=a;;s++){ if(ref_part(p+1,pe,s,ae)) return true; if(s==ae) return false; } }
  if(*p=='{'){                            // "matches any of the strings in the list"
    const char*close=p+1; while(*close!='}') close++;
    for(const char*alt=p+1;;){
      const char*end=alt; while(end<close && *end!=',') end++;
      size_t n=end-alt;
      if((size_t)(ae-a)>=n && memcmp(alt,a,n)==0 && ref_part(close+1,pe,a+n,ae)) return true;
      if(end==close) return false;
      alt=end+1; } }
  if(a==ae) return false;                 // everything else takes one character
  if(*p=='?') return ref_part(p+1,pe,a+1,ae);
  if(*p=='['){                            // a set; '!' first negates it, x-y is a range
    const char*q=p+1; bool neg=(*q=='!'), in=false; if(neg) q++;
    for(; *q!=']'; q++){
      if(q[1]=='-' && q[2]!=']'){ if(*a>=q[0] && *a<=q[2]) in=true; q+=2; }
      else if(*q==*a) in=true; }
    return in!=neg && ref_part(q+1,pe,a+1,ae); }
  return *p==*a && ref_part(p+1,pe,a+1,ae);   // "can match only the same character"
}
// "the same number of parts", each matching the corresponding part
static bool ref(const char*pat,const char*adr){
  for(;;){
    const char*pe=strchr(pat+1,'/'); if(!pe) pe=pat+strlen(pat);
    const char*ae=strchr(adr+1,'/'); if(!ae) ae=adr+strlen(adr);
    if(!ref_part(pat+1,pe,adr+1,ae)) return false;
    if(!*pe || !*ae) return !*pe && !*ae;
    pat=pe; adr=ae;
  }
}
// What route(adr) should hand on of a message sent to pat: where the pattern's
// part facing the address's last part ends, when each part of the address
// matches the part of the pattern in its place; otherwise 0. route() is not in
// OSC 1.0: this is the specification's matching of parts, applied to as many
// parts as the address has.
static int ref_route(const char*pat,const char*adr){
  for(const char*p=pat;;){
    const char*pe=strchr(p+1,'/'); if(!pe) pe=p+strlen(p);
    const char*ae=strchr(adr+1,'/'); if(!ae) ae=adr+strlen(adr);
    if(!ref_part(p+1,pe,adr+1,ae)) return 0;
    if(!*ae) return (int)(pe-pat);   // the address used up: hand on from here
    if(!*pe) return 0;               // the pattern used up first
    p=pe; adr=ae;
  }
}
static uint32_t seed=0x2026C0DE;          // fixed, so a failure can be reproduced
static unsigned rnd(unsigned n){ seed^=seed<<13; seed^=seed>>17; seed^=seed<<5; return seed%n; }

// Random patterns and addresses, the library against ref(). A pattern part has
// zero to five stars among up to six other elements, so it can be empty; an
// address part has up to six letters. Three patterns in four have as many
// parts as their address, and the rest one or two parts against one to three:
// a '?' or a '[...]' that took a '/' of the address would match there, and a
// pattern with more parts than its address is what route() hands on from.
// Every '{...}' here has alternatives of one length, where taking the first
// that fits, as osc_match() does, is exact (README.md, Known gaps).
static void against_spec(){
  static const char*el[]={"a","b","c","?","[ab]","[!a]","[a-b]","[!b-c]",
                          "{a,b}","{c,a,b}","{ab,ca}","{bc}"};
  const long trials=100000; long matched=0, refused=0, wrong=0, missed=0, uneven=0;
  long handed=0, route_wrong=0;   // route(): handed on at a part boundary, and wrong
  for(long k=0;k<trials;k++){
    char pat[160]="", adr[40]="";
    int pparts=1+rnd(2), aparts=rnd(4)==0 ? 1+rnd(3) : pparts;
    if(pparts!=aparts) uneven++;
    for(int n=aparts; n>0; n--){
      strcat(adr,"/");
      for(int c=rnd(7); c>0; c--){ char s[2]={(char)('a'+rnd(3)),0}; strcat(adr,s); }
    }
    for(int n=pparts; n>0; n--){
      strcat(pat,"/");
      for(unsigned stars=rnd(6), others=rnd(7); stars+others; ){
        if(stars && rnd(stars+others)<stars){ strcat(pat,"*"); stars--; }
        else { strcat(pat,el[rnd(sizeof el/sizeof *el)]); others--; }
      }
    }
    bool want=ref(pat,adr), got=full(pat,adr);
    if(want) matched++; else refused++;
    if(got!=want){ missed+=want;
      if(++wrong<=20) printf("  FAIL %-30s vs %-14s got %d, the spec says %d\n",pat,adr,got,want); }
    // and what route() hands on, through OSCMessage::match() itself
    OSCMessage msg(pat);
    int want_at=ref_route(pat,adr), got_at=msg.match(adr);
    if(want_at && pparts>aparts) handed++;
    if(got_at!=want_at && ++route_wrong<=10)
      printf("  FAIL route: %-23s vs %-14s hands on at %d, the spec's parts say %d\n",
             pat,adr,got_at,want_at);
  }
  // not vacuous: plenty on each side, so a matcher that always says yes or
  // always says no fails too; and enough handed on from part of the pattern
  bool both = matched>=5000 && refused>=5000 && handed>=500;
  printf("  %ld random patterns against the spec, %ld with parts the address does not have:"
         " %ld match, %ld do not, %ld disagree (%ld missed, %ld matched wrongly);"
         " route() hands on from part of the pattern in %ld, and %ld disagree%s\n",
         matched+refused,uneven,matched,refused,wrong,missed,wrong-missed,handed,route_wrong,
         both?"":" -- TOO FEW ON ONE SIDE");
  fails += wrong + route_wrong + !both;
}

int main(){
  setvbuf(stdout,NULL,_IONBF,0);   // so a FAIL line printed before a hang is not lost
  signal(SIGALRM,hung); alarm(60);
  // literals
  t("/a/b","/a/b",true);   t("/a/b","/a/c",false);
  // ?
  t("/a/?","/a/b",true);   t("/a/?","/a/bc",false);
  // *
  t("/a/*","/a/bcd",true); t("/*/b","/a/b",true);
  t("/a*d","/abcd",true);   // * matches "bc"; it only refuses to cross /
  t("/a*d","/a/d",false);   // (until 2026-12 this case sat inside the comment above)
  // multi-star within a segment
  t("/*b*","/abc",true);   t("/*x*","/abc",false);
  // One star and two had code of their own until 2026-12, which walked the
  // part backwards from its end. Where it was wrong, it says.
  t("/*[ab]","/xa",true);       // was false: a [...] after the last star never matched
  t("/*[!ab]","/xa",false);
  t("/*{foo,bar}","/xbar",true); // was false, the same way
  t("/**b","/b",true);          // was false: the two stars could not both match nothing
  // A '*' matches nothing at the end of the address too. Until 2026-12 the
  // loop stopped when the address ran out with the pattern on a '*', and
  // returned ADDRESS_COMPLETE alone.
  t("/s/l*","/s/l",true);  t("/l*","/l",true);   t("/l**","/l",true);
  t("/l*x","/lx",true);    // the star was not last: this always matched
  t("/l*","/m",false);     t("/l*x","/l",false); t("/l*","/",false);
  rc("/s/l*","/s/l",3,5,4);
  rc("/l*/x","/l",1,3,2);  // address used up; the pattern stops at its next part, for route()
  rc("/l*x","/l",1,2,2);   // a star with more after it is not stepped over
  // Three or more stars in a part, which went to a search that tried every
  // way of sharing the address out among them. Where it was wrong, it says.
  t("/***","/display",true);  t("/***z","/display",false); t("/***y","/display",true);
  t("/*d*s*y","/display",true); t("/*d*s*x","/display",false);
  t("/***a***","/a",true);     // was false: two stars left could not match nothing
  t("/***[ab]","/xa",true);    t("/***[!ab]","/xa",false);
  t("/***{foo,bar}","/xbar",true); // was false: a {...} took one character
  t("/***{ab}b","/ab",false);  // was true, for the same reason
  t("/a***/b","/a/b",true);    // was false: the stars facing an empty rest of a part
  t("/***/***","/x/y",true); t("/***x/b","/ax/c",false);
  // "abc" leaves 'c' nothing; the star takes 'a' and then "b" fits
  t("/***{abc,b}c","/abc",true);
  rc("/***[a/]","/xa",0,0,0);  // a [...] in a part cannot reach past its '/' (was 1, at 6)
  // Not what OSC 1.0 says ("ab" then "c" would match), but what osc_match()
  // does with or without stars: the first alternative that fits is taken and
  // never revisited. Pinned here so that a change to it is seen.
  t("/{a,ab}c","/abc",false);  t("/***{a,ab}c","/abc",false);
  // Two more the spec matches and this does not, both from a {...} whose
  // alternatives differ in length (OSCMatch.c, above osc_match_star_n()): the
  // first that fits is taken, and an early {...} is not moved on. Until
  // 2026-12 both matched, only because a {...} took one character whatever
  // it matched; that same rule made "/***{ab}b" match "/ab".
  t("/***{ab,a}b","/ab",false); t("/**{abc,b}*cd","/abcd",false);
  t("/*{ab,a}b","/ab",false);   // one star: until 2026-12 no {...} after it matched
  // An empty alternative never matches, though OSC 1.0 lists no exception
  // for it, and it ends the search, so the alternatives after it are never
  // tried: a {...} reports how many characters it took, and none reads as no
  // match. Pinned too.
  t("/a{b,}c","/ac",false);  t("/a{,b}c","/abc",false);
  // A '*' in the address, which here is the handler's own string, takes the
  // pattern's part facing it unread, malformed or not. Pinned as it is.
  t("/[a","/*",true);
  // bracket set
  t("/a/[bc]","/a/b",true);  t("/a/[bc]","/a/d",false);
  // bracket range
  t("/a/[a-z]","/a/q",true); t("/a/[a-z]","/a/Q",false);
  t("/a/[0-9]","/a/5",true); t("/a/[0-9]","/a/x",false);
  // negated bracket
  t("/a/[!bc]","/a/d",true); t("/a/[!bc]","/a/b",false);
  // curly alternatives
  t("/a/{foo,bar}","/a/foo",true);
  t("/a/{foo,bar}","/a/bar",true);
  t("/a/{foo,bar}","/a/baz",false);
  t("/{x,y}/b","/y/b",true);
  // combinations
  t("/a/[a-c]*","/a/bzzz",true);
  t("/a/?[0-9]","/a/x7",true);
  // A '/' of the address is matched by a '/' of the pattern and nothing else.
  // Until 2026-12 '?', '[!...]' and a range took one in osc_match()'s own
  // loop, so one part of the pattern matched two of the address.
  t("/a?b","/a/b",false);       // was true
  t("/a[!x]b","/a/b",false);    // was true
  t("/a[.-0]b","/a/b",false);   // was true: '/' lies between '.' and '0'
  t("/a?","/a/",false);         // was true
  rc("/?*","//",0,0,0);         // was 1, at 2 and 2
  t("/a?b","/axb",true);  t("/a[!x]b","/ayb",true);
  // and a '/' of the pattern ends a [...] or a {...}, as it ends a part
  t("/[a/]x","/ax",false);      // was true
  t("/{a/b}x","/ax",false);     // was true
  t("/a[/]b","/a/b",false);     // was true
  // malformed patterns must simply not match, and must not crash
  const char* bad[]={"/a[bc","/a{b,c","/a]b","/a}b","/a[","/a{","/a[a-","/a[!","{","}","[","]","/*[","/*{a",
                     "/***[","/***{a","/***]","/***}","/***[a/]","/***{a/b}","/***[a-","/***[!"};
  for(unsigned i=0;i<sizeof bad/sizeof *bad;i++){
    if(full(bad[i],"/abc")){ fails++; printf("  FAIL malformed %s matched /abc\n",bad[i]); }
    full("/abc",bad[i]);
  }
  against_spec();
  printf("\n%s (%d failures)\n", fails?"PATTERN SEMANTICS CHANGED":"pattern semantics unchanged", fails);
  return fails?1:0;
}

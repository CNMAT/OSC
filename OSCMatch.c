#define OSC_MATCH_ENABLE_2STARS 1
#define OSC_MATCH_ENABLE_NSTARS 1
/*
 Written by John MacCallum, The Center for New Music and Audio Technologies,
 University of California, Berkeley.  Copyright (c) 2009, The Regents of
 the University of California (Regents).
 Permission to use, copy, modify, distribute, and distribute modified versions
 of this software and its documentation without fee and without a signed
 licensing agreement, is hereby granted, provided that the above copyright
 notice, this paragraph and the following two paragraphs appear in all copies,
 modifications, and distributions.
 
 IN NO EVENT SHALL REGENTS BE LIABLE TO ANY PARTY FOR DIRECT, INDIRECT,
 SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, INCLUDING LOST PROFITS, ARISING
 OUT OF THE USE OF THIS SOFTWARE AND ITS DOCUMENTATION, EVEN IF REGENTS HAS
 BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 
 REGENTS SPECIFICALLY DISCLAIMS ANY WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 PURPOSE. THE SOFTWARE AND ACCOMPANYING DOCUMENTATION, IF ANY, PROVIDED
 HEREUNDER IS PROVIDED "AS IS". REGENTS HAS NO OBLIGATION TO PROVIDE
 MAINTENANCE, SUPPORT, UPDATES, ENHANCEMENTS, OR MODIFICATIONS.
 */
#include <string.h>
#include "OSCMatch.h"

static int osc_match_star(const char *pattern, const char *address);
static int osc_match_star_n(const char *pattern, const char *address);
static int osc_match_single_char(const char *pattern, const char *address);
static int osc_match_bracket(const char *pattern, const char *address);
static int osc_match_curly_brace(const char *pattern, const char *address);

int osc_match(const char *pattern, const char *address, int *pattern_offset, int *address_offset)
{
	if(!strcmp(pattern, address)){
		*pattern_offset = strlen(pattern);
		*address_offset = strlen(address);
		return OSC_MATCH_ADDRESS_COMPLETE | OSC_MATCH_PATTERN_COMPLETE;
	}
	
	const char *pattern_start;
	const char *address_start;
	
	pattern_start = pattern;
	address_start = address;
	
	*pattern_offset = 0;
	*address_offset = 0;
	
	while(*address != '\0' && *pattern != '\0'){
		if(*pattern == '*'){
			if(!osc_match_star(pattern, address)){
				return 0;
			}
			while(*pattern != '/' && *pattern != '\0'){
				pattern++;
			}
			while(*address != '/' && *address != '\0'){
				address++;
			}
		}else if(*address == '*'){
			while(*pattern != '/' && *pattern != '\0'){
				pattern++;
			}
			while(*address != '/' && *address != '\0'){
				address++;
			}
		}else{
			int n = 0;
			/* A '/' of the address is matched by a '/' of the pattern and
			   nothing else. Until 2026-12 a '?', a '[!...]' or a range such
			   as '[.-0]' took one here, so one part of the pattern matched
			   two of the address: "/a?b" matched "/a/b". */
			if(*address == '/' && *pattern != '/'){
				return 0;
			}
			if(!(n = osc_match_single_char(pattern, address))){
				return 0;
			}
			/* These skip-to-the-closer scans had no upper bound, so an
			   unterminated '[' or '{' in an incoming pattern ran off the end
			   of the string.  Stop at the terminator and report no match.
			   A '/' ends the part, so it ends the scan too, as it does in
			   osc_match_star_n(): "/[a/]x" is the two parts "[a" and "]x",
			   and until 2026-12 it matched "/ax". */
			if(*pattern == '['){
				while(*pattern != ']' && *pattern != '/' && *pattern != '\0'){
					pattern++;
				}
				if(*pattern != ']'){
					return 0;
				}
				pattern++;
				address++;
			}else if(*pattern == '{'){
				while(*pattern != '}' && *pattern != '/' && *pattern != '\0'){
					pattern++;
				}
				if(*pattern != '}'){
					return 0;
				}
				pattern++;
				address += n;
			}else{
				pattern++;
				address++;
			}
		}
	}
	
	/* The address can run out while the pattern is still on a '*'. A '*'
	   matches zero characters too, so a part with only stars left is
	   complete: "/s/l*" matches "/s/l". The loop above stops as soon as
	   the address ends, and until 2026-12 this returned ADDRESS_COMPLETE
	   alone, so fullMatch() and dispatch() refused it. osc_match_star()
	   decides, as for a '*' met in the loop, so its switches hold here too. */
	if(*address == '\0' && *pattern == '*' && osc_match_star(pattern, address)){
		while(*pattern != '/' && *pattern != '\0'){
			pattern++;
		}
	}
	
	*pattern_offset = pattern - pattern_start;
	*address_offset = address - address_start;
	
	int r = 0;
	
	if(*address == '\0') {
		r |= OSC_MATCH_ADDRESS_COMPLETE;
	}
	
	if(*pattern == '\0') {
		r |= OSC_MATCH_PATTERN_COMPLETE;
	}
	
	return r;
}

/* A part of the pattern from its first '*' on, against the address from the
   character that '*' faces to the end of its part. Until 2026-12 one star
   and two had code of their own, which walked both parts backwards from
   their ends: there a '[...]' or '{...}' after the last star never matched,
   since 00ae88c made osc_match_single_char() refuse the ']' or '}' it met
   first, and two stars could not both match nothing ("**b" against "b").
   Every count now goes to osc_match_star_n(). The switches at the top of
   this file still turn off parts with two stars, and with more than two,
   counting as before every '*' from the first to the end of the part, one
   inside a '[...]' or '{...}' too. */
static int osc_match_star(const char *pattern, const char *address)
{
#if (OSC_MATCH_ENABLE_2STARS != 1) || (OSC_MATCH_ENABLE_NSTARS != 1)
	int num_stars = 0;
	const char *p;
	for(p = pattern; *p != '/' && *p != '\0'; p++){
		if(*p == '*'){
			num_stars++;
		}
	}
#if (OSC_MATCH_ENABLE_2STARS != 1)
	if(num_stars == 2){
		return 0;
	}
#endif
#if (OSC_MATCH_ENABLE_NSTARS != 1)
	if(num_stars > 2){
		return 0;
	}
#endif
#endif
	return osc_match_star_n(pattern, address);
}

/* A part with one or more stars. The pattern part runs from its first '*'
   to the next '/' or '\0'; the address part from the character that '*' is
   matched against to its next '/' or '\0'.

   Three or more stars used to go to a recursive search that tried every
   way of sharing the address part out among the stars and remembered
   nothing: 2*C(n+k, k) - 1 calls for k stars and n characters, one level
   deeper for each character of either part. The pattern is the address
   that arrived off the wire (see OSCMessage::match()), so the client chose
   k. "/" with forty '*' and a 'z' took 0.1 s against "/display", and eighty
   took 8.5 s, on an Apple M5 with clang 21 at -O1; no board was measured.
   And when the address part ran out first, two or more stars left at the
   end of the pattern part did not match nothing.

   Now it is the usual greedy match with one point to back up to. A '*'
   first takes nothing; when something after it fails, the most recent '*'
   takes one more character and matching resumes just after it. Earlier
   stars never need to grow: when every other element matches a fixed
   number of characters, placing what lies between two stars as early as
   it fits leaves the most for what follows. A '{...}' whose alternatives
   differ in length breaks that in two ways: the first alternative that
   fits is the one taken, as in osc_match() itself, and placed early it can
   end later than it would further on, where an earlier star would have to
   grow. Either way a match OSC 1.0 allows can be missed: the part
   "***{ab,a}b" against "ab", or "**{abc,b}*cd" against "abcd". The search
   before found those two only because it let a '{...}' take one character
   whatever it matched. No recursion, and since each backing-up moves on
   by one character and never back, at most n+1 passes over the pattern
   part. */
static int osc_match_star_n(const char *pattern, const char *address)
{
	const char *p = pattern, *a = address;
	const char *star_p = 0, *star_a = 0;
	for(;;){
		if(*p == '*'){
			star_p = ++p;
			star_a = a;
			continue;
		}
		int p_end = (*p == '/' || *p == '\0');
		int a_end = (*a == '/' || *a == '\0');
		if(p_end && a_end){
			return 1;
		}
		if(!p_end && !a_end){
			const char *next = p + 1;
			if(*p == '[' || *p == '{'){
				const char closer = (*p == '[') ? ']' : '}';
				while(*next != closer && *next != '/' && *next != '\0'){
					next++;
				}
				if(*next != closer){
					return 0;	/* unterminated: malformed, matches nothing */
				}
				next++;
			}
			/* how many characters it took: one, or a '{...}' alternative's length */
			int n = osc_match_single_char(p, a);
			if(n){
				p = next;
				a += n;
				continue;
			}
		}
		/* a mismatch, or one side ran out: the most recent '*' takes one more */
		if(star_p == 0 || *star_a == '/' || *star_a == '\0'){
			return 0;
		}
		p = star_p;
		a = ++star_a;
	}
}

static int osc_match_single_char(const char *pattern, const char *address)
{
	switch(*pattern){
		case '[':
			return osc_match_bracket(pattern, address);
		case ']':
			/* A ']' reached as a pattern character has no opener in front of
			   it -- a well-formed '[...]' is consumed as a unit by the caller,
			   which never lands here.  The old code scanned backwards for '['
			   with no lower bound and walked off the front of the buffer on
			   malformed input.  Malformed pattern, so: no match. */
			return 0;
		case '{':
			return osc_match_curly_brace(pattern, address);
		case '}':
			/* Same as ']' above. */
			return 0;
		case '?':
			return 1;
		default:
			if(*pattern == *address){
				return 1;
			}else{
				return 0;
			}
	}
	return 0;
}

static int osc_match_bracket(const char *pattern, const char *address)
{
	pattern++;
	int val = 1;
	if(*pattern == '!'){
		pattern++;
		val = 0;
	}
	int matched = !val;
	while(*pattern != ']' && *pattern != '\0'){
		// the character we're on now is the beginning of a range.
		// *(pattern+1) is safe to read whenever *pattern is not the terminator,
		// and once it is known to be '-' then *(pattern+2) is in bounds too --
		// but it may BE the terminator, and stepping pattern += 3 over that
		// would walk off the end of the string. An incoming address is passed
		// to osc_match() as the pattern, so "/x[a-" is attacker-supplied.
		if(*(pattern + 1) == '-' && *(pattern + 2) != '\0' && *(pattern + 2) != ']'){
			if(*address >= *pattern && *address <= *(pattern + 2)){
				matched = val;
				break;
			}else{
				pattern += 3;
			}
		}else{
			// just test the character
			if(*pattern == *address){
				matched = val;
				break;
			}
			pattern++;
		}
	}
	return matched;
}

static int osc_match_curly_brace(const char *pattern, const char *address)
{
	pattern++;
	const char *ptr = pattern;
	while(*ptr != '}' && *ptr != '\0' && *ptr != '/'){
		while(*ptr != '}' && *ptr != '\0' && *ptr != '/' && *ptr != ','){
			ptr++;
		}
		int n = ptr - pattern;
		if(!strncmp(pattern, address, n)){
			return n;
		}
		//Only a ',' introduces another alternative. The inner loop also stops
		//on '}', '/' and '\0', and advancing past the terminator here walked
		//off the end of the string.
		if(*ptr != ','){
			break;
		}
		ptr++;
		pattern = ptr;
	}
	return 0;
}
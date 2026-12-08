#!/usr/bin/env bash
# RR-1..3 — the pull request description carries a current review record,
# a required pass skipped there carries a derogation, and the clone can start
# the passes (docs/conventions/review-tiers.md § Details and § Checks).
#   RR-1  the description shows one `## Review record` heading (outside
#         fences and comments), and the record names the head the pull
#         request has now: a hexadecimal token of seven characters or more
#         that is a prefix of the head commit. A record that is missing, or
#         that names an earlier head, is a record to write or to renew. It
#         shows that a statement was made; it does not prove the passes were
#         good. It fails too when another heading shows the same title (two
#         spaces, another level, an entity, bold...), or when markup above
#         the heading is left open: the record read would not be the one the
#         owner sees.
#   RR-2  the record is the last section, from its heading to the end of the
#         description, in plain text only: ASCII letters, digits, spaces,
#         plain punctuation and the dash, from column 0, with no markup at
#         all. Anything else fails: a guard that interprets Markdown can
#         always be shown a form it reads otherwise than the owner does. In
#         it, every pass written as not run is either one the tier does not
#         ask for or covered by the owner's derogation, in a strict form:
#           - <pass>: not run                          a skipped pass
#           - <pass>: not run — not required: <why>    one the tier does not ask for
#           Derogation: <pass> — <reason> — review by YYYY-MM-DD
#         each a block of its own (a list item, or a line after a blank
#         line); a derogation is one line, and its pass name holds no skip
#         words. Any other text with the skip words (not run, skipped,
#         omitted...) counts as a skipped pass no derogation can cover; a
#         list item that names a review pass as a slash command and whose
#         status only says no (`- /security-review: no`, n/a, pending, -...)
#         is a skipped pass of that name. The
#         date is a day that exists, at most a year ahead; one already past
#         is a note, never a failure (a gate does not turn red on a calendar
#         date). Which passes a tier asks for is the project's chain, not
#         something a guard can read, and the guard cannot tell who wrote a
#         derogation: only the owner grants one.
#   RR-3  outside GitHub Actions, a clone with an `origin` remote has an
#         `origin/HEAD` that resolves to a commit: `/security-review` diffs
#         against it and does not start without it. A symref left pointing
#         at a pruned branch (a renamed default branch) counts as missing.
#         A note only, even under enforce: it is the state of this clone, not
#         of the change. A clone of a local path, a mirror or a container
#         often lacks it; `git remote set-head origin --auto` sets it. Only
#         GITHUB_ACTIONS turns it off: a session's container may set CI.
# The description is untrusted input: it is read from a file or an
# environment variable, never put on a command line or in a workflow `run:`,
# and the guard never prints any of it.
# Inputs (none set: the check is skipped, so a run on a laptop stays green):
#   PR_BODY_FILE  a file that holds the description, or
#   PR_BODY       the description itself (set from `env:` in a workflow);
#   PR_HEAD_SHA   the head of the pull request. A run on a pull request checks
#                 out a merge commit, not the head: set it there. Defaults to
#                 `git rev-parse HEAD`.
# A pull request is recognised by PR_BODY_FILE, or by PR_HEAD_SHA being set;
# a run on a push or on a schedule sets neither and is skipped.
# Advisory: a finding is a note and, on a runner, a warning annotation. Set
# REVIEW_RECORD=enforce to turn it into a failure.
# --print-section: for another guard that reads the record (AV-1..2). It
# prints the record, the lines after its heading, and exits 0 only when RR-1
# and RR-2 read the description as the owner sees it: one heading, nothing
# left open above it, the record in plain text.
# Otherwise it exits non-zero and prints nothing on standard output. The head
# is not compared: the caller checks the commits it reads.
. "$(dirname "$0")/_lib.sh"
export LC_ALL=C # byte-wise matching in every awk: gawk under a UTF-8 locale refuses byte ranges
section_only=""
[ "${1:-}" = --print-section ] && section_only=1

# RR-3 runs first: on a laptop the rest is skipped.
if [ -z "$section_only" ] && [ -z "${GITHUB_ACTIONS:-}" ] && in_git && git remote get-url origin >/dev/null 2>&1; then
  if git rev-parse -q --verify refs/remotes/origin/HEAD >/dev/null 2>&1; then
    ok "RR-3: origin/HEAD is set"
  else
    note "RR-3: origin/HEAD is unset or dangling, and /security-review diffs against it: run \`git remote set-head origin --auto\` (or name the default branch) before the review passes"
  fi
fi

if [ -n "${PR_BODY_FILE:-}" ]; then
  [ -f "$PR_BODY_FILE" ] || { fail "RR-1: PR_BODY_FILE does not name a file"; finish; }
  body=$(cat "$PR_BODY_FILE")
elif [ -n "${PR_HEAD_SHA:-}" ]; then
  body=${PR_BODY:-}
else
  skip "RR-1: not a pull request run (no PR_BODY_FILE, no PR_HEAD_SHA)"
fi

if [ -z "$section_only" ]; then
  head=${PR_HEAD_SHA:-}
  if [ -z "$head" ]; then
    in_git || skip "RR-1: no head commit to compare with"
    head=$(git rev-parse HEAD 2>/dev/null) || skip "RR-1: no head commit to compare with"
  fi
  head=$(printf '%s' "$head" | tr 'A-F' 'a-f')
  case "$head" in *[!0-9a-f]* | "") fail "RR-1: PR_HEAD_SHA is not a commit hash"; finish ;; esac
fi

# The section: from the heading to the next level-1 or level-2 heading, with
# carriage returns made line ends (a description edited on the web has CRLF;
# a lone CR ends a line for a Markdown reader too). Fenced
# code is not special-cased: a heading shown inside a fence ends the section.
# CRLF is one line end, and a lone CR another (as for a Markdown reader).
unix_lines() { awk '{ sub(/\r$/, ""); gsub(/\r/, "\n"); print }'; }
# What a reader sees of a line, for matching words: one-line comments, tags
# and the backslash, emphasis and code marks removed, entities decoded (a
# letter or digit as itself, anything else a space), invisible characters
# dropped. Lowercase input.
STRIP_AWK='
BEGIN {
  words = "(not[ -]run|not (yet |been )+run|(did|does|was|were|has|have|had|is|are) ?n.?.?.?t (been |yet )*run|skipped|skipping|not performed|not executed|omitted)"
  skip = "(^|[^a-z])" words "([^a-z]|$)"
}
function nskip(x,   n) { n = 0; while (match(x, skip)) { n++; x = substr(x, RSTART + RLENGTH) } return n }
# The skip words in a line however it is written: as is, as a reader sees
# it, and with every character but letters and spaces dropped.
function anyskip(x,   y) { if (nskip(x) || nskip(strip(x))) return 1; y = strip(x); gsub(/[^a-z ]/, "", y); return nskip(y) > 0 }
function hexval(h,   v, i) { v = 0; for (i = 1; i <= length(h); i++) v = v * 16 + index("0123456789abcdef", substr(h, i, 1)) - 1; return v }
function ent(n) { if (n == 173 || n == 847 || (n >= 8203 && n <= 8207) || (n >= 8234 && n <= 8238) || (n >= 8288 && n <= 8297) || (n >= 65024 && n <= 65039) || n == 65279) return ""
  return (n >= 48 && n <= 57) || (n >= 97 && n <= 122) || (n >= 65 && n <= 90) ? tolower(sprintf("%c", n)) : " " }
function strip(s,   r, p, o) {
  while (match(s, /<!--/)) { r = substr(s, RSTART + 4); p = index(r, "-->"); if (!p) { s = substr(s, 1, RSTART - 1); break } s = substr(s, 1, RSTART - 1) " " substr(r, p + 3) }
  gsub(/<\/?[a-z][a-z0-9-]*([ \t\/][^>]*)?>/, "", s)
  o = ""; while (match(s, /&#[0-9]+;/)) { o = o substr(s, 1, RSTART - 1) ent(substr(s, RSTART + 2, RLENGTH - 3) + 0); s = substr(s, RSTART + RLENGTH) } s = o s
  o = ""; while (match(s, /&#x[0-9a-f]+;/)) { o = o substr(s, 1, RSTART - 1) ent(hexval(substr(s, RSTART + 3, RLENGTH - 4))); s = substr(s, RSTART + RLENGTH) } s = o s
  gsub(/&(shy|zwj|zwnj|lrm|rlm|nobr|wj);/, "", s); gsub(/&[a-z][a-z0-9]*;/, " ", s)
  # Invisible characters: soft hyphen, joiners, marks, variation selectors.
  gsub("\342\200[\213-\217]|\342\200[\252-\256]|\342\201[\240-\251]|\302\255|\315\217|\357\270[\200-\217]|\357\273\277", "", s)
  # A link shows its text only; brackets and parentheses break no word.
  gsub(/\]\([^)]*\)/, "", s); gsub(/[][()*_~`\\]/, "", s)
  gsub(/[ \t]+/, " ", s)
  return s
}
# Plain: from column 0, no heading, rule, quote or table, and only ASCII
# letters, digits, spaces, punctuation that hides nothing and the dash.
# Lowercase input; a blank line is plain.
function plainline(l,   t) {
  if (l ~ /^[ \t]*$/) return 1
  t = l; gsub(/—|–/, "", t)
  return !(l ~ /^[ \t#>|=]/ || l ~ /^[-+*][-+* \t]*$/ || t ~ /[^a-z0-9 .,:;!?\047"()\/+=%@#-]/)
}'
# One pass over the description, outside fences and comments as a reader
# sees them: the exact headings shown, the headings that read as one once
# marks, spaces and case are dropped (another level, two spaces, a no-break
# space, closing hashes, an entity, bold, a setext title, a letter from
# another alphabet), the line of the first exact heading shown, and whether
# markup above it is left open (math, a block-level tag such as a folded
# block, a processing instruction, a stray -->). A comment or fence closed
# above the heading is fine, and so is inline text such as Map<K, V>.
heads=$(printf '%s\n' "$body" | unix_lines | awk "$STRIP_AWK"'
  # A letter from another alphabet may stand for any letter of the title.
  function looks(s,   a) { a = strip(s); gsub(/[\300-\367][\200-\277]*/, "?", a); gsub(/[^a-z?]/, "", a); return a ~ alike }
  BEGIN { alike = "^(r|[?])(e|[?])(v|[?])(i|[?])(e|[?])(w|[?])(r|[?])(e|[?])(c|[?])(o|[?])(r|[?])(d|[?])$"
    # Tags that hide or fold what follows until they close, and those an
    # HTML parser carries into every block that follows (formatting
    # elements: strike-through, emphasis...) or hides (rp).
    hide = "^(details|pre|script|style|textarea|plaintext|xmp|noscript|template|iframe|noembed|noframes|object|svg|math|select|title|rp|rt|ruby|a|b|big|code|em|font|i|nobr|s|small|strike|strong|tt|u|del|ins|sub|sup|mark|q|kbd|samp|var)$" }
  { raw = $0; l = tolower(raw); exact = (raw ~ /^ ? ? ?##[ \t]+[Rr]eview [Rr]ecord[ \t]*$/)
    if (inf) { f = l; sub(/^([ \t]|>|[-*+][ \t]|[0-9]+[.)][ \t])*/, "", f); run = f; sub(/[ \t]*$/, "", run); if (run != "" && length(run) >= flen && run !~ ("[^" inf "]")) inf = ""; prev = ""; next }
    if (inc) { p = index(l, "-->"); prev = ""; if (!p) next; inc = 0; l = substr(l, p + 3) }
    if (exact) { vis++; if (!at) { at = NR; bad = open() } }
    # A skipped pass is written in the record only: skip words above it
    # could be a record of their own, shown to the owner under another title.
    if (!at && anyskip(l)) above++
    # A heading that shows the title counts, behind a quote or a list
    # marker: hashes, an HTML heading tag, a line in bold, a setext title.
    h = l; sub(/^([ \t]|>|[-*+][ \t]|[0-9]+[.)][ \t])*/, "", h)
    if ((h ~ /^#/ || h ~ /^<h[1-6]/ || h ~ /^(\*\*|__)/) && looks(h)) loose++
    else if (h ~ /^(=+|-+)[ \t]*$/ && prev != "" && looks(prev)) loose++
    prev = (h ~ /^#/) ? "" : h
    # State for the lines below: a comment left open, a fence, math, tags.
    # Code spans first: what they hold is shown as text.
    # An escaped backtick opens no code span for the reader, and this reader
    # does not follow escapes: above the record, it is refused.
    if (!at && index(l, "\\`")) stray = 1
    t = l; gsub(/``[^`]*``/, " ", t); gsub(/`[^`]*`/, " ", t)
    # <!--> and <!---> are closed empty comments.
    gsub(/<!---?>/, " ", t)
    while (match(t, /<!--/)) { r = substr(t, RSTART + 4); p = index(r, "-->"); if (!p) { inc = 1; t = substr(t, 1, RSTART - 1); break } t = substr(t, 1, RSTART - 1) " " substr(r, p + 3) }
    # A fence: three or more backticks (with no backtick after them) or
    # tildes, indented less than four spaces; it closes on a run of the same
    # character at least as long. Indented code opens none.
    f = l; while (sub(/^([ \t]|>|[-*+][ \t]|[0-9]+[.)][ \t])+/, "", f)) ;
    if (l !~ /^(    |\t)/ && (f ~ /^```/ || f ~ /^~~~/)) {
      # A fence in a quote or a list item ends with its container, which
      # this reader does not follow: above the record, it is refused.
      if (f != l && !at) nested = 1
      c = substr(f, 1, 1); run = f; sub("[^" c "].*$", "", run); rest = substr(f, length(run) + 1)
      if (c == "~" || index(rest, "`") == 0) { inf = c; flen = length(run); next }
    }
    d = t; dollars += gsub(/\$\$/, "", d)
    if (t ~ /<[?!]/) stray = 1
    while (match(t, /<\/?[a-z][a-z0-9-]*/)) {
      tag = substr(t, RSTART, RLENGTH); nx = substr(t, RSTART + RLENGTH, 1); t = substr(t, RSTART + RLENGTH)
      if (nx != "" && nx !~ /[ \t\/>]/) continue
      close_ = (substr(tag, 2, 1) == "/"); name = substr(tag, close_ ? 3 : 2)
      if (name !~ hide) continue
      depth[name] += close_ ? -1 : 1
    }
  }
  function open(   k) { if (stray || nested || dollars % 2) return 1; for (k in depth) if (depth[k] > 0) return 1; return 0 }
  # A fence or a comment still open at the end may have hidden a heading the
  # reader sees (a quote or a list item ends it there): refused too.
  END { print vis + 0, loose + 0, at + 0, at ? (bad || inf != "" || inc) + 0 : 0, above + 0 }')
set -- $heads
found=$1 loose=$2 at=$3 before=$4 above=$5
# An awk that fails prints nothing: fail closed rather than read blanks as zero.
case "${found:-x}${loose:-x}${at:-x}${before:-x}${above:-x}" in *[!0-9]*) fail "RR-1: the description could not be read (awk failed)"; finish ;; esac
# The record: every line after the heading the reader sees, to the end of the
# description. It is the last section, so nothing below can change it.
section=""
[ "$at" -gt 0 ] && section=$(printf '%s\n' "$body" | unix_lines | awk -v at="$at" 'NR > at')

if [ -n "$section_only" ]; then
  # Skip words above the record are RR-2's to report: they hide no line.
  { [ "$found" -eq 1 ] && [ "$loose" -eq 1 ] && [ "$before" -eq 0 ]; } || exit 3
  plain=$(printf '%s\n' "$section" | tr 'A-Z' 'a-z' | awk "$STRIP_AWK"'{ if (!plainline($0)) bad = 1 } END { print bad ? 0 : 1 }') || exit 3
  [ "$plain" = 1 ] || exit 3
  printf '%s\n' "$section"
  exit 0
fi

report() { # report <id> <problem>: a note, or a failure under enforce
  if [ "${REVIEW_RECORD:-}" = enforce ]; then
    fail "$1: $2"
  else
    note "$1: $2 (advisory)"
    [ "${GITHUB_ACTIONS:-}" = true ] && printf '::warning::%s: %s\n' "$1" "$2"
  fi
}

problem=""
if [ "$found" -eq 0 ]; then
  problem="the description shows no \`## Review record\` section"
elif [ "$found" -gt 1 ] || [ "$loose" -ne "$found" ]; then
  problem="the description has $loose line(s) that read as a review record heading, $found of them exactly \`## Review record\`: keep one, written exactly so"
elif [ "$above" -gt 0 ]; then
  problem="$above line(s) above \`## Review record\` say a pass was not run: a skipped pass is written in the record only, which is the last section"
elif [ "$before" -eq 1 ]; then
  problem="the text above \`## Review record\` holds markup left open (math, a tag that hides what follows such as a folded block, a processing instruction, a fence in a quote or a list item), or a fence or a comment is left open below it, that may hide the record: keep the text above it plain"
else
  named=""
  for tok in $(printf '%s\n' "$section" | tr 'A-F' 'a-f' | grep -o -E '[0-9a-f]{7,40}' || true); do
    case "$head" in "$tok"*) named=$tok; break ;; esac
  done
  [ -n "$named" ] || problem="the \`## Review record\` section does not name the current head ${head:0:12}: renew it, or say that it is stale"
fi

if [ -z "$problem" ]; then
  ok "RR-1: the review record names the head ${head:0:12}"
else
  report RR-1 "$problem"
fi

# RR-2: only counts are printed, never the lines themselves (the description
# is untrusted). The format is strict on purpose: a guard that interprets free
# Markdown can always be shown a form it reads otherwise than the owner does.
# POSIX awk only, no character class: mawk 1.3.3 has none.
if [ "$found" -gt 0 ]; then
  today=${HARNESS_TODAY:-$(date -u +%Y-%m-%d)}
  counts=$(printf '%s\n' "$section" | tr 'A-Z' 'a-z' | awk -v today="$today" -v before="$before" "$STRIP_AWK"'
    function leap(y) { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 }
    function valid(d,   y, m, dd, last) { # a YYYY-MM-DD day that exists
      y = substr(d, 1, 4) + 0; m = substr(d, 6, 2) + 0; dd = substr(d, 9, 2) + 0
      if (y < 2000 || m < 1 || m > 12 || dd < 1) return 0
      last = (m == 2) ? 28 + leap(y) : (m == 4 || m == 6 || m == 9 || m == 11) ? 30 : 31
      return dd <= last
    }
    BEGIN {
      pass = "[a-z0-9/_.][a-z0-9/_.-]*( [a-z0-9/_.-]+)*"
      day = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]"
      ahead = (substr(today, 1, 4) + 1) substr(today, 5) # a year ahead, as a string
      plain = 1; nb = 0; cur = 0
    }
    {
      l = $0
      if (l ~ /^[ \t]*$/) { cur = 0; next }
      # Plain (plainline above). Anything else fails: there is no markup
      # to interpret.
      if (!plainline(l)) plain = 0
      # Blocks: a blank line ends one; any other line goes on with the block
      # above, as it does for the reader.
      # Any list marker starts a block, as it does for the reader.
      if (l ~ /^([-*+]|[0-9]+[.)])([ \t]|$)/ || !cur) { nb++; blk[nb] = l; nl[nb] = 1; cur = 1 } else { blk[nb] = blk[nb] " " l; nl[nb]++ }
    }
    END {
      s = 0; d = 0; bad = 0
      for (b = 1; b <= nb; b++) {
        x = blk[b]; gsub(/[ \t]+/, " ", x); sub(/ $/, "", x)
        # Skip words a mark, a tag or an entity breaks up still read as such.
        xs = strip(x); n = nskip(x); m = nskip(xs)
        if (x ~ /^(- )?derogation:/) {
          r = x; sub(/^(- )?derogation: ?/, "", r)
          q = index(r, " — "); P = substr(r, 1, q - 1); rest = substr(r, q + length(" — "))
          # One line, and no skip words in the pass name: a derogation never
          # carries a skip with it.
          if (nl[b] == 1 && q && P ~ ("^" pass "$") && !nskip(P) && !m && match(rest, " — review by " day "$")) {
            R = substr(rest, 1, RSTART - 1); D = substr(rest, RSTART + RLENGTH - 10, 10)
            bare = R; gsub(/[^a-z0-9]+/, "", bare)
            if (bare !~ /^(none|na|no|nil|tbd|todo|todoharness)?$/ && !nskip(R)) {
              if (plain) { d++; dname[d] = P; ddate[d] = D }
              continue
            }
          }
          bad++
        }
        extra = (m > n) ? m - n : 0
        while (extra-- > 0) { s++; sname[s] = "" }
        # A review pass (a slash command) whose status only says no is a
        # skipped pass too, named so that a derogation can cover it.
        if (!n && x ~ "^([-*+]|[0-9]+[.)]) /[a-z0-9_.-]+ ?: ?(no|no run|not done|pending|n/a|na|nil|skip|todo|tbd|-|—)[.!]?$") {
          y = x; sub(/^([-*+]|[0-9]+[.)]) /, "", y); sub(/ ?:.*$/, "", y); s++; sname[s] = y; continue }
        if (!n) continue
        if (n == 1 && x ~ ("^- " pass ": not run$")) { s++; sname[s] = substr(x, 3, length(x) - 11); continue }
        if (plain && x ~ ("^- " pass ": not run — not required: ")) n--
        while (n-- > 0) { s++; sname[s] = "" }
      }
      covered = 0; undated = 0; far = 0; lapsed = 0
      for (i = 1; i <= s; i++) {
        for (k = 1; k <= 3 && !done[i]; k++) {
          for (j = 1; j <= d; j++) {
            kind = !valid(ddate[j]) ? 3 : (ddate[j] > ahead) ? 2 : 1
            if (used[j] || kind != k || sname[i] == "" || dname[j] != sname[i]) continue
            used[j] = 1; done[i] = 1
            if (k == 3) undated++; else if (k == 2) far++; else { covered++; if (ddate[j] < today) lapsed++ }
            break
          }
        }
      }
      print s, covered, undated, far, lapsed, bad, plain
    }')
  set -- $counts
  skipped=$1 covered=$2 undated=$3 far=$4 lapsed=$5 bad=$6 plain=$7
  case "${skipped:-x}${covered:-x}${undated:-x}${far:-x}${lapsed:-x}${bad:-x}${plain:-x}" in *[!0-9]*) fail "RR-2: the record could not be read (awk failed)"; finish ;; esac
  missing=$((skipped - covered - undated - far))
  if [ "$plain" -eq 0 ]; then
    report RR-2 "the record is not plain text: from its heading to the end of the description, it holds only letters, digits, spaces, plain punctuation (. , : ; ! ? ' \" ( ) / + = % @ # -) and the dash —, from column 0, with no heading, rule, quote, table, code, link, emphasis or HTML. It is the last section"
  elif [ "$skipped" -eq 0 ] && [ "$bad" -eq 0 ]; then
    ok "RR-2: no pass marked not run without a reason the tier gives"
  elif [ "$covered" -eq "$skipped" ] && [ "$bad" -eq 0 ]; then
    ok "RR-2: $skipped pass(es) not run, each with a dated Derogation: line naming it"
    [ "$lapsed" -eq 0 ] || note "RR-2: $lapsed derogation(s) with a review date already past: look at the pass again"
  else
    problem=""
    [ "$missing" -eq 0 ] || problem="$missing of $skipped pass(es) marked not run with no \`Derogation:\` line naming the pass"
    [ "$undated" -eq 0 ] || problem="${problem:+$problem; }$undated derogation(s) with a review date that is not a day"
    [ "$far" -eq 0 ] || problem="${problem:+$problem; }$far derogation(s) with a review date more than a year ahead"
    [ "$bad" -eq 0 ] || problem="${problem:+$problem; }$bad \`Derogation:\` block(s) not in the strict form"
    report RR-2 "$problem: write \`- <pass>: not run\`, \`- <pass>: not run — not required: <why>\` or \`Derogation: <pass> — <reason> — review by YYYY-MM-DD\`, each a block of its own, in a plain-text record"
  fi
fi

finish

#!/usr/bin/env bash
# vocabulary.sh — regenerate or check tests/unit/fixtures/vocabulary.json.
#
# The snapshot holds the codes of each vocabulary in src/js/vocabulary.js as
# declared by its authority at a pinned release or commit. The unit tests compare the
# webui tables with the snapshot; this script compares the snapshot with the
# authority, so a code that moves upstream is caught when the pin is raised.
#
# Usage:  vocabulary.sh [--check]
#   (no flag)  rewrite the snapshot from the pinned sources
#   --check    exit 1 if the snapshot differs from the pinned sources
#   anything else prints this usage and exits 2 without writing
set -euo pipefail

usage() {
    echo "usage: $(basename "$0") [--check]" >&2
    exit 2
}

case "$#:${1:-}" in
    0:) check=false ;;
    1:--check) check=true ;;
    *) usage ;;
esac

SCHEMAS_TAG="v4.0.0"
SCHEMAS_URL="https://raw.githubusercontent.com/EdgeFirstAI/schemas/${SCHEMAS_TAG}/crates/schemas/src/sensor_msgs/mod.rs"
NAVIGATION_REF="a5847276b2805b1e17add7dc323594b32eba1188"
NAVIGATION_URL="https://raw.githubusercontent.com/EdgeFirstAI/schemas/${NAVIGATION_REF}/edgefirst_msgs/msg"
PLANNER_STATUS_URL="${NAVIGATION_URL}/PlannerStatus.msg"
REASON_URL="${NAVIGATION_URL}/Reason.msg"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
snapshot="${root}/tests/unit/fixtures/vocabulary.json"

source_text="$(curl -fsSL "$SCHEMAS_URL")"
planner_status_text="$(curl -fsSL "$PLANNER_STATUS_URL")"
reason_text="$(curl -fsSL "$REASON_URL")"

generated="$(SOURCE_URL="$SCHEMAS_URL" PLANNER_STATUS_URL="$PLANNER_STATUS_URL" \
    PLANNER_STATUS_TEXT="$planner_status_text" REASON_URL="$REASON_URL" REASON_TEXT="$reason_text" python3 -c '
import json, os, re, sys

text = sys.stdin.read()
block = re.search(r"pub mod point_field \{(.*?)\n\}", text, re.S)
if block is None:
    sys.exit("pub mod point_field not found in " + os.environ["SOURCE_URL"])
codes = {name: int(value) for name, value in
         re.findall(r"pub const (\w+): u8 = (\d+);", block.group(1))}
planner_states = {name: int(value) for name, value in
                  re.findall(r"^uint8 STATE_(\w+)\s*=\s*(\d+)", os.environ["PLANNER_STATUS_TEXT"], re.M)}
if not planner_states:
    sys.exit("no STATE_ constants found in " + os.environ["PLANNER_STATUS_URL"])

def reason_constants(kind, prefix):
    found = {name: int(value) for name, value in
             re.findall(r"^" + kind + r" " + prefix + r"_(\w+)\s*=\s*(\d+)", os.environ["REASON_TEXT"], re.M)}
    if not found:
        sys.exit("no " + prefix + "_ constants found in " + os.environ["REASON_URL"])
    return found

reason_codes = reason_constants("uint16", "CODE")
reason_subjects = reason_constants("uint8", "SUBJECT")
print(json.dumps({
    "point_field_datatype": {
        "authority": "edgefirst-schemas sensor_msgs::point_field",
        "source": os.environ["SOURCE_URL"],
        "codes": codes,
    },
    "planner_state": {
        "authority": "edgefirst-schemas edgefirst_msgs/msg/PlannerStatus.msg STATE_*",
        "source": os.environ["PLANNER_STATUS_URL"],
        "codes": planner_states,
    },
    "reason_code": {
        "authority": "edgefirst-schemas edgefirst_msgs/msg/Reason.msg CODE_*",
        "source": os.environ["REASON_URL"],
        "codes": reason_codes,
    },
    "reason_subject": {
        "authority": "edgefirst-schemas edgefirst_msgs/msg/Reason.msg SUBJECT_*",
        "source": os.environ["REASON_URL"],
        "codes": reason_subjects,
    },
}, indent=2))
' <<<"$source_text")"

if "$check"; then
    if ! diff -u "$snapshot" <(printf '%s\n' "$generated"); then
        echo "vocabulary.json differs from the pinned sources; run .github/scripts/vocabulary.sh" >&2
        exit 1
    fi
    echo "vocabulary.json matches the pinned sources"
else
    printf '%s\n' "$generated" > "$snapshot"
    echo "wrote ${snapshot}"
fi

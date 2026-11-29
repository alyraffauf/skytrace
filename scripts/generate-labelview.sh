#!/bin/sh
set -eu

revision=41de01ae476b0a4469056d1d27b92c0357c4c7cc
source_url="https://raw.githubusercontent.com/alyraffauf/labelview/$revision/lexicon/town/aly/labelview"
cache=node_modules/.cache/labelview-lexicons
mkdir -p "$cache"
rm -f "$cache"/*.json
for method in getLabelerEvents getSubjectEvents getLabeledRecords getRepoCollections getLabelTargets getLabelerValues; do
  curl -fsSL "$source_url/$method.json" -o "$cache/$method.json"
done
bun --bun lex-cli generate

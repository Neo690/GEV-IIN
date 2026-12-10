#!/usr/bin/env bash
set -euo pipefail
PROJECT_ROOT="${PROJECT_ROOT:-/c/Users/aveng/.freebuff/worktrees/f3458eb3/b41779c4dad10986c6ec623edadbbb2e99b902e73d09e308}"
BASE="$PROJECT_ROOT/android-outil-memoire/app/src/main/res"
declare -A SIZES=(
    [ldpi]=36
    [mdpi]=48
    [hdpi]=72
    [xhdpi]=96
    [xxhdpi]=144
    [xxxhdpi]=192
)
for d in "${!SIZES[@]}"; do
  dir="$BASE/mipmap-$d"
  mkdir -p "$dir"
  S="${SIZES[$d]}"
  padding=9
  radius=$((S/2 - padding))
  cx=$((S/2))
  cy=$((S/2))

  convert -size ${S}x${S} xc:"#141E33" \
    "(" +clone -fill none -stroke "#3B82F6" -strokewidth 2 -draw "circle $cx,$cy $cx,$((cy-radius))" ")" \
    -compose over -composite \
    "(" +clone -fill none -stroke "#E6EDF7" -strokewidth 2 -draw "circle $cx,$cy $cx,$((cy-radius/2))" ")" \
    -compose over -composite \
    "(" +clone -fill "#E6EDF7" -stroke none -draw "circle $cx,$cy $((radius/4))" ")" \
    -compose over -composite \
    "$dir/ic_launcher.png"

  convert -size ${S}x${S} xc:none \
    -fill "#141E33" -stroke none -draw "circle $cx,$cy $radius,$radius" \
    "(" +clone -fill none -stroke "#3B82F6" -strokewidth 2 -draw "circle $cx,$cy $cx,$((cy-radius/2))" ")" \
    -compose over -composite \
    "(" +clone -fill none -stroke "#E6EDF7" -strokewidth 2 -draw "circle $cx,$cy $cx,$((cy-radius/2))" ")" \
    -compose over -composite \
    "(" +clone -fill "#E6EDF7" -stroke none -draw "circle $cx,$cy $((radius/4))" ")" \
    -compose over -composite \
    "$dir/ic_launcher_round.png"

  echo "wrote $dir/ic_launcher.png  ${S}x${S}"
  echo "wrote $dir/ic_launcher_round.png ${S}x${S}"
done
echo "DONE"

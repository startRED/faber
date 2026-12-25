# rounds.sh <stages> <rounds> <machine> <name>...: 2.0.0 (called two) and each variant by turns
all=("${@:4}"); n=${#all[@]}; bad=0
for ((i = 0; i < $2; i++)); do for ((k = 0; k < n; k++)); do
  at=$(( (i % 2 ? n - 1 - k : k) + i / 2 + $3 )); v=${all[$((at % n))]}
  from="$RUNNER_TEMP/$v"; which=after; [ $v = two ] && { from="$PWD"; which=before; }
  (cd "$from" && node scripts/measure/feel.mjs --only $which --runs 1 --stages $1 --out "$RUNNER_TEMP/ab/$v-$i") > "$RUNNER_TEMP/$v-$i.log" 2>&1 || { echo "$v-$i failed"; head -12 "$RUNNER_TEMP/$v-$i.log"; bad=1; }
  grep -q Failed: "$RUNNER_TEMP/ab/$v-$i/feel.md" 2>/dev/null && { grep Failed: "$RUNNER_TEMP/ab/$v-$i/feel.md"; bad=1; }
  date -u +"%H:%M $v-$i"
done; done
[ $bad = 0 ]

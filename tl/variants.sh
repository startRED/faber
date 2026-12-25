# variants.sh <name=commit>...: each commit as a packed app of its own in $RUNNER_TEMP/<name>
set -e
top="$PWD"
for one in "$@"; do
  name=${one%%=*}; sha=${one#*=}; at="$RUNNER_TEMP/$name"
  git worktree add -f --detach "$at" "$sha" > /dev/null
  rm -rf "$at/scripts/measure"; cp -r "$top/tl/measure" "$at/scripts/measure"
  rm -rf "$at/native/prebuilt"; cp -r "$top/native/prebuilt" "$at/native/prebuilt"
  node -e "const fs=require('fs');for(const f of ['node_modules','installer/node_modules'])fs.symlinkSync(process.argv[1]+'/'+f,process.argv[2]+'/'+f,'junction')" "$(cygpath -m "$top")" "$(cygpath -m "$at")"
  screen=$(git rev-parse "$sha:ui")-$(git rev-parse "$sha:src/shared"); 
  if [ -d "$RUNNER_TEMP/screen-$screen" ]; then cp -r "$RUNNER_TEMP/screen-$screen" "$at/dist"; else (cd "$at" && node node_modules/vite/bin/vite.js build --logLevel warn); cp -r "$at/dist" "$RUNNER_TEMP/screen-$screen"; fi
  (cd "$at" && node scripts/measure/feel.mjs --build)
  test -e "$at/dist-installer/work/app/faber.exe"
done

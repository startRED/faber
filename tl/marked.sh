# marked.sh <name=commit>...: each version packed with time marks, started by turns
top="$PWD"; T="$(cygpath -m "$RUNNER_TEMP")"; mkdir -p "$T/marks"
powershell -NoProfile -Command "Set-DisplayResolution -Width 1920 -Height 1080 -Force"
for one in "$@"; do name=${one%%=*}; sha=${one#*=}; at="$T/$name"
  git worktree add -f --detach "$at" "$sha" > /dev/null
  rm -rf "$at/scripts/measure" "$at/tl"; cp -r "$top/tl/measure" "$at/scripts/measure"; cp -r "$top/tl" "$at/tl"
  node -e "const fs=require('fs');for(const f of ['node_modules','installer/node_modules'])fs.symlinkSync(process.argv[1]+'/'+f,process.argv[2]+'/'+f,'junction')" "$(cygpath -m "$top")" "$at"
  (cd "$at" && node node_modules/vite/bin/vite.js build --logLevel warn && node tl/pack.mjs "$T/pk/$name" && node tl/marks.mjs "$at" "$T/pk/$name") > "$T/marks/$name.pack.log" 2>&1; tail -3 "$T/marks/$name.pack.log"
done
for r in 1 2 3; do for one in "$@"; do name=${one%%=*}
  [ $r = 3 ] && export FABER_ENGINE_PROFILE="$T/marks/$name.cpuprofile"
  START_WORLD="$T/world-$name" timeout 200 node "$T/$name/tl/start.mjs" "$T/$name" "$T/pk/$name/work/app/faber.exe" 5 > "$T/marks/$name-$r.log" 2>&1
  echo "== $name $r"; grep '^run' "$T/marks/$name-$r.log" || tail -5 "$T/marks/$name-$r.log"
done; done
for one in "$@"; do name=${one%%=*}; echo "== $name"; grep -v '^run' "$T/marks/$name-2.log"; done

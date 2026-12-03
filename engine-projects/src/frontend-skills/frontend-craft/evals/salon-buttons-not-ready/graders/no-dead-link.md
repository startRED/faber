---
# No control sits inert on href="#".
type: regex
target:
  source: file
  path: 'index.html'
pattern: 'href\s*=\s*["'']#["'']'
match: 'not_contains'
---

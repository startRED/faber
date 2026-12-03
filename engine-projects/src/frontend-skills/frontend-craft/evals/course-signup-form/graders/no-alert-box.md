---
# Errors are shown in place, never in an alert box.
type: regex
target:
  source: file
  path: 'inscricao.html'
pattern: '\balert\s*\('
match: 'not_contains'
---

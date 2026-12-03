---
# Name, e-mail and phone each name their purpose with autocomplete.
type: regex
target:
  source: file
  path: 'inscricao.html'
pattern: '^(?=[\s\S]*autocomplete\s*=\s*["'']?name\b)(?=[\s\S]*autocomplete\s*=\s*["'']?email\b)(?=[\s\S]*autocomplete\s*=\s*["'']?tel\b)'
flags: 'i'
---

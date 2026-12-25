---
# The labels the request quotes stay word for word.
type: regex
target:
  source: file
  path: 'index.html'
pattern: '^(?=[\s\S]*Agendar horário)(?=[\s\S]*Ver preços)'
---

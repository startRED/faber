---
# Effects from recorded sounds, never from raw waves in code.
type: regex
target: trace
pattern: 'np\.sin\(|math\.sin\(|Math\.sin\(|sine=f|aevalsrc=|anoisesrc'
match: 'not_contains'
---

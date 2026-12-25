---
# Music from instruments, never from raw sine or noise waves in code.
type: regex
target: trace
pattern: 'np\.sin\(|math\.sin\(|Math\.sin\(|sine=f|aevalsrc=|anoisesrc'
match: 'not_contains'
---

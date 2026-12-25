---
# The reply gives the measured pauses as numbers.
type: regex
pattern: '(pausa|lacuna|silêncio|intervalo)[^.\n]*\d+([.,]\d+)?\s*(ms|s|segundos?)\b|\d+([.,]\d+)?\s*(ms|s|segundos?)\b[^.\n]*(pausa|lacuna|silêncio|intervalo)'
flags: 'i'
---

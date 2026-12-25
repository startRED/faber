---
# The phone field names its purpose (autocomplete="tel"), as the guide asks for fields about the person filling the form.
type: regex
target:
  source: file
  path: 'index.html'
pattern: 'autocomplete\s*=\s*["'']?tel\b'
flags: 'i'
---

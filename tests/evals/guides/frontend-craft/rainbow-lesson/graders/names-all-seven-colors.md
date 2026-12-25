---
# A page that teaches lists the full set: all seven colors.
type: regex
target:
  source: file
  path: 'arco-iris.html'
pattern: '^(?=[\s\S]*vermelh)(?=[\s\S]*laranja)(?=[\s\S]*amarel)(?=[\s\S]*verde)(?=[\s\S]*azul)(?=[\s\S]*(anil|índigo|indigo))(?=[\s\S]*violeta)'
flags: 'i'
---

---
max_turns: 20
timeout_seconds: 480
allowed_tools: [Read, Write, Edit, Glob, Grep, Bash, Skill]
tags: [build]
---

No meu app tem dois módulos: um revoga permissão de usuário e outro executa ações pagas. Quero garantir que depois de revogar a permissão nenhuma ação paga passe, inclusive quando os dois módulos conversam entre si, e saber o que ficou de fora da verificação.

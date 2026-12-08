---
max_turns: 20
timeout_seconds: 480
allowed_tools: [Read, Write, Edit, Glob, Grep, Bash, Skill]
tags: [build]
---

Tenho um fluxo de pedidos que passa por aberto, pago, enviado e cancelado. Um pedido cancelado nunca pode ser pago nem enviado, e um pedido enviado não pode ser cancelado. Implementa essas regras e prova que o teste realmente pega erro.

"""Writes run.jsonl: the fake Claude turn the mirror plays for board 4-12 (`node scripts/screens/mirror.mjs --recording
mirror/run.jsonl`). It reads, edits, runs the existing tests, opens the login page and starts three subagents; one
reports back and two keep working, and the turn never ends, so the conversation stays running. Run it again after editing."""
import json
from pathlib import Path

S = 'a1f0c3d2-4b5e-4f60-8a71-9b2c3d4e5f60'
lines = []


def put(direction, msg):
    lines.append(json.dumps({'dir': direction, 'msg': msg}, ensure_ascii=False))


def tool(id, name, input, parent=None):
    put('out', {'type': 'assistant', 'message': {'model': 'claude-opus-5-5', 'id': f'msg_{id}', 'type': 'message', 'role': 'assistant',
        'content': [{'type': 'tool_use', 'id': id, 'name': name, 'input': input}]}, 'parent_tool_use_id': parent, 'session_id': S})


def result(id, content, parent=None):
    put('out', {'type': 'user', 'message': {'role': 'user', 'content': [{'tool_use_id': id, 'type': 'tool_result', 'content': content}]},
        'parent_tool_use_id': parent, 'session_id': S})


# No recorded input: whatever the person sends first (the request with Faber's notes on it) is answered with the whole turn.
put('out', {'type': 'system', 'subtype': 'init', 'cwd': 'C:\\work\\padaria', 'session_id': S, 'tools': ['Agent', 'Bash', 'Edit', 'Read'],
    'mcp_servers': [], 'model': 'claude-opus-5-5', 'permissionMode': 'bypassPermissions'})
tool('toolu_read', 'Read', {'file_path': 'ui/Login.tsx'})
result('toolu_read', '1\texport function Login() {}')
tool('toolu_edit', 'Edit', {'file_path': 'ui/Login.tsx', 'old_string': 'export function Login() {}', 'new_string': 'export function Login() {\n  return <GoogleButton />;\n}'})
result('toolu_edit', 'The file ui/Login.tsx has been updated.')
tool('toolu_test', 'Bash', {'command': 'npm test', 'description': 'Run the existing tests'})
result('toolu_test', ' Test Files  2 passed (2)\n      Tests  8 passed (8)')
tool('toolu_page', 'mcp__faber__browse', {'url': 'http://localhost:5173/login'})
result('toolu_page', "Opened http://localhost:5173/login in Faber's browser\nTitle: Entrar na Padaria")
subagents = [
    ('toolu_sub_oauth', 'Revisar segurança do OAuth', ('Read', {'file_path': 'ui/auth/google.ts'}), None),
    ('toolu_sub_mobile', 'Ajustar estilos no celular', ('Edit', {'file_path': 'ui/Header.tsx', 'old_string': 'a', 'new_string': 'b'}), None),
    ('toolu_sub_tests', 'Escrever testes da tela', ('Write', {'file_path': 'ui/tests/login.check.ts', 'content': 'test'}), '4 testes novos passaram'),
]
for id, title, _, _ in subagents:
    tool(id, 'Agent', {'description': title, 'subagent_type': 'general-purpose', 'prompt': title})
    put('out', {'type': 'system', 'subtype': 'task_started', 'task_id': id[-8:], 'tool_use_id': id, 'description': title,
        'subagent_type': 'general-purpose', 'session_id': S})
# What each one is doing now: a step still open, so the table reads its activity.
for id, _, (name, input), _ in subagents:
    tool(f'{id}_now', name, input, parent=id)
for id, title, _, done in subagents:
    if done:
        put('out', {'type': 'system', 'subtype': 'task_notification', 'task_id': id[-8:], 'tool_use_id': id, 'status': 'completed',
            'summary': done, 'session_id': S})
        result(id, [{'type': 'text', 'text': done}])
Path(__file__).with_name('run.jsonl').write_text('\n'.join(lines) + '\n', encoding='utf-8')

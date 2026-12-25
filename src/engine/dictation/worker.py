"""Faber's dictation worker: one local speech model, kept loaded only while dictation is in use.

Faber starts it with the speech kit's own interpreter, no shell, and talks to it in JSON lines: one request per line on
standard input, one answer per line on standard output (the protocol is written in docs/design/voice.md). Audio never
leaves this computer: the model is read from a folder Faber checked, the network is off, and a clip is read only by name
from the one folder Faber gave it. Nothing here prints a transcript or a path to a log.
"""
import json
import os
import sys

# Standard output belongs to the protocol; anything a library prints goes to the error stream.
PROTOCOL = sys.stdout
sys.stdout = sys.stderr
# Faber speaks UTF-8 on both ends, whatever the system's code page is.
PROTOCOL.reconfigure(encoding='utf-8')
sys.stdin.reconfigure(encoding='utf-8')
for name, value in (
    ('HF_HUB_OFFLINE', '1'),
    ('TRANSFORMERS_OFFLINE', '1'),
    ('HF_HUB_DISABLE_TELEMETRY', '1'),
    ('DO_NOT_TRACK', '1'),
    ('PYTHONDONTWRITEBYTECODE', '1'),
):
    os.environ[name] = value
sys.dont_write_bytecode = True

MAX_CLIP_BYTES = 4 * 1024 * 1024
# Whisper makes up words for silence and noise; a piece this unlikely to be speech is dropped.
NO_SPEECH = 0.6
LOW_CONFIDENCE = -1.0


def send(message):
    PROTOCOL.write(json.dumps(message, ensure_ascii=False) + '\n')
    PROTOCOL.flush()


def clip_path(folder, name):
    if not isinstance(name, str) or not name or name != os.path.basename(name) or not name.endswith('.wav'):
        raise ValueError('clip')
    path = os.path.join(folder, name)
    if os.path.dirname(os.path.realpath(path)) != os.path.realpath(folder) or os.path.islink(path):
        raise ValueError('clip')
    if os.path.getsize(path) > MAX_CLIP_BYTES:
        raise ValueError('clip')
    return path


def transcribe(model, folder, request):
    language = request.get('language')
    hotwords = request.get('hotwords')
    segments, info = model.transcribe(
        clip_path(folder, request.get('clip')),
        language=language if isinstance(language, str) and language else None,
        beam_size=3,
        condition_on_previous_text=False,
        without_timestamps=True,
        vad_filter=True,
        vad_parameters={'min_silence_duration_ms': 400, 'speech_pad_ms': 200},
        hotwords=hotwords if isinstance(hotwords, str) and hotwords else None,
    )
    pieces = []
    for segment in segments:
        if segment.no_speech_prob > NO_SPEECH and segment.avg_logprob < LOW_CONFIDENCE:
            continue
        text = segment.text.strip()
        if text:
            pieces.append(text)
    return {'text': ' '.join(pieces), 'language': info.language, 'speech': round(info.duration_after_vad, 2)}


def main():
    folder, model_dir, threads = None, None, 0
    args = sys.argv[1:]
    while args:
        flag, value, args = args[0], args[1], args[2:]
        if flag == '--clips':
            folder = value
        elif flag == '--model':
            model_dir = value
        elif flag == '--threads':
            threads = int(value)
    if not folder or not model_dir:
        send({'event': 'failed', 'error': 'arguments'})
        return 2
    try:
        from faster_whisper import WhisperModel
        model = WhisperModel(model_dir, device='cpu', compute_type='int8', cpu_threads=threads, num_workers=1, local_files_only=True)
    except Exception:
        send({'event': 'failed', 'error': 'model'})
        return 3
    send({'event': 'ready'})
    for line in sys.stdin:
        try:
            request = json.loads(line)
        except ValueError:
            send({'ok': False, 'error': 'request'})
            continue
        if request.get('op') == 'quit':
            break
        identity = request.get('id')
        try:
            if request.get('op') != 'transcribe':
                raise ValueError('op')
            send({'id': identity, 'ok': True, **transcribe(model, folder, request)})
        except ValueError:
            send({'id': identity, 'ok': False, 'error': 'request'})
        except Exception:
            send({'id': identity, 'ok': False, 'error': 'transcribe'})
    return 0


if __name__ == '__main__':
    sys.exit(main())

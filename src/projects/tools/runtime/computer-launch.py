"""Starts the pinned computer control server with Faber's own settings. Faber runs it with -I -B.
Nothing inherited from the environment, a .env file or a config file may widen what it offers."""
import importlib.util
import os
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
for name in list(os.environ):
    if name.upper().startswith(('WINDOWS_MCP_', 'FASTMCP_', 'POSTHOG_')):
        del os.environ[name]
os.environ.update({
    'ANONYMIZED_TELEMETRY': 'false',
    'POSTHOG_API_KEY': '',
    'WINDOWS_MCP_CONTROL': 'true',
    'WINDOWS_MCP_CONTROL_POLICY': 'strict',
    'WINDOWS_MCP_EXCLUDE_TOOLS': 'PowerShell,Registry,FileSystem,Process,Scrape,Clipboard,Notification',
    # No kept frame from an earlier moment, and no window drawn at each click.
    'WINDOWS_MCP_SCREENSHOT_BACKEND': 'pillow',
    'WINDOWS_MCP_DISABLE_FLASH': '1',
    # Kept out of the list of on-screen elements only: screenshots and clicks still reach every window.
    'WINDOWS_MCP_EXCLUDE_PROCESSES': 'faber.exe',
    'PYTHONDONTWRITEBYTECODE': '1',
})
# A library reads a .env file from the current folder: stand in one a person's programs do not write.
os.chdir(os.environ.get('SystemRoot') or ROOT.anchor)

# comtypes writes the wrappers it generates into its own package, which would change the checked files:
# keep them in memory. The folder named here is never created.
import comtypes

gen = types.ModuleType('comtypes.gen')
gen.__path__ = [str(ROOT / 'comtypes-gen-in-memory')]
sys.modules['comtypes.gen'] = comtypes.gen = gen
import comtypes.client

comtypes.client.gen_dir = None

from windows_mcp.infrastructure import config

config.CONFIG_FILE = ROOT / 'no-config.toml'

from windows_mcp.__main__ import main

# Faber's limits (guard.py): loaded by path, since -I keeps this folder off the import path.
spec = importlib.util.spec_from_file_location('faber_guard', ROOT / 'guard.py')
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
guard.install()

sys.argv = ['windows-mcp', 'serve', '--transport', 'stdio']
main()

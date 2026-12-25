// `<install>\bin\faber.exe`: Faber's command line keeps the path it always had, which people's scripts and the tool settings
// of other programs name. The command line itself is TypeScript beside the app; this starts the installed Electron as plain
// Node on it, with the same arguments, console and exit code, and nothing else: no window, no shell, no engine.
//
// Built once and kept beside this file (`faber.exe`), so packaging needs no C compiler:
//   zig cc -target x86_64-windows-gnu -Os -s -o faber.exe faber.c
#define WIN32_LEAN_AND_MEAN
#define UNICODE
#include <windows.h>

#define ROOM 32768
// Plain files, not `app.asar`: Electron holds the archive open while it runs from it, and a command line that stays open (a
// tool server) would then stop every update.
#define SCRIPT L"\\resources\\cli\\src\\cli\\main.js"

static WCHAR root[ROOM], line[ROOM * 2];

static DWORD add(DWORD at, const WCHAR *text, DWORD room) {
  while (*text && at < room - 1) line[at++] = *text++;
  line[at] = 0;
  return at;
}

static void fail(const char *text) {
  DWORD size = 0, written;
  while (text[size]) size++;
  WriteFile(GetStdHandle(STD_ERROR_HANDLE), text, size, &written, NULL);
  ExitProcess(1);
}

// Ctrl+C reaches every program of the console: the command line decides, and this one stays to pass its exit code on.
static BOOL WINAPI stay(DWORD event) { return event == CTRL_C_EVENT || event == CTRL_BREAK_EVENT; }

// The rest of the command line exactly as it was typed, after this program's own name.
static const WCHAR *arguments(void) {
  const WCHAR *at = GetCommandLineW();
  BOOL quoted = FALSE;
  while (*at && (quoted || (*at != L' ' && *at != L'\t'))) {
    if (*at == L'"') quoted = !quoted;
    at++;
  }
  return at;
}

int main(void) {
  DWORD size = GetModuleFileNameW(NULL, root, ROOM);
  if (!size || size >= ROOM) fail("Faber's folder could not be read.\n");
  for (int up = 0; up < 2; up++) {
    while (size && root[size] != L'\\') size--;
    root[size] = 0;
  }
  const DWORD room = sizeof(line) / sizeof(line[0]);
  DWORD at = add(0, L"\"", room);
  at = add(at, root, room);
  at = add(at, L"\\faber.exe\" \"", room);
  at = add(at, root, room);
  at = add(at, SCRIPT L"\"", room);
  at = add(at, arguments(), room);
  if (at >= room - 1) fail("The command is too long.\n");

  // The command line removes this from its own environment, so nothing it starts takes it over.
  SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", L"1");
  SetConsoleCtrlHandler(stay, TRUE);
  // Ending this program ends the command line too: a client that closes its tool server closes all of it.
  HANDLE job = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit;
  for (DWORD i = 0; i < sizeof(limit); i++) ((volatile BYTE *)&limit)[i] = 0;
  // What the command line starts on its own (Faber itself, when it is closed) must outlive it.
  limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
  SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof(limit));

  STARTUPINFOW startup;
  PROCESS_INFORMATION child;
  GetStartupInfoW(&startup);
  startup.lpReserved = NULL;
  static WCHAR program[ROOM];
  DWORD end = 0;
  while (root[end]) { program[end] = root[end]; end++; }
  const WCHAR *name = L"\\faber.exe";
  while (*name && end < ROOM - 1) program[end++] = *name++;
  program[end] = 0;
  if (!CreateProcessW(program, line, NULL, NULL, TRUE, CREATE_SUSPENDED, NULL, NULL, &startup, &child)) {
    fail("Faber could not be started. Install it again.\n");
  }
  AssignProcessToJobObject(job, child.hProcess);
  ResumeThread(child.hThread);
  WaitForSingleObject(child.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(child.hProcess, &code);
  return (int)code;
}

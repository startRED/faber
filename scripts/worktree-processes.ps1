$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

# Read only the current directory from each accessible process, plus its executable path.
# PowerShell's own location can differ from the Windows working directory of its children.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class WorktreeProcessPaths {
    [DllImport("kernel32.dll")]
    private static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")]
    private static extern bool ReadProcessMemory(IntPtr process, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
    [DllImport("ntdll.dll")]
    private static extern int NtQueryInformationProcess(IntPtr process, int kind, byte[] buffer, int size, out int written);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder name, ref int size);

    private static byte[] Read(IntPtr process, IntPtr address, int size) {
        if (address == IntPtr.Zero) return null;
        var buffer = new byte[size];
        IntPtr read;
        return ReadProcessMemory(process, address, buffer, new IntPtr(size), out read) && read.ToInt64() == size ? buffer : null;
    }

    private static IntPtr Pointer(byte[] bytes, int offset, int width) {
        return width == 8 ? new IntPtr(BitConverter.ToInt64(bytes, offset)) :
            IntPtr.Size == 4 ? new IntPtr(BitConverter.ToInt32(bytes, offset)) : new IntPtr((long)BitConverter.ToUInt32(bytes, offset));
    }

    private static string Directory(IntPtr process) {
        int width = IntPtr.Size, written;
        // ProcessBasicInformation supplies the native PEB; class 26 supplies the WOW64 PEB.
        var info = new byte[6 * width];
        if (NtQueryInformationProcess(process, 0, info, info.Length, out written) != 0) return null;
        var peb = Pointer(info, width, width);
        if (width == 8) {
            var wow64 = new byte[width];
            if (NtQueryInformationProcess(process, 26, wow64, wow64.Length, out written) == 0) {
                var alternate = Pointer(wow64, 0, width);
                if (alternate != IntPtr.Zero) { peb = alternate; width = 4; }
            }
        }
        // Read only PEB.ProcessParameters and RTL_USER_PROCESS_PARAMETERS.CurrentDirectory.DosPath.
        var pointer = Read(process, IntPtr.Add(peb, width == 8 ? 0x20 : 0x10), width);
        if (pointer == null) return null;
        var directory = Read(process, IntPtr.Add(Pointer(pointer, 0, width), width == 8 ? 0x38 : 0x24), 2 * width);
        if (directory == null) return null;
        int length = BitConverter.ToUInt16(directory, 0);
        if (length == 0 || length % 2 != 0) return null;
        var value = Read(process, Pointer(directory, width, width), length);
        return value == null ? null : Encoding.Unicode.GetString(value);
    }

    public static string[] ReadAll() {
        var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var process in Process.GetProcesses()) using (process) {
            const uint queryAndRead = 0x0410;
            var handle = OpenProcess(queryAndRead, false, process.Id);
            if (handle == IntPtr.Zero) continue;
            try {
                var size = 32768;
                var executable = new StringBuilder(size);
                if (QueryFullProcessImageName(handle, 0, executable, ref size)) paths.Add(executable.ToString());
                var directory = Directory(handle);
                if (directory != null) paths.Add(directory);
            } finally { CloseHandle(handle); }
        }
        var result = new string[paths.Count];
        paths.CopyTo(result);
        return result;
    }
}
'@
ConvertTo-Json -InputObject ([WorktreeProcessPaths]::ReadAll()) -Compress

pub(super) fn get(name: &str) -> Option<&'static str> {
    match name {
        "audiobox-aesthetics-linux.txt" => Some(include_str!("../../../src/projects/runtime-locks/audiobox-aesthetics-linux.txt")),
        "audiobox-aesthetics-windows.txt" => Some(include_str!("../../../src/projects/runtime-locks/audiobox-aesthetics-windows.txt")),
        "chatterbox-multilingual-linux.txt" => Some(include_str!("../../../src/projects/runtime-locks/chatterbox-multilingual-linux.txt")),
        "chatterbox-multilingual-windows.txt" => Some(include_str!("../../../src/projects/runtime-locks/chatterbox-multilingual-windows.txt")),
        "faster-whisper-linux.txt" => Some(include_str!("../../../src/projects/runtime-locks/faster-whisper-linux.txt")),
        "faster-whisper-macos.txt" => Some(include_str!("../../../src/projects/runtime-locks/faster-whisper-macos.txt")),
        "faster-whisper-windows.txt" => Some(include_str!("../../../src/projects/runtime-locks/faster-whisper-windows.txt")),
        "speechmos-linux.txt" => Some(include_str!("../../../src/projects/runtime-locks/speechmos-linux.txt")),
        "speechmos-macos.txt" => Some(include_str!("../../../src/projects/runtime-locks/speechmos-macos.txt")),
        "speechmos-windows.txt" => Some(include_str!("../../../src/projects/runtime-locks/speechmos-windows.txt")),
        "utmosv2-linux.txt" => Some(include_str!("utmosv2-linux.txt")),
        "utmosv2-windows.txt" => Some(include_str!("utmosv2-windows.txt")),
        "windows-mcp-windows.txt" => Some(include_str!("../../../src/projects/runtime-locks/windows-mcp-windows.txt")),
        _ => None,
    }
}

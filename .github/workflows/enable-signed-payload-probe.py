from pathlib import Path

def change(file, old, new):
    path = Path(file)
    code = path.read_text(encoding='utf8')
    assert old in code, file
    path.write_text(code.replace(old, new, 1), encoding='utf8', newline='\n')

change('testkit/src/sandbox.rs', '    set("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--disable-component-update".into());', '''    let mut webview = "--disable-component-update".to_owned();
    if let Some(port) = launch.cdp_port {
        webview.push_str(&format!(" --remote-debugging-port={port}"));
    }
    set("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", webview);''')
change('testkit/src/page.rs', "!!document.querySelector('.app') && typeof window.__faberText === 'function' && typeof window.__faberMojibake === 'function'", "!!document.querySelector('.app')")
path = Path('testkit/src/screen/app.rs')
source = path.read_text(encoding='utf8')
start = source.index('fn idle_memory_with(')
anchor = '    let title = app.page.named("heading", "empty.chatTitle")?;\n    app.page.wait_visible(&title)?;'
assert anchor in source[start:]
source = source[:start] + source[start:].replace(anchor, '    app.page.wait_visible(&css("h1.hello"))?;', 1)
path.write_text(source, encoding='utf8', newline='\n')
(function (exports, require, module, __filename, __dirname) { "use strict";try{(function(){var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:{},t="Error\n      at x ("+__filename+":1:1)";t&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[t]="b6292fcb-b3e8-4a0d-835a-5b873a5710b5",e._sentryDebugIdIdentifier="sentry-dbid-b6292fcb-b3e8-4a0d-835a-5b873a5710b5")})()}catch{}const e=require("./index.chunk-f5nm5rfn.js"),t=require("./index.chunk-emuwrh3u.js"),n=require("./index.chunk-lm364t8s.js");let r=require("node:path");r=e.a(r);let i=require("node:crypto");var a=/^(?:source|\.) (?!\S*\/(?:stdin|tty|fd\/\d+)$)[\w./~@+:-]+$/u,o=/^[\w ./~,:=@%+|&;-]*$/u,s=/(?<= )(["'])[\w ./~,:=@%+-]*\1(?=$|[ |&;])/gu,c=new Set("add-zle-hook-widget add-zsh-hook alias autoload bind bindkey break builtin bye caller cap case chdir clone command compadd comparguments compcall compctl compdescribe compfiles compgen compgroups complete compopt compquote compset comptags comptry compvalues continue coproc declare dirs disable do done echotc echoti elif else emulate enable end esac eval exec exit export fc fi float for foreach function functions getcap getln getopts hash help history if in integer let limit local log logout mapfile nocorrect noglob pcre_compile pcre_match pcre_study print printf private pushln r read readarray readonly rehash repeat return sched select set setcap setopt shift shopt stat strftime suspend syserror sysopen sysread sysseek syswrite test then time times trap ttyctl type typeset ulimit umask unalias unfunction unhash unlimit unset unsetopt until vared wait whence where which while zcompile zcurses zdelattr zformat zftp zgetattr zle zlistattr zmodload zparseopts zprof zpty zregexparse zselect zsetattr zsocket zstat zstyle zsystem ztcp".split(" "));function l(e){let t=e.replace(s,"%q");return o.test(t)&&!/(?:^|[ |&;])=/u.test(t)&&!/[^ |&;]~/u.test(t)&&!/\bjobs\b.*-\w*x/u.test(e)&&t.split(/[|&;]+/u).every(t=>{let n=t.trim().split(" ",1)[0]??"";return n===""||(n==="source"||n==="."?a.test(e):/^[A-Za-z0-9./~][\w./~@+:-]*$/u.test(n)&&!c.has(n))})}var u=/(?<!\$)(?:\$\$)*\$'(?:\\.|[^'\\])*'|'[^']*'|"(?:\\.|[^"\\])*"|\\.|&&|[<>|]&/gu;function d(e,t=!1){let r=e.replace(u,"x").endsWith("&"),i=n.it(r?e.slice(0,-1):e),a=t?`hearth_run ${i}`:`:; (unset HISTFILE HISTSIZE; HISTFILE= HISTSIZE=0 && { [ -z "\${BASH_VERSION-}" ] || shopt -u extglob; [ -z "\${ZSH_VERSION-}" ] || { typeset +x HISTFILE HISTSIZE; setopt noextendedglob nokshglob; }; \\eval ${i}; })`;return r?`${a} &`:a}var f="HEARTH_DESKTOP_USER_ZDOTDIR",p="HEARTH_DESKTOP_ZDOTDIR",m="HEARTH_DESKTOP_TERMINAL_NONCE_FILE",h="HEARTH_DESKTOP_TERMINAL_HEADLESS",g="HEARTH_DESKTOP_TERMINAL_GIT_PIN",_="HEARTH_DESKTOP_TERMINAL_HOOKS",v="HEARTH_DESKTOP_TERMINAL_PATH_TAIL",y="HEARTH_DESKTOP_TERMINAL_PATH_HEAD",b="hearth-desktop.zsh",x="hearth-desktop.bash",S="hearth-desktop.fish",C="hearth-desktop.ps1",w="spawn",T=`if [[ -n "\${${v}:-}" ]]; then
  [[ ":$PATH:" == *":$${v}:"* ]] || PATH="$PATH:$${v}"
  unset ${v}
fi`,E=`if [[ -n "\${${y}:-}" ]]; then
  PATH="$${y}:$PATH"
  unset ${y}
fi`,D="__hearth_desktop_folder=$PWD __hearth_desktop_real_folder=$(builtin pwd -P)",O=`if [[ "$PWD" != "$__hearth_desktop_folder" && ! "$HOME" -ef "$__hearth_desktop_folder" ]]; then
  builtin cd -- "$__hearth_desktop_folder" && [[ "$(builtin pwd -P)" != "$__hearth_desktop_real_folder" || ! . -ef "$__hearth_desktop_real_folder" ]] && builtin cd -- "$OLDPWD"
fi
unset __hearth_desktop_folder __hearth_desktop_real_folder`,k=`if [[ -n "\${${f}:-}" ]]; then ZDOTDIR=$${f}; else unset ZDOTDIR; fi`,A=`# Hearth desktop terminal integration: runs your own startup files unchanged, then marks prompts and
# commands (OSC 133) so the app can tell what ran and how it exited. Nothing here edits your dotfiles.
if [[ -r "\${${m}:-}" && ! -L "$${m}" ]]; then
  { IFS= read -r __hearth_desktop_nonce; IFS= read -r __hearth_desktop_dn; } <"$${m}"
  typeset +x __hearth_desktop_nonce __hearth_desktop_dn
  : >| "$${m}"
fi 2>/dev/null
unset ${m}
__hearth_desktop_headless=\${${h}:-}
__hearth_desktop_pin=\${${g}:-}
unset ${h} ${g}
[[ -n \${${p}:-} ]] || ${p}=$ZDOTDIR
typeset +x ${p}
${D}
${k}
[[ -f "\${ZDOTDIR:-$HOME}/.zshenv" ]] && . "\${ZDOTDIR:-$HOME}/.zshenv"
${f}=\${ZDOTDIR:-}
ZDOTDIR=$HEARTH_DESKTOP_ZDOTDIR
`,j=`${k}
[[ -f "\${ZDOTDIR:-$HOME}/.zprofile" ]] && . "\${ZDOTDIR:-$HOME}/.zprofile"
${f}=\${ZDOTDIR:-}
ZDOTDIR=$HEARTH_DESKTOP_ZDOTDIR
`,M=`# /etc/zshrc may have pointed the history file into this directory; put it back before your rc reads it.
[[ "\${HISTFILE:-}" == "$HEARTH_DESKTOP_ZDOTDIR"/* ]] && HISTFILE=\${${f}:-$HOME}/\${HISTFILE:t}
${k}
[[ -f "\${ZDOTDIR:-$HOME}/.zshrc" ]] && . "\${ZDOTDIR:-$HOME}/.zshrc"
${f}=\${ZDOTDIR:-}
ZDOTDIR=$HEARTH_DESKTOP_ZDOTDIR
. "$ZDOTDIR/${b}"
[[ -o login ]] || . "$ZDOTDIR/.zlogin"
`,N=`${k}
[[ -o login && -f "\${ZDOTDIR:-$HOME}/.zlogin" ]] && . "\${ZDOTDIR:-$HOME}/.zlogin"
unset ${f} HEARTH_DESKTOP_ZDOTDIR
if [[ -n \${__hearth_desktop_pin:-} ]] && (( \${+functions[__hearth_desktop_pin_git]} )); then __hearth_desktop_pin_git; fi
${O}
`,P=`# OSC 133 marks: A;cwd_len=<n>;cwd_url=<folder> prompt start, B command start, C;cmdline_url=<command> executing, D;<status> finished.
${T}
${E}
[[ -o interactive ]] || return 0
(( \${+__hearth_desktop_osc133} )) && return 0
typeset -g __hearth_desktop_osc133=1 __hearth_desktop_headless=\${__hearth_desktop_headless:-}
(( \${+__hearth_desktop_nonce} )) || typeset -g __hearth_desktop_nonce=
(( \${+__hearth_desktop_dn} )) || typeset -g __hearth_desktop_dn=
typeset +x __hearth_desktop_nonce __hearth_desktop_dn
__hearth_desktop_urlencode() {
emulate -L zsh
setopt localoptions nomultibyte
local LC_ALL=C str=$1 ch
local -i i c n=\${#str}
(( n > 2048 )) && n=2048
typeset -g __hearth_desktop_reply=
for (( i = 1; i <= n; i++ )); do
ch=$str[i]
if [[ $ch == [A-Za-z0-9._~-] ]]; then
__hearth_desktop_reply+=$ch
else
c=$(( #ch ))
(( c < 0 )) && (( c += 256 ))
__hearth_desktop_reply+=%\${(l:2::0:)$(( [##16] c ))}
fi
done
}
__hearth_desktop_precmd() {
local ret=$? __hearth_desktop_reply=
builtin printf '\\e]133;D;%d;nonce=%s\\a' "$ret" "$__hearth_desktop_nonce"
__hearth_desktop_urlencode "\${PWD:-}"
(( \${#__hearth_desktop_reply} > 400 )) && __hearth_desktop_reply=
builtin printf '\\e]133;A;nonce=%s;cwd_len=%d;cwd_url=%s\\a' "$__hearth_desktop_nonce" "\${#__hearth_desktop_reply}" "$__hearth_desktop_reply"
[[ $PS1 == *$'\\e]133;B;dn='* ]] || PS1=$'%{\\e]133;P;k=i;dn='$__hearth_desktop_dn$'\\a%}'$PS1$'%{\\e]133;B;dn='$__hearth_desktop_dn$'\\a%}'
[[ -z $__hearth_desktop_headless ]] || { RPS1=; typeset -g PROMPT_EOL_MARK=$' \\n ' 2>/dev/null; }
}
__hearth_desktop_unpin_git() {
emulate -L zsh
local rest=" \${GIT_CONFIG_PARAMETERS:-}"
[[ $rest == *" $__hearth_desktop_pin"* ]] || return 0
rest=\${\${rest//" $__hearth_desktop_pin"/}# }
if [[ -n $rest ]]; then GIT_CONFIG_PARAMETERS=$rest; else unset GIT_CONFIG_PARAMETERS; fi
}
__hearth_desktop_pin_git() {
emulate -L zsh
preexec_functions[1,0]=(__hearth_desktop_unpin_git)
export GIT_CONFIG_PARAMETERS="\${GIT_CONFIG_PARAMETERS:+$GIT_CONFIG_PARAMETERS }$__hearth_desktop_pin"
}
__hearth_desktop_preexec() {
local __hearth_desktop_reply=
__hearth_desktop_urlencode "$1"
builtin printf '\\e]133;C;nonce=%s;cmdline_url=%s\\a' "$__hearth_desktop_nonce" "$__hearth_desktop_reply"
}
hearth_run() (
HISTFILE= HISTSIZE=0 || exit
typeset -g +x HISTFILE HISTSIZE
setopt noextendedglob nokshglob
__hearth_desktop_line=$1
shift
builtin eval "$__hearth_desktop_line"
)
precmd_functions+=(__hearth_desktop_precmd)
preexec_functions+=(__hearth_desktop_preexec)
`,F=`# Hearth desktop terminal integration: runs your login startup files unchanged, then marks prompts and
# commands (OSC 133: A;cwd_len=<n>;cwd_url=<folder> prompt start, B command start, C;cmdline_url=<command> executing, D;<status> finished)
# so the app can tell what ran, where, and how it exited. Nothing here edits your dotfiles.
__hearth_desktop_nonce= __hearth_desktop_dn=
if [ -r "\${${m}:-}" ] && [ ! -L "$${m}" ]; then
{ IFS= read -r __hearth_desktop_nonce; IFS= read -r __hearth_desktop_dn; } <"$${m}"
export -n __hearth_desktop_nonce __hearth_desktop_dn
: >| "$${m}"
fi 2>/dev/null
unset ${m} ${h}
: "\${HISTFILESIZE=}"
shopt -s histappend
${D}
if [ -r /etc/profile ]; then . /etc/profile; fi
if [ -r ~/.bash_profile ]; then . ~/.bash_profile
elif [ -r ~/.bash_login ]; then . ~/.bash_login
elif [ -r ~/.profile ]; then . ~/.profile
fi
${O}
${T}
${E}
[[ $- == *i* ]] || return 0
[[ -n "\${__hearth_desktop_osc133:-}" ]] && return 0
__hearth_desktop_osc133=1
__hearth_desktop_tty=
[[ -t 1 ]] && { : >/dev/tty; } 2>/dev/null && __hearth_desktop_tty=1
__hearth_desktop_mark() {
if [[ -n $__hearth_desktop_tty ]]; then builtin printf "$@" 2>/dev/null >/dev/tty; else builtin printf "$@"; fi
}
if ! alias logout >/dev/null 2>&1 && ! declare -F logout >/dev/null 2>&1; then
builtin eval 'logout() { builtin exit "$@"; }'
fi
__hearth_desktop_state=0
__hearth_desktop_ret=0
__hearth_desktop_ran=0
__hearth_desktop_histnum=
__hearth_desktop_urlencode() {
__hearth_desktop_reply=
local +i str ch hex || return 0
local +i LC_ALL && LC_ALL=C
str=$1
local -i i code n || return 0
n=\${#str}
code=0
(( n > 2048 )) && n=2048
for (( i = 0; i < n; i++ )); do
ch=\${str:i:1}
case $ch in
[A-Za-z0-9._~-]) __hearth_desktop_reply+=$ch ;;
*)
builtin printf -v code '%d' "'$ch"
(( code < 0 )) && (( code += 256 ))
builtin printf -v hex '%%%02X' "$code"
__hearth_desktop_reply+=$hex
;;
esac
done
}
hearth_run() (
unset HISTFILE HISTSIZE
HISTFILE= HISTSIZE=0 || exit
shopt -u extglob
__hearth_desktop_line=$1
shift
builtin eval "$__hearth_desktop_line"
)
__hearth_desktop_precmd() {
__hearth_desktop_ret=$? __hearth_desktop_ran=\${__hearth_desktop_state//[!0-2]/} __hearth_desktop_state=0
local +i __hearth_desktop_reply
if [[ $__hearth_desktop_ran == 2 ]]; then
__hearth_desktop_mark '\\e]133;D;%d;nonce=%s\\a' "$__hearth_desktop_ret" "$__hearth_desktop_nonce"
else
__hearth_desktop_mark '\\e]133;D;nonce=%s\\a' "$__hearth_desktop_nonce"
fi
return "$__hearth_desktop_ret"
}
__hearth_desktop_read_history() {
__hearth_desktop_hist=$(HISTTIMEFORMAT='' builtin history 1)
__hearth_desktop_hist=\${__hearth_desktop_hist#"\${__hearth_desktop_hist%%[! ]*}"}
}
__hearth_desktop_arm() {
local +i __hearth_desktop_hist
__hearth_desktop_hist=$BASH_COMMAND
[[ $PS1 == *'133;B;dn='* ]] || PS1='\\[\\e]133;P;k=i;dn='$__hearth_desktop_dn'\\a\\]'$PS1'\\[\\e]133;B;dn='$__hearth_desktop_dn'\\a\\]'
__hearth_desktop_read_history
__hearth_desktop_histnum=\${__hearth_desktop_hist%%[!0-9]*}
local +i __hearth_desktop_reply
__hearth_desktop_urlencode "\${PWD:-}"
(( \${#__hearth_desktop_reply} > 400 )) && __hearth_desktop_reply=
__hearth_desktop_mark '\\e]133;A;nonce=%s;cwd_len=%d;cwd_url=%s\\a' "$__hearth_desktop_nonce" "\${#__hearth_desktop_reply}" "$__hearth_desktop_reply"
__hearth_desktop_state=1
}
__hearth_desktop_command_start() {
__hearth_desktop_state=2
local +i num text __hearth_desktop_hist __hearth_desktop_reply
__hearth_desktop_read_history
num=\${__hearth_desktop_hist%%[!0-9]*}
text=\${__hearth_desktop_hist#"$num"}
text=\${text#\\*}
text=\${text#"\${text%%[! ]*}"}
if [[ -z $num || ( $num == "$__hearth_desktop_histnum" && ( \${HISTCONTROL:-} == *ignorespace* || \${HISTCONTROL:-} == *ignoreboth* || -n \${HISTIGNORE:-} ) ) ]]; then
__hearth_desktop_mark '\\e]133;C;nonce=%s\\a' "$__hearth_desktop_nonce"
else
__hearth_desktop_urlencode "$text"
__hearth_desktop_mark '\\e]133;C;nonce=%s;cmdline_url=%s\\a' "$__hearth_desktop_nonce" "$__hearth_desktop_reply"
fi
}
__hearth_desktop_debug() {
[[ $__hearth_desktop_state == 1 && -z "\${COMP_LINE:-}" && -z "\${READLINE_POINT+x}" && $BASH_COMMAND != __hearth_desktop_* ]] || return 0
__hearth_desktop_command_start
}
if [[ -n "\${bash_preexec_imported:-}\${__bp_imported:-}" ]]; then
__hearth_desktop_preexec() { __hearth_desktop_state=1; __hearth_desktop_command_start; }
precmd_functions+=(__hearth_desktop_precmd __hearth_desktop_arm)
preexec_functions+=(__hearth_desktop_preexec)
else
if [[ -n "\${PROMPT_COMMAND+x}" && \${#PROMPT_COMMAND[@]} -gt 1 ]] &&
(( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
PROMPT_COMMAND=(__hearth_desktop_precmd "\${PROMPT_COMMAND[@]}" __hearth_desktop_arm)
else
( builtin eval $'if builtin false; then :\\n'"\${PROMPT_COMMAND:-}"$'\\nfi' ) 2>/dev/null ||
builtin printf -v PROMPT_COMMAND 'builtin eval %q' "$PROMPT_COMMAND"
PROMPT_COMMAND=$'__hearth_desktop_precmd\\n'"\${PROMPT_COMMAND:-}"$'\\n__hearth_desktop_arm'
fi
__hearth_desktop_prev_trap=$(trap -p DEBUG)
if [[ -n $__hearth_desktop_prev_trap ]]; then
builtin eval "__hearth_desktop_prev_trap=(\${__hearth_desktop_prev_trap})"
__hearth_desktop_prev_trap=\${__hearth_desktop_prev_trap[2]:-}
[[ $__hearth_desktop_prev_trap == - ]] && __hearth_desktop_prev_trap=
fi
__hearth_desktop_trap() {
__hearth_desktop_debug
if [[ -n $__hearth_desktop_prev_trap ]]; then
: "$1"
builtin eval "$__hearth_desktop_prev_trap"
fi
}
trap '__hearth_desktop_trap "$_"' DEBUG
fi
`,I=`# Hearth desktop terminal integration: fish has already run your own configuration. This marks prompts and
# commands (OSC 133: A;cwd_len=<n>;cwd_url=<folder> prompt start, C;cmdline_url=<command> executing, D;<status> finished) so the
# app can tell what ran, where, and how it exited. Nothing here edits your configuration.
if set -q ${v}
contains -- $${v} $PATH; or set -gx PATH $PATH $${v}
set -e ${v}
end
if set -q ${y}
set -gx PATH $${y} $PATH
set -e ${y}
end
if test -r "$argv[1]"; and test ! -L "$argv[1]"
read -gu --line __hearth_desktop_nonce <$argv[1]
builtin printf '' >$argv[1]
end
function __hearth_desktop_prompt --on-event fish_prompt --on-event fish_cancel
set -l __hearth_desktop_cwd (string escape --style=url -- $PWD)
test (string length -- "$__hearth_desktop_cwd") -le 400; or set __hearth_desktop_cwd
builtin printf '\\033]133;A;nonce=%s;cwd_len=%d;cwd_url=%s\\007' "$__hearth_desktop_nonce" (string length -- "$__hearth_desktop_cwd") "$__hearth_desktop_cwd"
end
function __hearth_desktop_preexec --on-event fish_preexec
builtin printf '\\033]133;C;nonce=%s;cmdline_url=%s\\007' "$__hearth_desktop_nonce" (string sub --length 6144 -- (string escape --style=url -- $argv[1]))
end
function __hearth_desktop_postexec --on-event fish_postexec
builtin printf '\\033]133;D;%d;nonce=%s\\007' $status "$__hearth_desktop_nonce"
end
if test -d "$argv[3]"; and not contains -- "$argv[3]" $PWD (builtin realpath $PWD) (builtin realpath ~)
set -l left $PWD
builtin cd $argv[3]; and test (pwd -P) != "$argv[3]"; and builtin cd $left
end
if test "$argv[2]" = 1
function fish_prompt; end
function fish_right_prompt; end
function fish_mode_prompt; end
end
`,L=`# Hearth desktop terminal integration: runs your profile scripts unchanged, then marks prompts and
# commands (OSC 133: A;cwd_len=<n>;cwd_url=<folder> prompt start, B command start, C;cmdline_url=<command> executing, D;<status> finished)
# so the app can tell what ran, where, and how it exited. Nothing here edits your profile.
$__hearth_desktop = @{ File = $env:${m}; Nonce = ''; Dn = '' }
$env:${m} = $null
$env:${_} = $null
if ($__hearth_desktop.File) {
try {
$__hearth_desktop.Lines = [System.IO.File]::ReadAllLines($__hearth_desktop.File)
$__hearth_desktop.Nonce = [string]$__hearth_desktop.Lines[0]
$__hearth_desktop.Dn = [string]$__hearth_desktop.Lines[1]
} catch {}
try { [System.IO.File]::Delete($__hearth_desktop.File) } catch {}
}
foreach ($__hearth_desktop_profile in $PROFILE.AllUsersAllHosts, $PROFILE.AllUsersCurrentHost, $PROFILE.CurrentUserAllHosts, $PROFILE.CurrentUserCurrentHost) {
if ($__hearth_desktop_profile -and (Test-Path -LiteralPath $__hearth_desktop_profile -PathType Leaf)) {
try { . $__hearth_desktop_profile } catch { Write-Error -ErrorRecord $_ -ErrorAction Continue }
}
}
try { if ($Host.Name -eq 'ConsoleHost') {
$null = New-Module -Name HearthDesktopTerminal -ArgumentList $__hearth_desktop.Nonce, $__hearth_desktop.Dn -ScriptBlock {
param([string]$MarkNonce, [string]$DisplayNonce)
$script:nonce = $MarkNonce
$script:dn = $DisplayNonce
$script:inCommand = $false
$script:lastError = $null
$script:e = [char]27
$script:b = [char]7
$script:prompts = New-Object System.Collections.ArrayList
$script:promptWrappers = New-Object System.Collections.ArrayList
$script:depth = 0
$script:readLine = $null
$script:wrappers = @()
function Write-Mark([string]$Mark) {
$bytes = [Console]::OutputEncoding.GetBytes("$script:e]133;$Mark$script:b")
[Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
}
function Test-Wrapper($Function) {
foreach ($w in $script:wrappers) {
if ([object]::ReferenceEquals($w, $Function)) {
return $true
}
}
return $false
}
function Get-Cmdlet([string]$Name) {
$ExecutionContext.InvokeCommand.GetCommand($Name, 'Cmdlet')
}
function Use-CmdShim([string]$Line) {
if ($Line -notmatch 'npm|npx|yarn') {
return $Line
}
try {
if ((& (Get-Cmdlet Microsoft.PowerShell.Security\\Get-ExecutionPolicy)) -notin 'Restricted', 'AllSigned') {
return $Line
}
if ((& (Get-Cmdlet Microsoft.PowerShell.Management\\Get-Location) -PSProvider FileSystem).ProviderPath -match '^\\\\\\\\.') {
return $Line
}
$commands = [System.Management.Automation.Language.Parser]::ParseInput($Line, [ref]$null, [ref]$null).FindAll({ $args[0] -is [System.Management.Automation.Language.CommandAst] }, $true)
foreach ($command in $commands | & (Get-Cmdlet Microsoft.PowerShell.Utility\\Sort-Object) { $_.Extent.StartOffset } -Descending) {
$name = $command.CommandElements[0].Extent
if ($name.Text -notmatch '^(?:p?npm|npx|yarn)$' -or $command.InvocationOperator -ne 'Unknown') { continue }
$found = $ExecutionContext.InvokeCommand.GetCommand($name.Text, 'All')
if ($found -isnot [System.Management.Automation.ExternalScriptInfo]) { continue }
$shim = [System.IO.Path]::ChangeExtension($found.Path, 'cmd')
$node = [System.IO.Path]::Combine([System.IO.Path]::GetDirectoryName($shim), 'node.exe')
if (-not [System.IO.File]::Exists($shim) -or -not [System.IO.File]::Exists($node)) { continue }
$words = foreach ($element in $command.CommandElements) {
if ($element -is [System.Management.Automation.Language.ConstantExpressionAst]) { [string]$element.Value } elseif ($element -is [System.Management.Automation.Language.CommandParameterAst] -and -not $element.Argument) { $element.Extent.Text } else { '%' }
}
if ($words -match '[^\\w @.,/\\\\:=+~*?#-]') { continue }
$Line = $Line.Remove($name.StartOffset, $name.Text.Length).Insert($name.StartOffset, "& '" + $shim.Replace("'", "''") + "'")
}
} catch {}
$Line
}
function Install-ReadLineHook {
$current = $function:global:PSConsoleHostReadLine
if ($null -eq $current) {
return $false
}
if (Test-Wrapper $current) {
return $true
}
$script:readLine = $current
function global:PSConsoleHostReadLine {
[System.Diagnostics.DebuggerHidden()]
param()
if ($script:inCommand) {
$script:inCommand = $false
Write-Mark "D;nonce=$script:nonce"
}
$line = & $script:readLine
Microsoft.PowerShell.Core\\Set-StrictMode -Off
$module = $script:readLine.Module
if ($null -ne $module -and $null -eq (Microsoft.PowerShell.Core\\Get-Module -Name $module.Name)) {
& (Get-Cmdlet Microsoft.PowerShell.Management\\Remove-Item) -LiteralPath function:PSConsoleHostReadLine -ErrorAction Ignore
}
Install-PromptHook
if ($null -ne $line -and $line.Trim().Length -gt 0) {
$script:inCommand = $true
$script:lastError = $global:Error[0]
$bytes = [System.Text.Encoding]::UTF8.GetBytes($line)
$text = if ($bytes.Length -gt 2048) { [System.Text.Encoding]::UTF8.GetString($bytes, 0, 2048) } else { $line }
Write-Mark "C;nonce=$script:nonce;cmdline_url=$([Uri]::EscapeDataString($text))"
$line = Use-CmdShim $line
}
$line
}
$script:wrappers += $function:global:PSConsoleHostReadLine
return $true
}
function Install-PromptHook {
$current = $function:global:prompt
if ($null -ne $current -and (Test-Wrapper $current)) {
return
}
$null = $script:prompts.Add($current)
function global:prompt {
[System.Diagnostics.DebuggerHidden()]
param()
$ok = $global:?
Microsoft.PowerShell.Core\\Set-StrictMode -Off
$level = $script:depth
$script:depth = $level + 1
try {
$wrapped = $null
for ($i = 0; $i -lt $script:promptWrappers.Count; $i++) {
if ([object]::ReferenceEquals($script:promptWrappers[$i], $MyInvocation.MyCommand.ScriptBlock)) { $wrapped = $script:prompts[$i] }
}
if ($level -gt 0) {
if ($null -ne $wrapped) { return & $wrapped } else { return 'PS> ' }
}
$code = $global:LASTEXITCODE
if ($script:inCommand) {
$script:inCommand = $false
$status = if ($ok) { 0 } elseif (-not [object]::ReferenceEquals($global:Error[0], $script:lastError)) { 1 } elseif ($code -is [int] -and $code -ne 0) { $code } else { 1 }
Write-Mark "D;$status;nonce=$script:nonce"
} else {
Write-Mark "D;nonce=$script:nonce"
}
$text = 'PS> '
if ($null -ne $wrapped) {
if (-not $ok) {
& (Get-Cmdlet Microsoft.PowerShell.Utility\\Write-Error) 'command failed' -ErrorAction Ignore
}
try {
$out = & $wrapped
if ($out -is [array]) {
$out = $out[0]
}
if ("$out".Length -gt 0) {
$text = "$out"
}
} catch {}
}
$reports = if (Install-ReadLineHook) { '' } else { ';cl=0' }
$folder = ''
try {
$folder = [Uri]::EscapeDataString((& (Get-Cmdlet Microsoft.PowerShell.Management\\Get-Location) -PSProvider FileSystem).ProviderPath)
} catch {}
if ($folder.Length -gt 400) {
$folder = ''
}
Write-Mark "A;nonce=$script:nonce$reports;cwd_len=$($folder.Length);cwd_url=$folder"
"$script:e]133;P;k=i;dn=$script:dn$script:b$text$script:e]133;B;dn=$script:dn$script:b"
} finally {
$script:depth = $level
}
}
$script:wrappers += $function:global:prompt
$null = $script:promptWrappers.Add($function:global:prompt)
}
Install-PromptHook
$null = Install-ReadLineHook
Export-ModuleMember
}
} } catch { Write-Warning ('Hearth terminal integration did not load: ' + $_) }
Remove-Variable __hearth_desktop, __hearth_desktop_profile -ErrorAction SilentlyContinue
`,R=`Import-Module $PSHOME/Modules/Microsoft.PowerShell.Management, $PSHOME/Modules/Microsoft.PowerShell.Utility; $__started = [Environment]::CurrentDirectory; try { if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { throw 'ConstrainedLanguage' }; . ([ScriptBlock]::Create([System.IO.File]::ReadAllText($env:${_}))) } catch { if ($_.FullyQualifiedErrorId -ne 'ConstrainedLanguage') { Write-Warning ('Hearth terminal integration did not load: ' + $_) }; if ($env:${m}) { Clear-Content -LiteralPath $env:${m} -ErrorAction Ignore }; $env:${m} = $null; $env:${_} = $null; foreach ($__p in $PROFILE.AllUsersAllHosts, $PROFILE.AllUsersCurrentHost, $PROFILE.CurrentUserAllHosts, $PROFILE.CurrentUserCurrentHost) { if (Test-Path -LiteralPath $__p -PathType Leaf) { try { . $__p } catch { Write-Error -ErrorRecord $_ -ErrorAction Continue } } }; Remove-Variable __p -ErrorAction SilentlyContinue }; if ($__started -notin $HOME, $PWD.ProviderPath) { Set-Location -LiteralPath $__started }; Remove-Variable __started -ErrorAction Ignore`;function z(){return{"zsh/.zshenv":A,"zsh/.zprofile":j,"zsh/.zshrc":M,"zsh/.zlogin":N,[`zsh/${b}`]:P,[`bash/${x}`]:F,[`fish/${S}`]:I,[`pwsh/${C}`]:L}}function B(e){return e.split(/[\\/]/).pop()??""}var V=new Set(["zsh","bash","sh","dash","ash"]);function H(e){return/^(?:pwsh|powershell)\.exe$/i.test(B(e))}function U(e){let t=B(e).toLowerCase().replace(/\.exe$/,"");return t==="zsh"||t==="bash"||t==="fish"?t:H(e)?"pwsh":void 0}function W(e){return r.default.join(e,w)}exports._=l,exports.a=function(e){return V.has(B(e))},exports.c=B,exports.d=W,exports.f=function(e,t,n=!1){if(B(e)==="fish")return{keys:`\x1b[200~${t} \x1b[201~\r`,line:`${t} `};let r=H(e)||l(t)?t:d(t,n);return{keys:`${r}\r`,line:r}},exports.g=function(e){let t=e.replace(u,"x");return t.includes("&")&&(t.indexOf("&")<t.length-1||/;|(?:^|\s)#/u.test(t))},exports.h=function(e){return e.replace(u,"x").includes("&")},exports.i=function(e,t){return(e==="zsh"||e==="bash"||e==="fish")&&t===0},exports.l=z,exports.m=async function(e,n,a){let o=r.default.join(W(e),(0,i.randomBytes)(8).toString("hex"));return await t.RBn(o,`${n}\n${a}\n`),o},exports.n=v,exports.o=H,exports.p=async function(e){await t.bBn(e),await Promise.all([t.bBn(r.default.join(e,"zsh")),t.bBn(r.default.join(e,"bash")),t.bBn(r.default.join(e,"fish")),t.bBn(r.default.join(e,"pwsh")),t.bBn(W(e))]),await Promise.all(Object.entries(z()).map(([n,i])=>t.RBn(r.default.join(e,n),i)))},exports.r=function(e){return""},exports.s=function(e,t,i,a,o,s=!1,c,l=""){let u=U(e),d=u==="pwsh"?t.every(e=>e==="-NoLogo"):t.length===1&&t[0]==="-l";if(u&&d)switch(u){case"zsh":return{kind:u,args:[...t],env:{ZDOTDIR:r.default.join(i,"zsh"),[p]:r.default.join(i,"zsh"),[f]:a??"",[m]:o,...s?{[h]:"1"}:{},...c?{[g]:c}:{}}};case"bash":{let t=/\.exe$/i.test(e)?e=>e.replaceAll("\\","/"):e=>e;return{kind:u,args:["--init-file",t(r.default.join(i,"bash",x))],env:{[m]:t(o)}}}case"fish":return{kind:u,args:[...t,"-C",`source ${n.et(r.default.join(i,"fish",S))} ${n.et(o)} ${+!!s} ${n.et(l)}`],env:{}};case"pwsh":return{kind:u,args:[...t,"-NoProfile","-NoExit","-Command",R],env:{[m]:o,[_]:r.default.join(i,"pwsh",C)}}}},exports.t=y,exports.u=U,exports.v=d;
//# sourceMappingURL=index.chunk-lzfro7ap.js.map
}).apply(this,arguments);
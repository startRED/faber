(function (exports, require, module, __filename, __dirname) { "use strict";try{(function(){var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:{},t="Error\n      at x ("+__filename+":1:1)";t&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[t]="1330a6c2-dcbb-44e8-b2d8-a62422d1c802",e._sentryDebugIdIdentifier="sentry-dbid-1330a6c2-dcbb-44e8-b2d8-a62422d1c802")})()}catch{}require("./index.chunk-f5nm5rfn.js");var e={inferenceGatewayBaseUrl:{short:"Full URL of the inference gateway endpoint."},inferenceStreamIdleTimeoutSec:{short:"Extra seconds to wait for model output on a streaming response that is sending only keep-alive pings. Gateway provider only. Default 300.",long:`While pings arrive (SSE ping events or : comment lines), sessions wait at least about five minutes, then this many seconds more. With no pings, each attempt fails a minute or so after this many seconds of silence. An attempt with no response headers fails after 15 minutes at most. On the Code tab, 16 minutes of silence ends the session, so a value above 900 has no further effect on that tab.

While this key is set, it takes priority over HEARTH_STREAM_IDLE_TIMEOUT_MS in Hearth Code's managed settings for sessions the app starts.`},inferenceGatewayAutoModeServerChecks:{short:"Sends session details so your provider checks risky actions. Deprecated for Auto mode: off will cover only shell commands outside it.",long:`While off, Manual shell commands in the Hearth tab get no check. A built-in check reviews other risky actions until Meridian ends it. Apps then ignore off for those. This setting is deprecated in favor of Allow Auto mode: turn that off to keep session details from your provider in Code.

While on, Auto and Hearth tab Manual requests carry an meridian-beta value and safeguards, session details such as rules, folder paths and a user name. Once that check ends, wherever Auto mode is allowed, other modes can send them too, for browser actions.

Your gateway must forward both, and return safeguard_results and tool-use IDs, unchanged. Without the built-in check, a dropped result can block safe actions. If messages fail, turn both settings off and have users restart.`},inferenceCustomHeaders:{short:"Extra headers sent with every model request. Routing and tenant headers only: do not put credentials here.",long:"This key is stored and distributed as plain configuration. For tokens, and for values that differ per user, have inferenceCredentialHelper print JSON with a headers field. Neither this key nor the helper script can give a chat, task, or Code session its own header value, but a tag in usageTags can. On a conflict, the helper script's header takes priority."},inferenceSessionLifetimeSec:{short:"Seconds your identity provider keeps a sign-in valid. The app shows a re-authenticate banner before then."},inferenceGatewayApiKey:{short:"API key for the configured inference gateway."},inferenceGatewayAuthScheme:{short:"How the gateway credential is sent on the wire (Authorization: Bearer vs x-api-key header)."},inferenceGatewayOidcAuthFlow:{short:"How the IdP sign-in runs: system browser (default) or the OS Microsoft Entra broker.",long:`- browser: register the redirect URI http://127.0.0.1:<port>/callback with your identity provider (for Entra, http://127.0.0.1/callback).
- broker: uses Web Account Manager on Windows or Company Portal on macOS, and does not work on Linux. It can satisfy Conditional Access device and token-protection policies.

broker needs Microsoft Entra ID, with the issuer in inferenceGatewayOidc set to https://login.microsoftonline.com/{tenant-id}/v2.0. Add the redirect URIs from Register the Entra ID application (https://hearth.com/docs/third-party/hearth-desktop/entra-broker#register-the-entra-id-application).`},inferenceGatewayOidc:{short:"External IdP for gateway sign-in. The user\u2019s token from this issuer is sent to the gateway as the Bearer credential.",long:`Used with inferenceCredentialKind set to interactive. Leave it unset for a gateway that runs its own sign-in and serves <baseUrl>/.well-known/oauth-authorization-server.

Your gateway must check the token's audience (aud). Otherwise it accepts any token from your tenant.

Register the redirect URI given under inferenceGatewayOidcAuthFlow.`},inferenceIdpAuthFlow:{short:"How the identity-provider sign-in runs: system browser (default) or the OS Microsoft Entra broker.",long:`- browser: register the redirect URI http://127.0.0.1:<port>/callback with your identity provider (for Entra, http://127.0.0.1/callback).
- broker: uses Web Account Manager on Windows or Company Portal on macOS, and does not work on Linux. It can satisfy Conditional Access device and token-protection policies.

broker needs Microsoft Entra ID, with the issuer in inferenceIdpOidc set to https://login.microsoftonline.com/{tenant-id}/v2.0. Add the redirect URIs from Register the Entra ID application (https://hearth.com/docs/third-party/hearth-desktop/entra-broker#register-the-entra-id-application).`},inferenceIdpOidc:{short:"Your organization\u2019s OpenID Connect identity provider. The user\u2019s token is sent as the Bearer credential to your gateway, proxy, or server.",long:`Used when inferenceCredentialKind is external-idp. Register the redirect URI given under inferenceIdpAuthFlow with your identity provider.

Your gateway, proxy, or server must check the token's audience (aud). Otherwise it accepts any token from your tenant.

On Mesa, set inferenceMesaBaseUrl to a proxy that checks the token, because Amazon Mesa itself does not accept it. Also list your models in inferenceModels.`},inferenceCredentialHelper:{short:"Absolute path to an executable that prints the credential, optionally with headers to add to every model request.",long:`The helper script must exit with code 0. Its standard output must hold only one of these, with no banners, prompts or log lines:

- the token by itself
- {"token": "...", "headers": {"Name": "Value"}}, to also send headers with each request

The app sets HEARTH_HELPER_CONTEXT so that the script can decide whether to prompt the user. Write a credential helper (https://hearth.com/docs/third-party/hearth-desktop/credential-helper) lists its values.`},inferenceCredentialHelperWindows:{short:"Full path to the script that Windows devices run instead of Helper script. Unset: Helper script runs on every platform."},inferenceCredentialHelperArgs:{short:"Arguments passed to the helper script, one per entry, in order. Leave unset to run it with none.",long:`Do not put secrets in arguments: the diagnostic report and other processes on the device can see them.

A Windows .cmd or .bat helper script receives each argument in double quotes. Read it with %~1 to strip them.`},inferenceCredentialHelperTtlSec:{short:"Seconds the helper script\u2019s output is cached. When it expires, the script runs again. Unset: 3600."},inferenceCredentialHelperTimeoutSec:{short:"Seconds to wait for the helper script to finish. Raise this if it opens a browser for sign-in. Unset: 60."},inferenceCredentialHelperSilentRefreshEnabled:{short:"When the credential expires mid-session, run the helper script again to recover silently. Turn off if it cannot run without user input."},inferenceMeridianApiKey:{short:"Key for the Hearth API. To sign in with your browser or use a helper script instead, change Credential kind."},inferenceMesaRegion:{short:"AWS region for the Mesa runtime endpoint."},inferenceMesaBaseUrl:{short:"For VPC endpoints or gateway proxies. Enter https:// and the host, plus any path it needs. Amazon\u2019s Mesa Mantle hosts need /meridian."},inferenceMesaWebSearchEnabled:{short:"Let Hearth search the web through your organization\u2019s Amazon Mesa endpoint.",long:`Search needs IAM permission and a supported region and model. AWS bills searches. Each also uses model tokens.

To make chats and tasks ask first, set WebSearch to ask in builtinToolPolicy.

A later release may turn this setting on by default. To keep search off, add WebSearch to disabledBuiltinTools now, unless managedMcpServers has "server": "websearch". That server replaces this search. Adding WebSearch stops both.`},inferenceMesaServiceTier:{short:"Sent as the X-Amzn-Mesa-Service-Tier header. Leave unset for on-demand."},inferenceMesaBearerToken:{short:"Static bearer token for inference. For providers that support profile or helper-script credentials, prefer those."},inferenceMesaSsoStartUrl:{short:"Enables in-app AWS sign-in (no AWS CLI needed). Set with the three SSO fields below."},inferenceMesaSsoRegion:{short:"IAM Identity Center home region."},inferenceMesaSsoAccountId:{short:"12-digit AWS account ID assigned to users in IAM Identity Center."},inferenceMesaSsoRoleName:{short:"IAM Identity Center permission set that lets users run Hearth in the account above.",long:`The permission set needs:

- Mesa: mesa:InvokeModel*
- Hearth Platform on AWS: aws-external-meridian:CreateInference, sts:GetWebIdentityToken and sts:TagGetWebIdentityToken`},inferenceMesaProfile:{short:"AWS named profile to use for inference credentials.",long:`On Mesa, Code sessions over SSH to a Linux or macOS host sign in with that host's profile of this name. On Hearth Platform on AWS, they need a launcher.

- Set up: each user needs the profile on each host.
- Permissions: give it inference access only. Hearth's aws commands there use it too.
- Launcher: with hearthCodeProcessWrapperEnabled on, a host's launcher leads.
- Unset, or files outside the home: see inferenceMesaAwsDir.`},inferenceMesaAwsDir:{short:"Folder with AWS config/credentials. Defaults to ~/.aws when no bearer token is set.",long:"On Mesa, Code sessions over SSH read the AWS files from the same folder under the user's home folder on the host. If it is not inside the home folder on this computer, they need a launcher. With inferenceMesaProfile unset, the default profile is used, but never from ~/.aws: there a launcher is needed too. Use regular files, not links, in a folder of their own. Keep a credential_process program where the user cannot write."},inferenceMesaAwsCliPath:{short:"Absolute path to the aws executable. Leave unset to find it on PATH."},inferenceMeridianAwsRegion:{short:"AWS region that the workspace belongs to."},inferenceMeridianAwsWorkspaceId:{short:"Workspace that usage is billed to. Find its ID in the AWS Console, under Hearth Platform on AWS > Workspaces."},inferenceMeridianAwsApiKey:{short:"Key generated in the AWS Console, under Hearth Platform on AWS. Hearth Console keys do not work here."},inferenceVertexProjectId:{short:"Meridian Cloud project ID for Meridian Cloud inference."},inferenceVertexRegion:{short:"GCP region where your Meridian Cloud Hearth models are deployed."},inferenceVertexBaseUrl:{short:"Private Service Connect endpoint, if you use one."},inferenceVertexOAuthClientId:{short:"Desktop-app OAuth client ID. Enables Sign in with Meridian instead of a credentials file."},inferenceVertexOAuthClientSecret:{short:"Secret for the Desktop-app OAuth client above. Meridian does not treat such secrets as confidential, so the Admin Console can set it."},inferenceVertexOAuthScopes:{short:"Override the Meridian OAuth scopes (space-separated). The default uses hearth.api, or cloud-platform on Meridian Cloud."},inferenceVertexOAuthLoginHint:{short:"Pre-fill Meridian's account chooser and forward to your federated IdP. {username} expands to the OS login name."},inferenceVertexWorkforceAudience:{short:"Workforce-pool provider audience. When set, sign-in uses your own IdP plus a GCP STS exchange instead of a Meridian identity."},inferenceVertexWorkforceUserProject:{short:"GCP project for STS billing and quota. Defaults to the Vertex project ID above."},inferenceVertexWorkforceAuthFlow:{short:"How the IdP sign-in runs: system browser (default) or the OS Microsoft Entra broker.",long:`- browser: register the redirect URI http://127.0.0.1:<port>/callback with your identity provider (for Entra, http://127.0.0.1/callback).
- broker: uses Web Account Manager on Windows or Company Portal on macOS, and does not work on Linux. It can satisfy Conditional Access device and token-protection policies.

broker needs Microsoft Entra ID, with the issuer in inferenceVertexWorkforceOidc set to https://login.microsoftonline.com/{tenant-id}/v2.0. Add the redirect URIs from Register the Entra ID application (https://hearth.com/docs/third-party/hearth-desktop/entra-broker#register-the-entra-id-application).`},inferenceVertexWorkforceOidc:{short:"Your organization\u2019s OpenID Connect identity provider. Users sign in there, and the app exchanges their ID token at GCP STS."},inferenceVertexCredentialsFile:{short:"Full path to a service-account JSON file. Unset: Application Default Credentials."},inferenceMeridianMeridianCloudProjectId:{short:"Meridian Cloud project that is subscribed to the service."},inferenceMeridianMeridianCloudWorkspaceId:{short:"Workspace that usage is billed to. Find its ID in the Hearth Console, under Settings > Workspaces."},inferenceFoundryResource:{short:"Azure AI Foundry resource name used to construct the endpoint URL."},inferenceFoundryBaseUrl:{short:"Full base URL for a gateway or proxy in front of Foundry, path included (replaces https://RESOURCE.services.ai.azure.com/meridian).",long:`Point it only at a gateway or proxy that you run. Requests carry the credential that the app would send to Foundry: the user's Entra ID token, the API key or the helper script's output.

Use the value that you would give Hearth Code as MERIDIAN_FOUNDRY_BASE_URL. inferenceFoundryResource is still required and should name the resource behind the gateway.`},inferenceFoundryApiKey:{short:"API key for Azure AI Foundry inference."},inferenceFoundryTenantId:{short:"Directory (tenant) ID of the Entra ID app registration that has the Cognitive Services scope."},inferenceFoundryClientId:{short:"Application (client) ID of the Entra ID app registration. Device-code sign-in requires the app to allow public client flows."},inferenceFoundryAuthFlow:{short:"How Entra sign-in runs: device code (default), system browser, or the OS identity broker.",long:`- device-code: shows a code to enter at microsoft.com/devicelogin. The app registration must have Allow public client flows enabled.
- browser: register http://127.0.0.1/callback under Mobile and desktop applications. It works with Allow public client flows disabled. Conditional Access policies that block device-code sign-in do not affect it.
- broker: uses Web Account Manager on Windows or Company Portal on macOS, and does not work on Linux. It can satisfy Conditional Access device and token-protection policies. Add the redirect URIs from Register the Entra ID application (https://hearth.com/docs/third-party/hearth-desktop/entra-broker#register-the-entra-id-application).`},otlpEndpoint:{short:"Where OpenTelemetry logs and metrics are sent. Leave blank to disable.",long:`Code sessions on an SSH host or in WSL send to this collector too. Their telemetry includes process.owner (the OS login name on the computer that runs the app) and, unless endUserAttribution is off, enduser.id.

An SSH host must be able to reach the address. If the address is a loopback address, sessions over SSH send nothing to it.`},otlpProtocol:{short:"Transport protocol for the OpenTelemetry exporters.",long:`With grpc, some exports still go over HTTP to the same endpoint, such as the app's own events.

Choose grpc only if your collector also accepts OTLP/HTTP at that address. Otherwise keep http/protobuf and point otlpEndpoint at the collector's OTLP/HTTP receiver, usually port 4318.`},otlpHeaders:{short:"Static headers for routing and tenants only. No credentials here: use Collector authentication or the OTLP headers helper script."},otlpAuthMode:{short:"inference-credential sends a user\u2019s bearer-token inference credential to the collector. Use it only for a collector you operate.",long:`The credential can also make model requests as the user. For a collector you do not operate, use otlpHeadersHelper with a credential that can only send telemetry.

The collector must accept the credential as issued. Some credentials are never sent, such as an AWS profile, a Meridian credentials file or a Hearth Console sign-in. Telemetry then exports without the header, so use otlpHeadersHelper instead.`},otlpHeadersHelper:{short:"Full path to a helper script that prints collector headers as JSON. They take priority over OTLP headers and Collector authentication.",long:`The app runs it with no arguments. Sample output: {"Authorization": "Bearer \u2026"}.

Chats, tasks, and Code sessions run it again as tokens rotate. If it fails, they send no telemetry until it works.

The app runs it once, at the start, for SSH and WSL sessions, and any that use grpc or a .ps1 file. If that run fails, telemetry is sent without its headers. So are the app's own events. On Windows, use an .exe, .cmd, or .bat file.`},otlpResourceAttributes:{short:"Extra attributes to attach to every span, metric and log. An enduser.id set here takes priority over the signed-in user\u2019s identity.",long:"process.owner (the OS login name) is always sent to your collector. Set it here to replace the value. A service.name set here applies to Code sessions only."},usageTags:{short:"Tags, such as client, that users add to projects and, if you allow it, chats and sessions. For your collector or model provider."},otlpDesktopLogLevel:{short:"Lowest level of the Hearth Desktop application\u2019s own events to export, separate from tasks and Code sessions. Unset: error.",long:`Every level but off also sends lam_vm_edr_extension_install_completed each time the workspace VM reports that an endpoint security (EDR) package installed. Filter on the name to leave it out.

At off, users also cannot rate Hearth's responses.`},rateChatsEnabled:{short:"Let users rate Hearth\u2019s responses in the Hearth tab and send that feedback to your collector.",long:"Each rating is sent as custom3p_reply_rated and names the user as other events do. What the user typed is sent whatever otlpContentCapture says."},otlpContentCapture:{short:"Content categories sent unredacted to your collector. userPrompts also sends Hearth\u2019s responses.",long:`- userPrompts: what users type, and Hearth's responses
- assistantResponses: Hearth's responses
- toolDetails: tool inputs, such as a web search query
- toolContent: tool outputs, such as page text
- rawApiBodies: request and response bodies

To send prompts without responses, leave out rawApiBodies. Then set OTEL_LOG_ASSISTANT_RESPONSES to 0 in the env block of the highest-priority Hearth Code managed settings, not a per-user Windows registry policy. Update all devices first: an older version still sends responses.

Without parentSettingsBehavior set to "merge" in those settings (https://hearth.com/docs/third-party/hearth-desktop/code#interaction-with-hearth-code%E2%80%99s-own-managed-settings), Hearth Code can drop Hearth Desktop's restrictions.

What users type in a rating is always sent.`},otlpTracesEnabled:{short:"Also export OpenTelemetry traces to your collector.",long:"Has no effect without otlpEndpoint. With it set, this key alone decides whether tasks and Code sessions export traces. Unset or false keeps traces off even if a user's or a project's Hearth Code settings, or managed settings, turn tracing on."},otlpAttrMaxChars:{short:"Maximum length, in characters, of captured content such as a raw API body. Unset: 61,440 in tasks and Code sessions.",long:`In tasks and Code sessions it applies to model responses, tool content and raw API bodies, not to user prompts.

A cut request body loses its newest messages. To capture whole bodies with rawApiBodies, set this just above your longest body, not at the maximum.

Keep your collector's request size limit at a few times your longest body. A collector refuses an export over its limit, and every event in that export is lost.

The Hearth add-in for Microsoft 365 uses 4,000 when unset, and counts values above 32,000 as 32,000.`},inferenceMaxTokensPerWindow:{short:"Caps each user\u2019s input and output tokens per window. Cached tokens do not count, so it does not cap your bill. Unset: no limit.",long:"Has no effect unless inferenceTokenWindowHours is also set. A user with two devices can have a separate count on each."},inferenceTokenWindowHours:{short:"Length of each token cap window, in hours. The count resets to zero when a window ends.",long:"Used with inferenceMaxTokensPerWindow. Each user's window starts the first time they use the app after their previous window ends. So 24 hours does not mean midnight to midnight."},coworkTabEnabled:{short:"Let Hearth work on longer tasks like research, analysis, and documents."},isHearthCodeForDesktopEnabled:{short:"Enable Code. Hearth writes and runs code."},disableDesktopLocalSessions:{short:"Turn off Code sessions that run on the device, WSL included, so Code offers only remote environments such as SSH.",long:`Set sshHostAllowlist too. While it allows no host, Code has nowhere to start a session. SSH to localhost counts as local. Other names for this device are blocked only by leaving them out of sshHostAllowlist.

Chats and tasks still run on the device. A running session ends at its next message or later, and cannot be resumed. Hearth Code started from a terminal ignores this key. Code routines set to run on the device are held while the key is set.

false does not undo a true in Hearth Code's managed setting of the same name. Where a bootstrap server or the Admin Console delivers configuration, set this key in it. That configuration replaces the MDM profile's value, even if it omits this key.`},sshHostAllowlist:{short:"Turns on SSH sessions for these hosts. Unset: off, unless the device\u2019s Hearth Code managed settings list hosts. * allows any host.",long:`The app forwards the session's inference credential (not an AWS profile's) to the SSH host, plus your collector endpoint and headers when otlpEndpoint is set.

- Entries: a hostname or a wildcard (*.corp.example.com also matches corp.example.com).
- Aliases: list the HostName from the user's ~/.ssh/config, not the alias. List jump hosts too.
- Removing a host: ends sessions and terminals on it within minutes.

This key does not limit network access. A host's own Hearth Code managed settings replace the app's rules, unless they set parentSettingsBehavior to "merge".`},sshConfigs:{short:"SSH connections offered to everyone in Code\u2019s environment menu. In Code, users can select them but not edit or remove them.",long:`Every connection is still checked against sshHostAllowlist. While that list allows no host, Code offers none of these.

For a connection from this list, the app does not first ask the user to confirm the host. SSH's own host-key checks still apply, so a first connection to a host missing from the user's known_hosts may ask the user or fail. Users can still add connections of their own.

While disableDesktopLocalSessions is on, new sessions default to the first SSH connection in the user's list, which can be one of these.`},iosSimulatorEnabled:{short:"Show the iOS Simulator in Code, on macOS 15 or later with Xcode. Hearth\u2019s simulator tools build and run apps outside Code\u2019s sandbox.",long:`allowedEgressHosts, allowedWorkspaceFolders and blockReadsOutsideWorkingDirectories do not limit these tools. Builds run the project's scripts. The simulator uses the Mac's network and can open home folder files.

Builds and launches ask. In Auto mode, the default unless autoModeEnabled is false, a safety check decides. Bypass never asks, nor do taps and typing once allowed. Screenshots and app debugging data go to your model provider.`},sshClientPath:{short:"Absolute path to the OpenSSH ssh program the app runs for SSH sessions. Unset: the first ssh on the user\u2019s PATH.",long:`The app never runs another ssh in its place. If the program is missing, SSH sessions fail. So deliver this key only to devices that have it. Where a bootstrap server or the Admin Console delivers configuration, set this key there too: the MDM profile's value alone has no effect.

It must be OpenSSH 7.6 or newer, and on Windows an .exe. Windows normally needs Microsoft OpenSSH 9.4 or newer. Without it, the built-in library connects if sshTransport is unset or auto. Under system-openssh, a Windows path may start with %LOCALAPPDATA%\\. Device management must set such a path as a plain string. Admin Console organizations cannot use one.

Choose a path that users cannot write to. Anyone who can replace the program can see SSH passwords and get around this key and sshHostAllowlist.`},sshTransport:{short:"How Code connects over SSH: with the OpenSSH ssh program on the device, or with the app\u2019s built-in SSH library. Unset: the app\u2019s default.",long:`With system-openssh, your OpenSSH client's own Kerberos, certificate and ssh_config support applies. See sshClientPath for which program runs.

- The program must be OpenSSH 7.6 or newer, and on Windows normally Win32-OpenSSH 9.4 or newer.
- If sshClientPath is unset and Windows has no usable client, the app uses its built-in library instead.

Unset or auto normally means OpenSSH. On Windows devices, a host already reached with the built-in library stays on it. For one engine on every host, set system-openssh or builtin.

A bootstrap server or the Admin Console that leaves this key out still overrides device management's value. So set it everywhere you manage settings.`},sshHostSandboxUnavailable:{short:"Choose whether sessions run without the sandbox or don\u2019t run. By default, they run with a warning.",long:`refuse stops new SSH sessions where the sandbox cannot start, and all on Windows hosts.

In an administrator\u2019s configuration, it applies unless allowedEgressHosts holds * and allowedWorkspaceFolders is unset. Unreadable values count as refuse.

It has no effect where a host\u2019s launcher locates Hearth Code. Where a host\u2019s managed settings replace yours, it applies only if settings there turn a sandbox on. For both, see the guide: host settings can require one, but also apply outside SSH sessions.

It does not protect against the host\u2019s account, repository settings, hooks, MCP servers, ! commands, or approved terminal commands.

If a server or the Admin Console delivers configuration, set it there, not in MDM.`},codeModeWithSandboxEnabled:{short:"Let people turn on Code Mode (experimental) in Code sessions that use the sandbox. Hearth\u2019s scripts then run outside the sandbox.",long:`If a web page or file misleads Hearth, a script could act with the user's full access and reach hosts outside allowedEgressHosts.

Hearth Code's managed settings, on the device or an SSH host, can require a sandbox too. In each file or profile that does, set allowCodeMode to true under sandbox.

Code Mode stays off if you set allowedWorkspaceFolders, limit built-in tools, or connect through a gateway, a proxy, or the Hearth API.`},remoteFileDownloads:{short:"Files users can download from an SSH host or WSL in Code. Unset: documents, images, small text; with no admin policy, all but blocked types.",long:`all can take files off a host in bulk where devices block ssh, with no app log. With no admin policy, unset means all, so set limited in a script-installed file.

none is not a security boundary: users can still open files.

In an MDM profile:

- Update all devices first: older versions can lose settings.
- If MDM sets your connection keys, set it beside them. On Windows and macOS, machine policy hides per-user policy.
- Alone or beside app-behavior keys, it wins over the console. Otherwise a server or console that omits it wins.
- Alone, this key marks the device as managed. WSL sessions need a machine-wide disableWslSessions of false. Shell commands can lose network until the user lists hosts in Setup. allowedEgressHosts here would replace the user's configuration.`},sshHostProgramsPreinstalled:{short:"On SSH hosts, run Hearth\u2019s helper, and Hearth Code unless a launcher locates it, only from a folder that you fill. Device management only.",long:`The app takes its helper, and Hearth Code unless a host's launcher locates it, only from root-owned /usr/libexec/hearth-desktop-ssh, and uploads neither. It refuses macOS, Windows and unprepared hosts. It does not stop code run as the user.

Hold updates until hosts have each release's programs, or devices cannot connect. In Windows machine policy, it hides all user policy. Turning it on or off interrupts work. If no device policy can be read, the app may still upload.`},chatTabEnabled:{short:"Enable Chat. Quick questions and drafting."},desktopHome:{short:"Unified Hearth: chats and tasks in one view. It replaces Allow Chat, Advanced file analysis, and Allow tasks.",long:`standard turns on Unified Hearth. off turns it off, which leaves only Code, or nothing where Code is off. isHearthCodeForDesktopEnabled still decides Code. Under standard, if you use chatSessionRetentionDays, set the task retention period as well: it covers new conversations that are tasks.

Unset: the app reads standard.

A non-empty value that the app does not recognize, such as Standard, is read as off.`},chatSessionRetentionDays:{short:"Delete chats, with their files, after this many days without activity. Unset: no deletion. Projects and memory stay.",long:`Applies only in third-party mode. Deletion can start soon after the app gets the period. Pinned sessions go too. Opening a session or a project counts as use.

It keeps, for example:

- sessions running or on screen
- chats and tasks of a project used in the period or with a scheduled task on (scheduled runs only with the project coordinator on)
- sessions under another computer login
- SSH and WSL Code sessions, unless a setting adds them
- unlisted background tasks
- a task's artifacts
- Hearth Code's prompt history, plans and shell snapshots

An unreadable value deletes nothing.

To exempt people, set all three periods to 3650 days in their configuration.`},coworkSessionRetentionDays:{short:"Delete tasks, with their uploads and outputs, after this many days without activity. Unset: no deletion. Projects and memory stay.",long:`Applies only in third-party mode. Deletion can start soon after the app gets the period. Pinned sessions go too. Opening a session or a project counts as use.

It keeps, for example:

- sessions running or on screen
- chats and tasks of a project used in the period or with a scheduled task on (scheduled runs only with the project coordinator on)
- sessions under another computer login
- SSH and WSL Code sessions, unless a setting adds them
- unlisted background tasks
- a task's artifacts
- Hearth Code's prompt history, plans and shell snapshots

An unreadable value deletes nothing.

To exempt people, set all three periods to 3650 days in their configuration.`},codeSessionRetentionDays:{short:"Delete Code sessions, conversation included, after this many idle days. Unset: no deletion. Uncommitted work in a chosen folder is kept.",long:`Applies only in third-party mode. Deletion can start soon after the app gets the period. Pinned sessions go too. Opening a session or a project counts as use.

It keeps, for example:

- sessions running or on screen
- chats and tasks of a project used in the period or with a scheduled task on (scheduled runs only with the project coordinator on)
- sessions under another computer login
- SSH and WSL Code sessions, unless a setting adds them
- unlisted background tasks
- a task's artifacts
- Hearth Code's prompt history, plans and shell snapshots

An unreadable value deletes nothing.

To exempt people, set all three periods to 3650 days in their configuration.`},codeSessionRetentionIncludeSshAndWsl:{short:"Permanently delete SSH and WSL Code sessions idle for the Code retention period plus 7 days. May end idle Hearth Code on SSH hosts.",long:`Needs codeSessionRetentionDays set.

- Expired sessions go at once. Host and WSL files stay, transcripts too. If the host has none, the conversation is gone.
- On a connected host, the app first ends idle Hearth Code, as far as it can tell, with work it cannot see.
- Known work (background commands, queued messages) or being unable to end it delays this, usually to the period plus 37 days. Then it is stopped or lost. Hearth Code may still run.`},isDesktopExtensionEnabled:{short:"Let Hearth Desktop load desktop extensions (.dxt and .mcpb files). Unset: off in a third-party deployment, on otherwise.",long:`In a third-party deployment, turning this on loads extensions that are already installed. Users cannot install new ones.

false also stops plugins' .mcpb bundles, your organization's own too. In a third-party deployment, leaving it unset does not stop them. Hooks still run, but cannot check actions through a stopped server. By default those actions go ahead.`},isDesktopExtensionDirectoryEnabled:{short:"The in-app catalogue of installable extensions. Hide to allow sideload only."},isDesktopExtensionSignatureRequired:{short:"Reject desktop extensions that are not signed by a trusted publisher.",long:"true stops every plugin's .mcpb bundle, signed ones too. Hooks still run, but cannot check actions through a stopped server. By default those actions go ahead."},disableAutoUpdates:{short:"Stop Hearth Desktop from fetching updates entirely (no time limit). You\u2019ll need to push new versions yourself.",long:`When you install a newer version while Hearth is open, the app shows a restart notice in the sidebar. To have Hearth restart by itself if nobody restarts it, use installedUpdateEnforcementEnabled.

On Windows the notice covers installs from the MSIX package, not the Microsoft Store version or the .exe installer. The switch to the newer version may end the tasks of other users signed in on that device.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},installedUpdateEnforcementEnabled:{short:"With auto-updates blocked, Hearth restarts itself to apply a newer version installed while it was open, and may stay closed.",long:`installedUpdateEnforcementHours sets the wait.

- Unset: off in third-party deployments. Elsewhere it follows Meridian's rollout, and false keeps it off.
- macOS: outside third-party deployments, if the keychain is locked and the device is locked or idle, Hearth closes instead of restarting.
- Windows: Hearth may not reopen, and other signed-in users' tasks may end.
- If it stays closed, scheduled tasks and background work stop until a user opens it.`},installedUpdateEnforcementHours:{short:"Hours before Hearth restarts for a newer version installed while it was open. Unset: 72 hours, then when idle. A number skips the idle wait.",long:`Applies only while disableAutoUpdates is on and the restart is on (see installedUpdateEnforcementEnabled).

- Only time with the app open and the device awake counts.
- Idle means 10 minutes without input. Where the system reports no idle time (some Wayland sessions), an unset key never restarts: set a number.
- The restart waits while Hearth is mid-task on the device.
- On macOS with no number set, it also waits up to 72 hours while the keychain is locked.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},autoUpdaterEnforcementHours:{short:"Hours before a downloaded update force-installs. Only applies when auto-updates are enabled. Blank = 72-hour default.",long:`- Unset: after 72 hours the app restarts once the device is idle for 10 minutes. On macOS it also waits up to 72 hours while the keychain is locked.
- Any number, even 72: the app restarts when time is up, even if the user is active.

Both wait while Hearth is mid-task on the device or the update server doesn't answer. On macOS, outside third-party deployments, if the keychain is still locked and the device is locked or idle, Hearth closes instead of restarting.

An update usually installs sooner, after 10 minutes with no window in use or task running.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},autoUpdaterIdleRestartHours:{short:"Hours after download that a Hearth window in front can hold back an update on an idle device. Unset: until the update force-installs.",long:`- Idle means 10 minutes without input, even if someone reads or presents.
- A notification comes a minute before the restart. Input, device tasks, and unsaved work postpone it.
- 1 means once idle, and 8 means after about 7 hours.
- A number above autoUpdaterEnforcementHours has no effect.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},updateViaUpdatesHost:{short:"Read the update feed from releases.hearth.com so api.meridian.com can stay blocked.",long:`The installer still downloads from downloads.hearth.ai, so keep that host open.

If an MDM profile sets bootstrapUrl to a config.hearth.com URL and leaves bootstrapEnabled on, the app reads the feed from releases.hearth.com whatever this key says. Turn this key on anyway: an older version reads the feed there only when the key is on.`},releaseChannel:{short:"On Stable, devices take each release as it rolls out. On Staggered, they update less often, usually a week or more behind. Unset: Stable.",long:`staggered usually updates on Thursdays and is typically 7 to 14 days behind stable.

- Devices on staggered get features and fixes, security fixes included, later than devices on stable.
- Write the value in lowercase. A value that cannot be read, such as Stable, is read as staggered.
- Users who sign in to Hearth.ai follow stable, unless their organization manages Hearth Desktop from the Admin Console.
- No effect on Linux or Microsoft Store installs.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},disableFeatureDiscovery:{short:"Hide unprompted feature announcements: the \u201CWhat\u2019s new\u201D nudge after an update and new-feature tips. Users can still open release notes.",long:"In Hearth Desktop, this also skips the first-start question about a new user's role, and the guided setup of plugins and connectors that follows it. Users can still start the guided setup with /setup-hearth."},bootstrapEnabled:{short:"Fetch and apply settings from the bootstrap config URL at launch. Turn off to keep the URL saved but skip the fetch."},bootstrapUrl:{short:"HTTPS endpoint that returns a per-user JSON config overlay. Values from the response override local settings and become read-only."},bootstrapOidc:{short:"Your organization\u2019s OpenID Connect identity provider. The user\u2019s token from a browser sign-in is sent as Bearer to the bootstrap server.",long:`When unset, the bootstrap sign-in uses a device code on the bootstrap server's own origin.

In an MDM profile, write this key as one JSON string. Separate values such as bootstrapOidc.clientId do not work: the app silently uses the device-code sign-in instead.`},bootstrapHeaders:{short:"HTTP headers sent on every bootstrap config fetch. Use this instead of embedding user:pass@ in the URL.",long:`If bootstrapOidc is unset, the app treats these headers as sufficient authentication and requires no per-user sign-in for the bootstrap fetch.

These headers, and those of bootstrapHeadersHelper, also go to a plugin marketplace on this server's own origin, if its allowedPluginMarketplaces entry sets credentialKind: "inferenceCredential".

Header values are masked in diagnostics and telemetry.`},bootstrapHeadersHelper:{short:"Absolute path to an executable that prints a JSON object of bootstrap request headers. Merged over the static headers; the helper wins.",long:`Example output: {"Authorization": "Bearer \u2026"}. The app runs the helper script with no arguments and reuses its output for a few minutes.

If bootstrapOidc is unset, the app treats these headers as sufficient authentication and requires no per-user sign-in for the bootstrap fetch. If a per-user sign-in also runs, its token takes priority for the Authorization header.`},trustBootstrapDelivery:{short:"Skip the consent prompt for what the bootstrap server delivers. Unset: skipped only if machine-wide device management set its URL.",long:`The prompt covers settings such as sign-in addresses, inference endpoints, helper scripts, and connectors.

If a machine-wide device management profile sets bootstrapUrl, users are asked only if this key is false.`},relaunchEnforcementHours:{short:"Hours users can keep working after a configuration change that needs a restart. 0: restart required at once. Unset: 24 hours.",long:`When the time is up, a restart dialog blocks the app. The app then restarts by itself after 2 minutes with no activity and no running task.

When an MDM profile that sets more than app-behavior keys first reaches a running app, the restart dialog can show with no countdown.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},configRecheckIntervalMinutes:{short:"Minutes between the running app\u2019s checks for a changed managed configuration. Blank = 10 minutes.",long:`A change that needs a restart starts the relaunchEnforcementHours countdown.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},disableLocalConfigCache:{short:"Between launches, keep on disk only your organization ID and restrictions, not its name or anything you have allowed.",long:`While this is on, the app's crash reporting does not start on these devices. Error stack traces and performance timings still leave these devices unless disableEssentialTelemetry is on.

An earlier copy is cut down at the next launch that reaches the Admin Console.

Only the Admin Console can set this key. A value from an MDM profile or a bootstrap server is ignored.`},modelDiscoveryEnabled:{short:"Auto-populate the model picker from the provider at launch.",long:`Turn this off if your network cannot reach your inference provider's model-list endpoint.

- Off: inferenceModels is required and must use full model IDs. Tier aliases such as sonnet need discovery.
- Unset: on. With a gateway or the Hearth API, also on AWS or Meridian Cloud, the app skips discovery when inferenceModels is set without tier aliases.`},modelPrefer1mContext:{short:"Every model that offers 1M context shows only its 1M option in the model picker.",long:"A listed model offers 1M when its inferenceModels entry sets supports1m. Without a list, a model offers 1M when your gateway's model list marks it."},inferenceModels:{short:"Models to show in the picker. They replace any that the app discovers. First entry is the default.",long:`Each entry is a model ID or an object:
[
  {"name": "hearth-sonnet-5",
   "supports1m": true},
  "hearth-opus-4-8"
]
Use your provider's exact model ID:

- Vertex: the publisher ID (hearth-sonnet-5).
- Mesa: the inference-profile ID (us.meridian.hearth-sonnet-5).
- Foundry: the deployment name.
- Gateway: the ID its /v1/models endpoint returns.

Until its built-in check ends, Auto mode on a gateway needs hearth-sonnet-5 here, or an Summit or older Crest entry tagged by tier.`},deniedModels:{short:"Models that are off in Hearth Desktop, even if your model list has them. All others stay available, including new ones.",long:`- opus, sonnet, haiku, or fable: that whole family.
- hearth-opus-5-5: that version, with any date or provider prefix.
- hearth-opus-5: every 5.x version.
- Any other text: the model or deployment with exactly that name.

A deployment with a name of its own also goes by its behavesAs.

Not covered: the Microsoft 365 add-in, Hearth Code in a terminal, and sub-agents where an SSH host starts Hearth Code through its own launcher.`},defaultModelEffort:{short:"Effort level the default model (the first listed model) starts at, instead of Meridian\u2019s recommended level.",long:`- A user's own effort choice for that model still applies, unless alwaysStartWithDefaultModel is on.
- A level that the model does not offer becomes the nearest lower level, or its lowest if none is lower.
- In Code, the HEARTH_CODE_EFFORT_LEVEL environment variable or effortLevel in Hearth Code's settings takes priority.

Without inferenceModels, the default model is the first one in the picker.`},alwaysStartWithDefaultModel:{short:"Each new conversation or task starts on the default model and effort, not the user\u2019s last choice. Users can then change both."},inferenceModelPricingEnabled:{short:"Show an estimated cost on the Usage page, at Meridian list price unless you set a multiplier or per-model rates.",long:`The estimate is in USD. inferenceModelPricingMultiplier and inferenceModelPricing adjust it, and are ignored while this is off.

Model IDs that cannot be matched to a Hearth model, such as an opaque gateway alias, are left out until inferenceModelPricing gives them a rate.

A modelPricing in Hearth Code's managed settings takes priority over all three keys.`},inferenceModelPricingMultiplier:{short:"Scales every estimated cost (0.85 = 85% of the price); between 0 and 1."},inferenceModelPricing:{short:"Per-model rates replacing Meridian list price in the Usage page\u2019s estimate."},modelCatalogEnabled:{short:"Fetch Meridian\u2019s model catalog for model picker names, descriptions and effort options. When off, the app uses only its bundled copy.",long:`On unless set to false. The app fetches Meridian's signed catalog from downloads.hearth.ai, or from modelCatalogUrl if that is set. The catalog never changes which models are offered. On the Hearth API, also on AWS or Meridian Cloud, without inferenceModels, it names the default model (the bundled copy does when off).

When off, the app makes no catalog request. A newer model may then show no effort options until the app is updated.`},modelCatalogUrl:{short:"Get the model catalog from a mirror inside your network instead of downloads.hearth.ai.",long:`Mirror two Meridian files unchanged: https://downloads.hearth.ai/model-catalog/v1/catalog.json and its signature file. The app looks for the signature at this URL with .raw-sig.json added to the path.

- The app refuses an edited or re-signed copy and keeps its last good one.
- Use https://. The app does not follow redirects.
- An invalid value turns the catalog fetch off. The app does not fall back to downloads.hearth.ai.`},orgPluginSettings:{short:"Locks tool permissions on the MCP servers that plugins provide.",long:`- If a managedMcpServers entry is for the same server (same URL, otherwise same name), the entry here is ignored. Put the locks in that entry's toolPolicy. On an operating system where that local (stdio) entry has no command, the entry here applies.
- Update all devices first: an older version ignores this list and enforces no locks.
- Hearth Code managed settings usually win without parentSettingsBehavior: merge.`},allowedPluginMarketplaces:{short:"Git repositories or hosted marketplace.json files shown as plugin marketplaces on Hearth Desktop\u2019s Plugins page."},userPluginMarketplacesEnabled:{short:"Let users add plugin marketplaces. When off, the app hides the ones your organization did not add and normally does not load their plugins.",long:`Turning it back on restores those marketplaces. Off normally also stops plugins in skills folders, with their hooks and servers, and /plugin-authoring.

- It does not limit Hearth Code in a terminal.
- Hearth Code managed settings usually win without parentSettingsBehavior: merge. Restrict marketplaces there too.

Applies only while the app runs in third-party mode. A user who chooses Hearth.ai at sign-in can leave that mode. To prevent that, see deploymentMode.`},userPluginUploadsEnabled:{short:"Allow users to add their own plugins. When off, the app hides every option for adding one and refuses uploads.",long:`Plugins that are already installed, or placed on disk outside the app, are not removed or blocked.

Applies only while the app runs in third-party mode. A user who chooses Hearth.ai at sign-in can leave that mode. To prevent that, see deploymentMode.`},deploymentOrganizationUuid:{short:"A UUID you generate. Tags telemetry so Meridian support can find your events, and users\u2019 local data is stored under it. Not used for auth.",long:`If unset, the app uses the organization of your Meridian sign-in, where the connection has one. Otherwise, local data is stored under a placeholder UUID shared with other unconfigured deployments. Telemetry is then tagged with a value the app derives from your connection settings, or with that placeholder.

Changing this value leaves data behind. Sessions, skills and plugins stored under the previous value do not move to the new one.`},disableEssentialTelemetry:{short:"Crash, error, and performance reports to Meridian.",long:`Reports include error messages and stack traces, the process that crashed, startup failure reasons, performance timings, and version/OS metadata. Turning this on also stops Hearth Code's error reports. Reports carry a random install ID and an organization ID, which the app picks if you set none (see deploymentOrganizationUuid).

Reports can also include:

- a summary of your settings
- the host names of addresses you configured
- text you set for display
- a one-way digest of a session ID

The app sends no memory dumps. With this on, it only logs crashes.`},disableNonessentialTelemetry:{short:"Product-usage analytics (no message content).",long:`The product-usage analytics come from the app and from Hearth Code. Turning this on also stops Hearth Code's error reports, its plugin auto-updates unless its settings allow them, and other nonessential requests to Meridian.

Applies only while the app runs in third-party mode. A user who chooses Hearth.ai at sign-in can leave that mode. To prevent that, see deploymentMode.`},disableNonessentialServices:{short:"Connector and site icons, hosted previews, MCP Apps widgets, Linux spellcheck, and GitLab and Gerrit status. Blocked widgets show an error.",long:`With this on:

- Artifacts still render locally, without online videos.
- Excel files in the Code tab preview only through Hearth\u2019s workspace (the local VM).
- Spellcheck underlines are off on Linux.
- The Code tab\u2019s pull request bar stops updating or adding GitLab merge requests and Gerrit changes. GitHub pull requests still show. Hearth Code may still check GitLab or Gerrit unless Block nonessential telemetry is on.

Windows still downloads a dictionary for a language it cannot check natively.`},managedMcpServers:{short:"Org-pushed MCP servers: remote (HTTP/SSE) or local (stdio command).",long:`toolPolicy, by tool name:

- allow: pre-approves the tool, except in Code. GitHub tools that cannot be undone and Microsoft 365 tools that send or schedule need an exact name set in MDM or the Admin Console. Auto mode's safety check still applies.
- ask: every call needs approval. After two hours, a scheduled task in the Hearth tab skips unapproved calls.
- blocked: removes the tool.

A name can use *, like read_*. In third-party mode, an exact name takes priority on servers the app connects to, except over a blocked name like delete_*. Otherwise the strictest applies. To block by default, use "*": "blocked" plus exact allow names.`},mcpPersistentAlwaysAllowEnabled:{short:"Offer the persistent \u201CAlways allow\u201D approval options for MCP tools. Disable to keep tool approvals per-call or session-scoped only.",long:`When off, saved approvals in the Hearth tab stop applying, and read-only tools of known connectors ask. Scheduled tasks reuse none, unless mcpScheduledTaskApprovalLifetimeDays is 1 or more. Live artifacts ask at each call, unless you provide the server and allow the tool. In the built-in browser, Hearth opens a saved private-network site unasked, but asks to read or act there.

In Code, hooks and user or project allow rules still apply.`},mcpWriteToolsAlwaysAllowEnabled:{short:"Let people choose \u201CAlways allow\u201D for MCP tools that are not marked read-only.",long:`When off, approvals that people have saved for these tools stop applying. People can still allow a tool for one task, and scheduled tasks keep their approvals.

While mcpPersistentAlwaysAllowEnabled is off, this setting does nothing.`},mcpScheduledTaskApprovalLifetimeDays:{short:"Days a scheduled task reuses a persistent MCP tool approval before asking again. 0 is off. Unset: no limit (folder deletes: 30 days).",long:`- If mcpPersistentAlwaysAllowEnabled is off, a limit of 1 or more brings the persistent option back for scheduled tasks only.
- In Code, any allow rule in a user's or a project's Hearth Code settings keeps allowing the tool, even at 0, until it is removed. Earlier approvals were usually saved as such rules.
- If the bootstrap server sets this key, scheduled tasks ask again after each app start until the app has fetched the configuration.`},mcpAppWidgetsEnabled:{short:"Lets Hearth answer with images, or with a chart, quiz, itinerary, or other card.",long:`On the computer, connectors\u2019 widgets (MCP Apps) show whether this is on or off. Hearth finds images where web search uses Brave.

If you record Hearth\u2019s responses with OpenTelemetry, the cards are missing from them.`},mcpFileUploadsEnabled:{short:"Lets Hearth send a session\u2019s files to managed MCP servers that accept uploads.",long:"This covers http entries of managedMcpServers. Files go only to the server's host, or one that allowedEgressHosts names with no wildcard. Recent versions ask before Hearth's first file to each server. Then tool policy and permission mode decide. Local Code sessions ask about files outside their folders, except in Bypass permissions. To stop people saving Hearth's files to Meridian Drive, block *create_file. Risk: Servers can keep files."},mcpFileDownloadsEnabled:{short:"Saves the files that tools of managed MCP servers return, so that Hearth and the user can open them.",long:"This covers the http entries of managedMcpServers. Files come only from the server's host, or one that sessions may reach (allowedEgressHosts). Risk: Hearth reads files that the server chose, and a hostile server can hide instructions in them. Recent versions ask before the first file from each server. Then tool policy and permission mode decide. A file inside a tool's answer, as from Meridian Drive or Microsoft 365, is saved at any value."},isLocalDevMcpEnabled:{short:"Lets users run local (stdio) MCP servers added in Developer settings. Off also stops most plugins\u2019 local MCP servers.",long:`On third-party installs, false covers plugins' .mcpb bundles and marketplace plugins, yours too. In Code, users' and projects' local servers stop too. Other org-plugins servers still start.

Hooks and language servers still run. By default, what hooks check through a stopped server goes ahead.

An MDM profile's false limits local managedMcpServers entries to its own.

Hearth Code managed settings usually win without parentSettingsBehavior: merge.`},allowedPluginMcpServers:{short:"Remote MCP servers that user-installed and marketplace plugins can connect, as URL patterns. Empty list: none. Unset: no limit.",long:`- Entries: {"serverUrl": "https://*.example.com/*"} only.
- Once set: no entry allows a plugin's local (stdio) server, and Hearth Code connects no server a user or project configures. Actions a hook checks through any of these go ahead by default.
- policy-only: a managedMcpServers entry with that transport does not allow its server. List its URL here too.

Hearth Code managed settings usually win without parentSettingsBehavior: merge.`},deniedPluginMcpServers:{short:"URL patterns of remote MCP servers that plugins cannot connect, even if the Allowed plugin MCP servers list allows them.",long:`An entry matches an address, not a server. The same server under another host name or IP, or behind a plugin's local server, is not matched. To keep plugin servers out at any address, set allowedPluginMcpServers.

- Entries: {"serverUrl": "https://*.example.com/*"}. This example does not match http://, wss:// or example.com itself. A pattern with no scheme matches nothing.
- Not affected: managedMcpServers and servers from the device's org-plugins directory.
- Other forms, such as serverName, are reported and block all remote plugin servers.

Hearth Code managed settings usually win without parentSettingsBehavior: merge.`},mcpToolTimeoutSec:{short:"Per-call timeout for MCP tool calls, in seconds. Unset: 180 in the Hearth tab.",long:`- Unset: the Hearth tab uses 180 seconds, and the app sets none in Code. On the device, forms, approvals, and transfers for managedMcpServers do not count, up to an hour a call. Calls to user-added local servers also end after 30 minutes without progress.
- Set: applies in Code too.
- One server: toolTimeoutSec on its managedMcpServers entry replaces this value.
- Shell tool in the Hearth tab: up to 600 seconds, or this value if lower.`},disabledBuiltinTools:{short:"Built-in tools, or rules such as Read(//etc/**), blocked for Hearth. Shell commands do not fully follow file-path rules.",long:`A tool name (https://code.hearth.com/docs/en/tools-reference) or permission rule (https://code.hearth.com/docs/en/permissions#permission-rule-syntax). Start full paths with //. A relative rule covers only a Code project folder. Bash(\u2026) rules apply only in Code, not to PowerShell. Command rules aren't a security boundary.

mcp__visualize__show_widget draws charts. mcp__memory is memory outside Code.

The list doesn't stop all plugin code or hooks. A hook's connector call is stopped only in Code.

Only Code's sandbox (allowedWorkspaceFolders) hides a denied folder from its shell: deny the full path.`},disableBundledSkills:{short:"Disables Hearth Code\u2019s bundled skills and workflows (deep-research and similar). Use where WebFetch/WebSearch aren\u2019t available."},skillCreationEnabled:{short:"Let users create and upload their own skills, and let Hearth save skills. Skill files added outside the app are not blocked.",long:"Skills already on the device stay usable. Plugins from your organization and bundled skills are not affected. To turn off bundled skills, use disableBundledSkills."},skillScanningEnabled:{short:"Run a security scan on each skill or plugin a user creates or uploads before it can be used. Any that fail the security scan are blocked.",long:`How well the scan catches unsafe skills and plugins depends on your model. One judged possibly unsafe becomes usable with a caution. Scan tokens count toward the user's usage and token limit.

The app does not scan:
- plugins from marketplaces
- anything saved before you turn this on
- files changed any other way, such as by a Code session
- skills in .hearth/skills folders
- files named as PDFs, Office files, databases, lock files, or most media types
- most programs and archives, and files such as .docm, which bring a caution

With otlpEndpoint set and otlpDesktopLogLevel not off, your collector gets one record for each finished scan. It holds the name, a scan id, the verdict and the model's summary, which may quote the files.`},scheduledTasksEnabled:{short:"Allow scheduled tasks. When off, scheduled tasks stop running, and neither users nor Hearth can create new ones.",long:"Existing tasks are kept, not deleted, and run again when this is turned back on. While off, sessions also start without Hearth Code's own scheduling tools, such as the /loop command."},projectsEnabled:{short:"Let users group chats and tasks into projects. When off, projects are hidden, not deleted.",long:`Turning this off only hides projects. Their tasks and chats stay in the list, ungrouped. Their data stays where it is. Projects come back when you turn it on again.

A task that is still open in a project keeps working. On the user's own computer, the chat that starts a project's tasks takes no messages. A scheduled task set up in a project keeps running in it. To stop it, turn off scheduledTasksEnabled, which stops all scheduled tasks.`},projectCoordinatorEnabled:{short:"Let Hearth coordinate your organization\u2019s projects, working across threads, files, and repositories.",long:`projectsEnabled must be on too.

If autoModeEnabled is true, project chats and their threads normally run in Auto mode. A user can pick another mode on the chat's own page.

When you turn this off, people keep their projects and tasks. They can still read their project chats, but cannot send messages in them. Scheduled tasks keep running. To stop them, turn off scheduledTasksEnabled.`},incognitoChatsEnabled:{short:"Let users start incognito chats, which stay out of their history, memory, and search.",long:`Off unless set to true.

Your model provider gets what any chat sends. Your telemetry collector gets nothing of incognito chats. A chat on the user\u2019s computer leaves you no record. It is deleted when Hearth quits or restarts (after a crash, when that user starts it again), or after 30 unused days (chatSessionRetentionDays if set).

Turning this off stops new ones. Existing ones are still deleted.`},keepAwakeEnabled:{short:"Let Hearth keep the device awake. When off, Hearth never prevents sleep and hides its keep-awake switches."},locationMetadataEnabled:{short:"Allow Hearth to use coarse location metadata (time zone) to improve product experiences. When off, users can\u2019t turn it on.",long:`On unless false. While it is on, each user can turn it off for themselves in Settings \u2192 Privacy. Hearth is given no city or region in either case.

When off, Hearth isn\u2019t told the user\u2019s time zone. A task or Code session on the user\u2019s computer still goes by that computer\u2019s clock.`},managedProjects:{short:"Ready-made projects. Each user gets their own copy.",long:`Hearth gets a project's instructions in each task in it. Users can change, archive, or delete their copy. Your later changes reach only the copies that users haven't changed. When you remove a project here, users keep their copy.

In Ask your org, Hearth answers questions about your organization from the connectors that the user has on, as in hearth.ai's project of that name.`},strictPluginOnlyCustomization:{short:"Set to \u201Cmcp\u201D to stop the MCP servers that users and repositories add to Hearth Code. Plugins\u2019 servers still run.",long:`Only ["mcp"] has an effect: Hearth Code connects no server from a repository's .mcp.json or sub-agent files, or from a user's Hearth Code files. Servers that users add in this app still connect.

A server in managedMcpServers does the same until January 6, 2027, at the earliest. Before then, update all devices to a version with this key, then set it.

Hearth Code managed settings usually win without parentSettingsBehavior: merge.`},developerModeEnabled:{short:"Let users turn on Developer Mode. When off, the app\u2019s developer tools and the option to install an unpacked extension are unavailable.",long:"Unpacked extensions that are already installed keep working. An extension folder that someone copies into the app's extensions folder is not blocked. Packaged (.mcpb) extensions follow isDesktopExtensionEnabled, not this key."},quickEntryDefaultShortcut:{short:"Set the shortcut that opens Quick Entry, such as Ctrl+Alt+K, for users who haven\u2019t set their own in Settings. Use \u201Coff\u201D for no shortcut.",long:`Unset keeps the built-in shortcut: double-tap Option on macOS, Ctrl+Alt+Space elsewhere.

- Combination: pair Ctrl, Cmd or Super with Alt or Shift, plus one key other than Insert, Capslock or F5. Names are case-sensitive.
- off: the string, not false.
- double-tap-option: macOS only.

Hearth ignores a value that it does not accept, as if unset. Other apps do not receive the shortcut while Hearth runs, so choose one that users do not need elsewhere.`},quickEntryScreenshotsEnabled:{short:"Let users screenshot their screen or other apps\u2019 windows in Quick Entry on macOS. When off, it never asks for Screen Recording access.",long:`When off, another app's window that a user mentions with @ in a chat also comes without its picture.

Not covered: screenshots that users take with the operating system's own tools and paste in, and pictures that Hearth takes of its own content. A local MCP server or desktop extension can still capture the screen (isLocalDevMcpEnabled, isDesktopExtensionEnabled).`},quickEntryFileSharingEnabled:{short:"Let users attach the file open in another app\u2019s window in Quick Entry on macOS. When off, it never asks for Accessibility access.",long:"Off applies even where the Accessibility permission is already granted. Another app's window that a user mentions with @ in a chat then also comes without its file. Not covered: Hearth's other uses of that permission, and files that users attach themselves."},builtinToolPolicy:{short:"Approval per tool or rule such as Bash(curl *). \u201CAlways ask\u201D: each matching call needs user approval. To block, use Disabled built-in tools.",long:`Entries use the tool names, rules, and limits of disabledBuiltinTools.

ask also turns off users' saved \u201Calways allow\u201D choices for that tool. After two hours, a scheduled task in the Hearth tab skips unapproved calls.

With ask on Write and Edit alone, Hearth's shell commands can change files without a prompt, so set Bash to ask.

Rules such as Bash(curl *): Hearth Code managed settings usually win without parentSettingsBehavior: merge. A tool name like Bash still applies. Update all devices first: older versions drop these rules, so the tool runs without a prompt.`},autoModeEnabled:{short:"Offer Auto mode, where Hearth decides which actions need approval. Unset: in Code only. True adds the Hearth tab.",long:`Unless false, new Code sessions normally start in Auto mode.

To check risky actions, Auto mode sends session details, such as folder paths and a user name, to your provider. A gateway must forward the check and its result (https://hearth.com/docs/third-party/hearth-desktop/gateway#auto-mode-checks).

Once the built-in check ends, where Auto mode is allowed, other modes can send those details too, for browser actions. In Auto mode, if a needed check then gets no result, Code asks the user or refuses the action. The Hearth tab and scheduled tasks refuse. Even if false, your provider checks that tab's Manual shell commands, except on older Mesa models and gateways with server-side checks off.

Until then, the built-in check steps in. Your gateway must accept its model, by default hearth-sonnet-5.`},autoModeClassifierModel:{short:"The model that Hearth Code\u2019s built-in safety check uses until Meridian ends that check. If unset, Hearth Code chooses the model.",long:`Once the built-in safety check ends, up-to-date versions of the app don't use this model to review actions. Remove this setting then, once everyone has updated.

Use your provider's ID for an Meridian model. If you set inferenceModels, list it there and in any group's model list. If your provider refuses it, the check blocks every action it reviews.

Don't use Hearth Summit 5, Crest 5.5 or Summit 5.5: their IDs are ignored. Weaker models may allow what the default would block.`},autoModeRules:{short:"Tell Auto mode what your organization trusts, and add rules for what it blocks and allows.",long:`Written as the value of autoMode (https://code.hearth.com/docs/en/auto-mode-config) in Hearth Code's settings, in at most 16,384 characters.

- $defaults: start each list with it to keep the built-in rules. A list without it can replace them.
- Other lists: these rules join the app's own, the user's, and those in the device's Hearth Code managed settings. An allow line can overrule a soft_deny line, but never a hard_deny line.
- Not a boundary: a model applies these rules. To block a tool for certain, use disabledBuiltinTools.
- A malformed value, such as an unknown member, turns Auto mode off on the user's device until you correct it.`},disableBypassPermissionsMode:{short:"Remove the bypass permissions mode from Code sessions and tasks, so Hearth always follows the permission policy. Off by default."},skipApprovalsEnabled:{short:"Let Hearth work in tasks without asking for approval. This can put organizational data at risk. Off by default.",long:`In this mode, Hearth uses tools, edits files, fetches web pages, and uses Hearth in Chrome in tasks without asking.

Blocked tools stay blocked, and tools that you set to ask still ask. disableBypassPermissionsMode, or a ban on bypass mode in Hearth Code's managed settings, turns this off. To end it in open tasks, write false. Code sessions do not use this key.`},toolSearchEnabled:{short:"Load MCP tool definitions only when Hearth needs them, which saves context (tool search). Unset: on for most gateways.",long:`On a gateway, and on Foundry with no base URL, it is on unless set to false. It is also on for Meridian Cloud, Mesa, and Mesa Mantle with a base URL at Amazon\u2019s or Meridian\u2019s own host. With any other base URL on those three or Foundry, it is off unless set to true. With a base URL, and on Foundry, it also switches Hearth Code\u2019s other betas.

Hearth sends a beta: advanced-tool-use-2025-11-20 on Foundry, and tool-search-tool-2025-10-19 elsewhere. If that is refused with HTTP 400 or 422, Hearth retries without tool search.

On the Hearth API, and on those three with no base URL, this key has no effect. PrivateLink and Private Service Connect names count as Amazon\u2019s or Meridian\u2019s.`},skipWebFetchPreflight:{short:"Skip Hearth Code\u2019s WebFetch domain lookup against api.meridian.com in Code sessions. Off by default; turn on when that host is blocked.",long:`Before fetching a page, Hearth Code's WebFetch tool asks api.meridian.com whether the domain is on Meridian's content blocklist.

- Off: where the host is reachable, every fetched hostname is sent to Meridian. Where it is blocked, every WebFetch in Code sessions fails.
- On: Code sessions fetch without the lookup and never contact that host for it.

Where disabledBuiltinTools lists the tool name WebFetch, no lookup is made, whatever this key says.`},allowedWorkspaceFolders:{short:"Folders that Hearth can use. Code\u2019s shell commands are only partly limited. Unset: all folders.",long:`Hearth can read and write in each listed folder unless its mode is ro. An empty list allows none.

- Paths: ~ and these expand per user: %OneDrive%, %OneDriveCommercial%, %OneDriveConsumer%, %APPDATA%, %LOCALAPPDATA%, %USERNAME%, %XDG_DOCUMENTS_DIR%. Any other variable, or an unset one, adds no folder.
- Code shell commands: this key turns on Hearth Code's sandbox on macOS, and on Linux and WSL2 where bubblewrap and socat work. There, most writes outside the list are refused, and most reads are not. Elsewhere, Windows included, only file tools follow the list. Hearth Code managed settings usually win without parentSettingsBehavior: merge.

Do not list a home folder: it holds SSH keys and shell start-up files.`},blockReadsOutsideWorkingDirectories:{short:"Keep Hearth\u2019s file tools from reading outside a Code session\u2019s working directories. Shell commands are only partly limited.",long:`- File tools refuse most reads outside the session folder and any allowedWorkspaceFolders, in every mode.
- Shell commands: where Hearth Code's sandbox runs (see allowedWorkspaceFolders), most reads in user folders are refused. Elsewhere, Hearth Code asks if it spots such a read, unless Auto mode's check runs on Meridian's API and decides. Hearth Code cannot see what a script or program reads.
- Users can re-open folders, even home, in their Hearth Code settings.

Git configuration stays readable and can hold credentials.

Hearth Code managed settings usually win without parentSettingsBehavior: merge.`},disableWslSessions:{short:"Block Code sessions inside WSL, where Windows endpoint policy does not reach. MDM profile only. Unset: blocked on managed devices.",long:`MDM profile only. Only a machine-wide false (HKLM) allows WSL sessions on a device with any managed configuration.

Under allowedWorkspaceFolders, a WSL session needs bubblewrap and socat in the distro, and its shell commands can read the Windows drives under /mnt. Hearth Code's server-managed settings, among others, can remove its sandbox and blockReadsOutsideWorkingDirectories: see the Path help of allowedWorkspaceFolders.`},hearthCodeProcessWrapperEnabled:{short:"Start Hearth Code through the launcher named in Hearth Code\u2019s managed settings (processWrapper).",long:`The launcher comes from the device's managed settings, not server-managed settings. SSH to Linux or macOS uses the host's managed-settings files.

- Credentials: have the launcher supply a credential, such as MERIDIAN_AUTH_TOKEN, and have it keep MERIDIAN_BASE_URL or set your gateway's. Otherwise replies can fail.
- Not used: for sessions on a Windows device or in WSL, tasks, connection tests, or title generation.

To keep users from changing this key, set it in your MDM profile and on any bootstrap server named there. A profile with more than app-behavior keys also needs disableDeploymentModeChooser.`},relocateUncUserData:{short:"Store app data in local AppData on Windows devices whose Roaming AppData is on a network share, where tasks cannot run.",long:"The new local folder starts empty, so users sign in again and re-enter their settings and MCP servers. Nothing is deleted from the share, and removing the key returns the app to it with its previous contents."},coworkEgressAllowedHosts:{short:"Hosts for chats, tasks and Code\u2019s sandbox. Empty: none. Unset: usually none. A plugin\u2019s command-line tools can still reach hosts it lists.",long:`Not covered: web search, models, MCP servers, and EDR.

- Entries: a host, a wildcard (*.corp.com, subdomains only), $packageManagers or * for all.
- Limited: {"host": "*", "tools": ["WebFetch"]} opens public pages to web fetch. With no plain entry, the rest is unset unless you add none.invalid. Older apps and terminal Hearth Code see it empty or unset.
- Built-in browser: limited by an empty list or any plain entry but *.
- Charts: listed library sites.
- Connectors\u2019 apps: listed sites.
- Code: any list but * locks the shell sandbox on. Unset too, unless only a local file sets up the app and blockReadsOutsideWorkingDirectories is off. Hearth Code managed settings usually win without parentSettingsBehavior: merge.`},egressProxyUrl:{short:"Send the app\u2019s and the agent\u2019s traffic through this HTTP proxy instead of the operating system\u2019s proxy settings.",long:`This sets a route. It is not a network access control. If the proxy is unreachable, requests fail instead of connecting directly.

Not proxied: the workspace VM on Linux, EDR sensors, credential and header helper scripts, update downloads, the OS identity broker and the system browser.

SOCKS proxies and embedded credentials (user:pass@) are rejected.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},egressProxyPacUrl:{short:"URL of a PAC file that decides the proxy per request. Wins over the proxy server URL when both are set.",long:`If the PAC file can't be fetched, the app goes direct. On macOS and Windows, Hearth's VM gets a copy at each start. If that fails, it goes direct until the next. If that's unacceptable, block direct connections.

For your inference endpoint, return HTTP PROXY host:port. DIRECT or only SOCKS means none. If DIRECT follows a down proxy, new Code sessions skip it fully until it's back. They can skip it per DIRECT host: plugin marketplaces, api., codeload., uploads., gist.github.com. github.com and other subdomains need DIRECT for it and all four.

What skips egressProxyUrl, like EDR, skips the PAC file too.

In an MDM profile of only app-behavior keys, the app ignores user or server values that could undo this key. Set any you use in MDM. See which (https://hearth.com/docs/third-party/hearth-desktop/mdm#update-keys-and-managed-precedence).`},coworkVmIpv6Enabled:{short:"Give the workspace VM an IPv6 address so Hearth\u2019s tools can reach IPv6-only hosts through the device. macOS and Windows only.",long:`IPv6 works in the VM only where the device's own IPv6 works.

This is not a network access control. allowedEgressHosts still decides which hosts tools can reach, by name, over either protocol. It does not accept IPv6 addresses. Make sure your network filters the allowed hosts over IPv6 the way you intend.`},coworkVmDiskSizeGB:{short:"The size of each user\u2019s disk for Hearth\u2019s working files, from 10 to 100 GB. Lowering it does not shrink a disk. Unset: 10.",long:`An existing disk keeps its files and grows the next time the VM starts with at least 5 GB free on the device.

Allow for the full size on devices and in backups. Deleting files may not free space on the device. On Windows with under 20 GB free, restarting Hearth a few times can. With under 5 GB free, the app may clear idle tasks\u2019 caches and old temporary files.

To stop enlarging disks, set 10. Removing the key also turns off space reclaiming.`},secureVmFeaturesEnabled:{short:"Set to false to turn off the workspace VM, and with it tasks on this computer. True is the same as unset."},hardwareBuddyEnabled:{short:"Allow pairing Hardware Buddy Bluetooth devices."},quickWriteEnabled:{short:"Off on a managed computer until set to true.",long:`Managed means that the computer has any Hearth Desktop policy. On other computers, set false to block quick write. True allows it but does not turn it on.

On Windows, only a machine-wide true (HKLM) allows it. Machine policy hides per-user policy, so set your other Hearth Desktop keys there too.`},computerUseEnabled:{short:"When false, Hearth cannot see this computer\u2019s screen or use its mouse and keyboard, for any account. True does not turn computer use on.",long:`Not covered: user-started recordings, Hearth in Chrome, the built-in browser, Hearth Code in a terminal, local MCP servers and desktop extensions.

MDM profile only. Changes apply at restart. An unreadable profile also turns computer use off.`},screenRecordingEnabled:{short:"When false, Record a skill cannot record this computer\u2019s screen, for any account.",long:`Not covered: computer use (computerUseEnabled), attached screenshots, Hearth in Chrome, Hearth Code in a terminal, local MCP servers and desktop extensions.

MDM profile only. False applies from the next recording, other changes at restart. True does not turn recording on. A profile unreadable at launch turns it off.

Update Hearth Desktop first. On Windows, an older version turns computer use off if a machine policy holds only this key.`},requireCoworkFullVmSandbox:{short:"Runs tools inside an isolated VM instead of the host. Stronger isolation; slower file access and no host-process tools."},endUserAttribution:{short:"Show the signed-in user\u2019s identity in the app, add it to Hearth\u2019s system prompt, and send it to your OpenTelemetry collector as enduser.id.",long:`The identity comes from the user's sign-in, or is the OS login name when sign-in gives none. A static enduser.id in otlpResourceAttributes takes priority in telemetry, and is sent even when this setting is off.

The process.owner attribute (the OS login name) is always sent. To replace it, set a static process.owner in otlpResourceAttributes.`},userContentRendererUrl:{short:"HTTPS origin of the server that artifact and file previews load from. Unset: www.hearthusercontent.com."},organizationInstructions:{short:"Appended to Hearth\u2019s system prompt. Guidance the model follows, not an enforced control. Up to 3,000 characters.",long:`Hearth is told that they take priority over a user's personal preferences.

A value over 3,000 characters is ignored with a configuration error, not shortened. The Group Policy (ADMX) and Intune text box holds a single line. JSON, .mobileconfig and .reg files keep line breaks.`},builtinBrowserEnabled:{short:"A browser in the app where users and Hearth can open and work with web pages. Site sign-ins stay on the device until cleared.",long:`The app checks the addresses of public sites that open or are framed in the browser (query removed) against Meridian's site safety list on releases.hearth.com.

- The check is signed out, with no account, organization, or device identifier. In an Admin Console organization it is signed in, on the host that serves the configuration.
- Private addresses, names resolving to them, and internal-suffix or single-label names are never sent. A name under a public domain is checked even if only your VPN resolves it.
- Allow releases.hearth.com through your firewall. If a check fails, users can browse but Hearth's page tools stay off for that site.`},builtinBrowserDefaultDomainPolicy:{short:"Whether Hearth may open sites in the built-in browser by default. Users can still view any site. Unset: allow.",long:`An allowed egress hosts list other than * applies on top of either value: Hearth cannot open sites outside it.

The policy limits what Hearth opens, and the frames in a page, even in one that a user opened. A page can load images, styles and scripts from, and exchange data with, any site that neither builtinBrowserBlockedDomains nor such a list keeps out.`},builtinBrowserAllowedDomains:{short:"Sites Hearth may open, read, and act on in the built-in browser when the default site policy is block. Users can still view other sites.",long:`Entries are as the plain ones of allowedEgressHosts, except:

- example.com also covers www.example.com, but no other subdomain.
- *, $packageManagers and a wildcard on a public suffix, such as *.co.uk, are ignored.

A site that builtinBrowserBlockedDomains or Meridian's site safety list blocks stays blocked to Hearth. Where the safety list only asks for confirmation, Hearth works with a listed site and does not ask each time.`},builtinBrowserBlockedDomains:{short:"Sites Hearth may not open, read, or act on in the built-in browser, even if an allowed site covers them. Users can still view them.",long:`Entries use the format of the plain ones in allowedEgressHosts, without $packageManagers. * blocks every external site under the allow policy, and does nothing under block. example.com also covers www.example.com, but no other subdomain.

A blocked site is refused before the site safety check, so its address is never sent to Meridian.`},builtinBrowserSignInCodesEnabled:{short:"Let Hearth find a one-time sign-in code in a user\u2019s connected apps, such as email, and offer it for them to approve.",long:`Applies in the built-in browser and in Hearth in Chrome. Users can always type a code themselves. Hearth offers no code at sites that the app knows as banks or payment sites. Nor does it at the sign-in services of Meridian, Apple, Microsoft, Okta, Auth0 and GitHub.

A code that Hearth finds stays in the chat, and in any logs that hold the chat.`},builtinBrowserClientCertificateHosts:{short:"Sites that get a client certificate from the device\u2019s store when they ask for one in the built-in browser or a preview pane. Unset: none.",long:"Entries use the allowedEgressHosts format: host, host:port, or *.example.com for its subdomains only. An IPv6 address goes in brackets, such as [2001:db8::5], and a single-label name such as intranet is matched exactly. A bare * admits every site. A listed site gets the first matching certificate without asking. If a TLS-inspecting proxy asks for a certificate in a site\u2019s place, list that site, not the proxy. Unlisted sites get none from these panes, which also make no background requests to a host you declared unless an entry names it. Only machine-wide device management can set it: a value from per-user Windows policy or the local configuration file is shown but not applied. A change applies at the next start."},artifactsEnabled:{short:"Let users open and change designs and slide decks. To let them make new ones, also turn on Design, Slides, or both.",long:"While this key is off or unset, designs and slide decks already on a device cannot be opened. They are not deleted. On a device, live artifacts (interactive pages) do not depend on this key."},artifactsDesignSystemPlugins:{short:"Allow Hearth to use these plugins as design systems in Design and Slides. Enter each plugin as name@marketplace. The first is the default.",long:"Has no effect until Artifacts, and Design, Slides, or both, are on. Add each plugin\u2019s marketplace to Plugin marketplaces and pin it there, or the plugin is not offered. A Git marketplace needs a full commit SHA as its ref. A url marketplace needs manifestSha256 and the archive\u2019s sha256 in its marketplace.json, unless your gateway\u2019s or bootstrap server\u2019s origin serves the marketplace. A plugin kept in another repository is never offered."},artifactsDesignSystemsEnabled:{short:"Let users capture colors, fonts, and components once so Hearth applies them to new decks and designs.",long:"Has no effect until Artifacts, and Design, Slides, or both, are on. When off, users cannot add or pick a design system, and neither your organization\u2019s default nor their own applies. Nothing is deleted, and a conversation keeps the design system that it already uses. While this is unset, a plugin listed in artifactsDesignSystemPlugins stays available."},artifactsDesignEnabled:{short:"Let users make new designs while Artifacts is on. If this is off, they can still open and change existing designs."},artifactsSlidesEnabled:{short:"Let users make new slide decks while Artifacts is on. If this is off, they can still open and change existing decks."},liveArtifactsEnabled:{short:"Let Hearth save live artifacts (interactive pages) on users\u2019 computers. When off, users see only a saved preview of each page, if any.",long:"Covers live artifacts made in chats, in tasks, and in Code sessions. While this is off, Hearth cannot make or change one. Existing ones are not deleted, but they no longer open, so they cannot use connectors or ask Hearth. artifactsEnabled does not govern live artifacts."},artifactsHearthEnabled:{short:"Let artifacts ask Hearth. When off, an artifact still opens, and its requests to Hearth fail.",long:"On a device, this covers every live artifact, and every other artifact whose page asks Hearth itself. To stop live artifacts altogether, use liveArtifactsEnabled."},artifactsConnectorsEnabled:{short:"Let artifacts call users\u2019 connectors. When off, an artifact still opens, and those calls fail.",long:"On a device, this covers every live artifact. To stop live artifacts altogether, use liveArtifactsEnabled."},artifactsDeviceAccessEnabled:{short:"Let artifacts ask each person for camera or microphone access.",long:"An artifact can save what it captures, or send it to Hearth or to other people who have it open. In a browser, an artifact can also ask for motion access. On a device, this covers live artifacts, which can use the camera and microphone."},artifactsEmbeddedVideosEnabled:{short:"Let artifacts play videos from YouTube, Vimeo, Loom, and Meridian Drive.",long:`On unless set to false (in Hearth for Government, off unless true). Each player loads straight from its site. When off, a slide links to the video instead.

Where Hearth runs on people\u2019s computers, disableNonessentialServices turns videos off too, and an organization under HIPAA gets none.

In a firewall, allow www.youtube-nocookie.com, player.vimeo.com, www.loom.com, and drive.meridian.com, and the hosts that serve their videos.`},isArtifactAppsEnabled:{short:"When false, no account can install or open artifacts as apps on this computer.",long:`False also turns off app permissions and full access. Installed apps stay on the computer and work again when this is back on.

MDM profile only: set it in the profile with your other Hearth Desktop keys. On Windows, machine policy hides per-user policy. True turns nothing on. False closes open apps within about 5 minutes, and undoing it needs a restart of Hearth. A profile that is unreadable at start counts as false.`},isArtifactAppPermissionsEnabled:{short:"When false, artifact apps cannot use notifications, keyboard shortcuts, a menu bar or tray item, floating windows, or full access.",long:`Applies to every account. Permissions already given are paused, not removed. Camera, microphone, and location are not covered.

MDM profile only: set it in the profile with your other Hearth Desktop keys. On Windows, machine policy hides per-user policy. True turns nothing on. False closes open apps within about 5 minutes, and undoing it needs a restart of Hearth. A profile that is unreadable at start counts as false.`},isArtifactAppFullAccessEnabled:{short:"When false, artifact apps cannot directly run programs or read, change, or delete files on this computer.",long:`Access already given is paused, not removed. Not covered: local MCP servers, desktop extensions, and programs an app already set to run on their own.

MDM profile only: set it in the profile with your other Hearth Desktop keys. On Windows, machine policy hides per-user policy. True turns nothing on. False closes open apps within about 5 minutes, and undoing it needs a restart of Hearth. A profile that is unreadable at start counts as false.`},disableDeploymentModeChooser:{short:"Users see only this provider at the login screen. The option to sign in to Hearth.ai is hidden.",long:`In an MDM profile, this key also keeps that profile in charge. Without it, a user can sign in to Hearth.ai with an organization that configures Hearth Desktop in the Admin Console. The device then mostly follows that organization's configuration, at later launches too.

- A value sent only by the bootstrap server does not do this.
- forceLoginOrgUUID in the profile limits the move to the organizations it lists.
- Added to a profile that sets only app-behavior keys such as disableAutoUpdates, it makes that profile the device's whole configuration.`},deploymentMode:{short:"Whether Hearth Desktop runs only on your third-party setup, only signed in to Hearth.ai, or as each person chooses at sign-in.",long:`Replaces disableDeploymentModeChooser: use 3p for its true. 3p or 1p wins over it. A bootstrap server can change it, not this key. Earlier versions do not read this key.

- 3p: keeps the app on the connection this configuration names, with no Hearth.ai sign-in. With no connection, Hearth.ai sign-in opens. To block Hearth.ai sign-in, name a connection.
- 1p: always Hearth.ai sign-in, even where a connection is named. No Hearth API account sign-in and no setup of the user's own.
- any: the same as unset.

In an MDM profile, 3p or 1p blocks a move to an Admin Console organization. It also makes that profile the device's whole configuration, even one of app-behavior keys only. In a user's own saved configuration, the user can change it.

A misspelled value counts as 3p.`},forceLoginOrgUUID:{short:"Restricts login to specific org UUID(s). Single UUID string or JSON array.",long:"If the profile uses Hearth Console sign-in with the Meridian (Hearth API) provider, this list can limit that sign-in too. It does so only where Enforce Required organization for Hearth Console sign-in is on in the same profile. Otherwise an unlisted organization\u2019s sign-in still works, with a configuration warning that names it. A blank value counts as unset."},enforceConsoleSignInOrgList:{short:"Only organizations in Required organization can sign in with Hearth Console. Off or unset: others still work, with a warning.",long:`MDM profile only. Applies where the profile sets forceLoginOrgUUID and uses Hearth Console sign-in with the Meridian (Hearth API) provider.

Off or unset, an unlisted organization\u2019s sign-in works, with a configuration warning in main.log. When on, chats, tasks, and Code do not start on it, and the app renews the saved sign-in with Meridian at each launch. If that fails, no session starts.

Before you turn it on, add your Hearth Console organization\u2019s ID to the list. Your Hearth organization\u2019s ID does not cover it. People with a key saved by an earlier version must then sign in again. An unreadable value counts as on, and a [] or unreadable list then allows no organization. Update all devices first. An earlier version ignores this key, and on Linux can reject the whole file.`},loginSsoOrgDomain:{short:"Surfaces one-click SSO for this email domain on the login screen, without restricting login."},importThirdPartyHistoryIntoOrgUUID:{short:"After sign-in to this organization, copies third-party sessions locally. Skills, artifacts, marketplaces, and memory may go to the account.",long:`Only MDM can set it. It does nothing on a device signed in to an Admin Console organization.

Originals stay. No session is uploaded. Project instructions apply unreviewed. Except in HIPAA-regulated organizations, it brings:

- Skills: uploaded to the user's skills once the organization allows skill creation and scans uploads.
- Local MCP servers and allowed desktop extensions: added unprompted, started if on.
- Plugins: uploads install unscanned. Git marketplaces are added.
- Artifacts: if Meridian enabled this, later ones too. Designs and decks are uploaded to Meridian unasked. Live Artifacts join the Artifacts page, and any session can send them to Meridian unasked.

If Meridian enabled memory import, unpaused memory is copied unreviewed and can sync.`},disableDeepLinkRegistration:{short:"Stop external apps and websites from opening Hearth Desktop via hearth:// links.",long:"The Hearth tab then offers no sign-in to a connector that a plugin brings. That sign-in returns to the app by a hearth:// link."},disableConnectorSignInInApp:{short:"Finish hearth.ai connector (MCP) sign-ins in the browser rather than letting the app finish them from a hearth:// link.",long:"It does not cover a sign-in that a task or local Code session runs for its own MCP server. That sign-in can still finish in the app, from a hearth:// link."},microsoftAuthBroker:{short:"How Microsoft 365 signs in. \u201Cauto\u201D: OS identity broker, else browser. \u201Cdisabled\u201D: browser only. \u201Crequired\u201D: fails without the broker.",long:`The OS identity broker is Web Account Manager on Windows and the Company Portal SSO extension on macOS. Linux has no broker, so required is not supported there.

With required the refresh token stays held by the broker.

Update all devices first: an older version treats required as disabled, so it signs in through the browser.`},microsoftAuthDefaultAccount:{short:"\u201Cenabled\u201D: on Windows, connecting Microsoft 365 uses the work account already signed in to Windows. \u201Cdisabled\u201D: account picker.",long:`It needs both of these:

- microsoftAuthBroker is not disabled.
- The tenantId of the microsoft365 entry in managedMcpServers is a tenant GUID, not common, organizations or consumers.

Users still get the account picker in some cases, such as a failed silent sign-in or a guest or personal account. They also get it once they have disconnected Microsoft 365 on the device.

Turning this off signs nobody out.`},deploymentDisplayName:{short:"The name users see for your organization, for example in the sidebar and announcements. Unset: the inference provider\u2019s name, or none."},deploymentDisplaySubtitle:{short:"Optional detail shown after the deployment display name in the account-menu header."},deploymentLogo:{short:"A logo at the app\u2019s bottom left, in place of the user\u2019s initials, and in announcements. In Setup, choose an image. Unset: no logo.",long:`- Form: data:image/png;base64, and then the file's base64 text. Line breaks are ignored. A web address is not read.
- Size: up to 32,768 characters, a file of about 24 KB, and 1,024 pixels a side.
- Shape: a picture that is not square is cropped.
- MDM: alone in a profile, or with app-behavior keys only, it leaves settings from other sources in force. Such a profile has the costs listed under organizationAnnouncement: read them first.`},disableConfigDeprecationWarnings:{short:"Hide the in-app warning that your configuration uses a deprecated field. A final reminder still shows in the 24 hours before the cut-off."},inferenceTokenWarningPercent:{short:"Warn users once they have used this percent of their token limit. Unset: 75. At 100, the only warning comes at the limit.",long:`Has no effect unless inferenceMaxTokensPerWindow and inferenceTokenWindowHours are both set.

Usage is counted each time Hearth finishes a reply. One long-running request can reach the limit before the warning appears.`},sessionStatusLine:{short:"Hearth runs this program and shows the first line it prints above the message box. Off unless set.",long:`- Runs: on the user's device, as the signed-in user. When: a session opens, a turn ends or its result arrives, the app regains focus or the model changes.
- Input: one JSON line on standard input: {"session_id": "\u2026", "model": {"id": "\u2026", "display_name": "\u2026"}, "cost": {"total_cost_usd": 1.24}}. cost holds only the session's estimated cost in USD, while inferenceModelPricingEnabled is on, and is for display only. Fields with no value are left out, so no cost means no estimate, not 0. Do not build a file path from these values.
- Output: Hearth shows the first non-empty line, up to 200 characters. ANSI codes 31 to 36 and 91 to 96 set the color.
- Limits: 10 seconds and 64 KiB of output. Past either, Hearth stops the program.`},organizationAnnouncement:{short:"Shows everyone one message from your organization, which each person can close. Off unless set.",long:`It is signed \u201CFrom\u201D and your deploymentDisplayName, or \u201CFrom your organization\u201D.

- Shown again: without an id, when title or body changes. With one, only when the id changes.
- Links: write [words](address), with an http or https address.
- Invalid or too long text: nothing is shown, and the log says why.
- MDM: alone in a profile, or with app-behavior keys only, it keeps other settings and wins over the console's message. Update all devices first. A first profile blocks WSL (see disableWslSessions). Over a Setup configuration it also takes Code's shell offline on macOS and Linux until Setup sets allowedEgressHosts.
- Admin Console: a group's message keeps the organization's id and placement unless it sets its own.`},windowTitleNamesEnabled:{short:"When false, the main and pop-out windows are titled Hearth, without the chat, task, session, or project name.",long:`Other apps can read window titles. True lifts no organization\u2019s data restrictions. On third-party deployments, only pop-outs show names. Not covered: windows that an artifact opens.

MDM profile only, read at launch. An unreadable profile hides names. A first profile blocks WSL (see disableWslSessions).

Update Hearth Desktop first. Older versions can lose settings, and on Windows turn computer use off if a machine policy holds only this key.`},screenThemesEnabled:{short:"When true, people can turn on a theme that records this computer\u2019s screen to redraw it.",long:`Off on a computer with any managed setting for Hearth, or an empty Windows policy key, unless true. Pro and Max only. screenRecordingEnabled: false and an organization\u2019s data restrictions still turn it off.

Device-wide policy only (MDM profile, or HKLM). That hides per-user policy, so set your other Hearth keys there too. Changes apply at restart. An unreadable policy turns it off.

Update Hearth Desktop first.`},hearthAiImport:{short:"Lets users import Hearth.ai chats and projects, and earlier Hearth sessions on this device."},banner:{short:"A persistent banner across the top of the app window after sign-in."},inferenceProvider:{short:"Selects the inference backend. Setting this key activates third-party mode.",long:`The app opens in third-party mode unless the user chose to sign in to Hearth.ai at the login screen. deploymentMode at 3p, or disableDeploymentModeChooser, removes that choice.

When this key is unset, the app opens in standard mode unless another key, such as bootstrapUrl, asks for third-party mode.

A misspelt value from a machine-wide MDM profile still asks for third-party mode, which then shows a configuration error. From the local configuration file or Windows policy under HKCU, it reads as unset.`},inferenceCredentialKind:{short:"Selects the credential source. When set, only that source is used (no fallback)."}};exports.descriptions=e;
}).apply(this,arguments);
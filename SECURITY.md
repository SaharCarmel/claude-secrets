# Security Policy

## Supported versions

| Version | Supported |
|---------|-----------|
| 0.2.x   | Yes       |

## How to report a problem

Use GitHub private vulnerability reporting.
Open the Security tab of this repository.
Select "Report a vulnerability".

If the Security tab has no "Report a vulnerability" button, open a public issue that says only "security contact request". Do not put details in it. The maintainer will give you a private way to send them.

Do not open a public issue with details of a security problem.

You get a first response within 7 days.

## Security model

The mod has one goal: in usual work, the value of a secret does not go into the context of the model or into the transcript.

### In scope

- A secret that you paste, in a known shape or in the form `secret NAME: <value>`, reaches the model or the transcript.
- A stored value that a tool prints reaches the model in its plain form, or in its base64, hex, URL-encoded, JSON-escaped or reversed form.
- A tool call opens a file in the secrets folder.
- A command gets a secret that it does not expand as `$NAME`.
- A kept secret is used in a session before you answer "Allow".
- Pasted text replaces a stored secret.
- A message with a secret is sent when the mod could not store the secret.
- Path attacks and symlink attacks on the secrets folder.

### Out of scope

These are known limits. They are not defects.

- **A hostile model.** A command that the model writes gets the secret that it names, and it can send the secret to another server. It can also change the value in a way that the mask does not know, and then print it.
- **A command that hides the folder name.** The guard on the secrets folder examines the text of a tool call. A command that builds the folder name from pieces is not stopped.
- **Other programs of your user.** The secret files are plain files. Each program that runs as you can read them.
- **Other mods.** A mod with hooks on file calls or process calls can see a value when this mod stores it or reads it.
- **Secrets with no known shape** that you paste without the form `secret NAME: <value>`.
- **Copies outside the mod**: a clipboard manager, the prompt history of Claude Code, backups of your home folder.

## How secrets are handled

- A value is in the memory of the Claude Code process and in one file in `~/.claude-secrets`. The folder is 0700 and each file is 0600.
- A value is never in the text of a command. The command reads the file when it runs.
- A value is never in a toast, a command reply, a tool result, a log line, `$.store` or `$.state`. These hold only names, lengths and kinds.
- A session secret is removed when the session ends. Files of a session that stopped in an abnormal way are removed after 7 days.
- The mod makes no network calls.

## Review

A security review with nine agents examined version 0.1. Version 0.2 contains the corrections. The corrections did not get a second independent review.

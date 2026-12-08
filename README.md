# Claude Secrets

A Claude Code mod that lets you give Claude a key, token or password. In usual work, Claude does not read the value, and the transcript does not keep it.

## Install

Claude Code 2.1.287 or later is necessary. macOS is necessary for the clipboard command.

At the prompt of a terminal session:

```
/plugin install secrets --marketplace SaharCarmel/claude-secrets
```

Answer `y` to add the marketplace, then select a scope.

From a shell:

```
claude plugin install secrets --marketplace SaharCarmel/claude-secrets
```

In the desktop app: click + next to the prompt box, then Plugins, then Add marketplace with `SaharCarmel/claude-secrets`, then Add plugin.

## Privacy

The mod makes no network calls. It reads the text of your prompts and of each tool call to find and mask secrets. It writes only the secret files in `~/.claude-secrets`. It keeps no logs.

## What it protects, and what it does not

**It protects against accidents.** A key that you paste, a variable that a command prints, a file that Claude opens by mistake: the value does not go into the conversation.

**It does not protect against a hostile model.** A command that Claude writes gets the secret that it names. If a web page or a file turns Claude against you, such a command can send the secret to another server. The mask cannot stop this. For this reason:

- A kept secret is not available to a session until you answer "Allow".
- Give Claude only secrets that the task needs. Rotate a key if a session behaved in an unusual way.

Detection of a pasted secret is best effort. A token with no known shape (for example a UUID) is found only in the form `secret NAME: <value>`. The clipboard command has no such limit.

## How to give a secret

- **Copy it, then run `/secret NAME`.** This is the most reliable way. The mod reads the clipboard, makes sure that it holds one key, stores it, and clears the clipboard.
- **Paste it in the chat.** The mod finds the secret before the model reads the message, stores it under a name, and puts `[secret:NAME]` in its place. To be sure, write `secret NAME: <value>`. If the mod cannot store the secret, the message is not sent.
- **Let Claude ask.** Claude calls the `request` tool. A question opens. Copy the secret and select "Read clipboard". Do not type the secret in the question.

## How Claude uses a secret

Claude writes `"$NAME"` in a Bash command. The mod puts a short prefix before the command. The prefix reads the stored file into the variable when the command runs. A command that only mentions the name, without `$`, does not get the value.

If an output contains the value, the conversation keeps `[secret:NAME]` instead. The mask also finds the base64, hex, URL-encoded, JSON-escaped and reversed forms. Other changed forms are not found.

Tools cannot open the folder that holds the secrets.

In auto mode, Claude Code asks Claude to send a changed command again before it runs. This is normal: the second send runs.

## Commands

| Command | Result |
|---|---|
| `/secret` | Shows the stored names |
| `/secret NAME` | Stores the clipboard as NAME |
| `/secret keep NAME` | Keeps NAME for later sessions |
| `/secret forget NAME` | Removes NAME |
| `/secret forget all` | Removes all secrets |

## Storage

Secrets are plain files in `~/.claude-secrets`. Only your user can read the folder. A secret is removed when its session ends, unless you keep it. The files are not encrypted, and backups can include them.

## Limits

- The mod acts only on text that you type or paste. It does not change notifications or messages from other sessions.
- Over SSH the clipboard is not available. Paste in the chat.
- A value shorter than 8 characters is not stored.
- A secret name cannot be a name that the shell uses, such as `PATH`. The mod adds `SECRET_` before such a name.
- Pasted text does not replace a stored secret. A second value with the same name gets a number, for example `GITHUB_TOKEN_2`.
- A clipboard manager can keep a copy of what you copied.
- Other mods that record file or process calls can see a value when this mod stores it.
- The prompt history file of Claude Code was not examined. It can keep the text as you typed it.

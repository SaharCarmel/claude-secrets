# Claude Secrets

[![CI](https://github.com/SaharCarmel/claude-secrets/actions/workflows/ci.yml/badge.svg)](https://github.com/SaharCarmel/claude-secrets/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Claude Secrets is a mod for Claude Code. It lets you give Claude a key, token or password. In usual work, Claude does not read the value, and the transcript does not keep it.

![Claude Secrets: a pasted token becomes [secret:API_TOKEN], Claude uses it by name, and the reply comes back masked](docs/demo.gif)

The recording is a real session with a made-up token. To record it again, run `demo/record.sh`.

> **Disclaimer.** This project is unofficial. It is not affiliated with or endorsed by Anthropic.
> It protects against accidents. It does not protect against a hostile model. Read [What it protects, and what it does not](#what-it-protects-and-what-it-does-not) before you use it with a real key.

## The problem

Claude needs a key for a task. You have three bad options:

- Paste the key in the chat. The model reads it, and the transcript keeps it.
- Write the key to an env file and tell Claude where it is. This is slow, and the file stays on the disk.
- Copy the key and let Claude read the clipboard. The clipboard can hold the wrong text, and nothing checks it.

Claude Secrets gives you one procedure for each of these.

## Requirements

- Claude Code 2.1.287 or newer.
- macOS for the clipboard command. The other functions also work on Linux.
- No other software.

## Install

In Claude Code, type:

```
/plugin install secrets --marketplace SaharCarmel/claude-secrets
```

Answer `y` to add the marketplace. Then select a scope. The plugin is called `secrets`; the repository is called `claude-secrets`.

You can also use the shell:

```
claude plugin install secrets --marketplace SaharCarmel/claude-secrets
```

In the desktop app, use + > Plugins > Add marketplace.

To make sure that it loaded, start a new session and type `/secret`. If the command exists, the mod is on.

## How to give a secret

| Way | What you do | When to use it |
|---|---|---|
| Clipboard | Copy the secret, then run `/secret NAME` | The most reliable way |
| Chat | Paste the secret in your message | The fastest way, and the only way over SSH |
| Claude asks | Claude calls the `request` tool; you copy the secret and select "Read clipboard" | When Claude finds that it needs a key |

**Clipboard.** The mod reads the clipboard, makes sure that it holds one key, stores it, and clears the clipboard.

**Chat.** The mod finds the secret before the model reads the message. It stores the secret under a name and puts `[secret:NAME]` in its place. To be sure that the mod finds it, write `secret NAME: <value>`. If the mod cannot store the secret, the message is not sent.

**Claude asks.** Do not type the secret in the question. Use the clipboard.

## How Claude uses a secret

Claude writes `"$NAME"` in a Bash command. The mod puts a short prefix before the command. The prefix reads the stored file into the variable when the command runs. A command that only mentions the name, without `$`, does not get the value.

```text
❯ API_TOKEN=[secret:API_TOKEN] - call https://httpbin.org/bearer with it and show me the response

⏺ The call succeeded with HTTP 200:

  {
    "authenticated": true,
    "token": "[secret:API_TOKEN]"
  }
```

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

## What it protects, and what it does not

**It protects against accidents.** A key that you paste, a variable that a command prints, a file that Claude opens by mistake: the value does not go into the conversation.

**It does not protect against a hostile model.** A command that Claude writes gets the secret that it names. If a web page or a file turns Claude against you, such a command can send the secret to another server. The mask cannot stop this. For this reason:

- A kept secret is not available to a session until you answer "Allow".
- Give Claude only secrets that the task needs. Rotate a key if a session behaved in an unusual way.
- Do not use the mod for key material that a model must never use, such as a signing key or a backup key. Run those commands yourself.

Detection of a pasted secret is best effort. A token with no known shape (for example a UUID) is found only in the form `secret NAME: <value>`. The clipboard command has no such limit.

See [SECURITY.md](SECURITY.md) for the full security model.

## Storage

Secrets are plain files in `~/.claude-secrets`. Only your user can read the folder. A secret is removed when its session ends, unless you keep it. The files are not encrypted, and backups can include them.

## Privacy

The mod makes no network calls. It reads the text of your prompts and of each tool call to find and mask secrets. It writes only the secret files in `~/.claude-secrets`. It keeps no logs.

## Limits

- The mod acts only on text that you type or paste. It does not change notifications or messages from other sessions.
- Over SSH the clipboard is not available. Paste in the chat.
- A value shorter than 8 characters is not stored.
- A value of more than one line is stored only if it is a private key block (`-----BEGIN ... PRIVATE KEY-----`).
- A secret name cannot be a name that the shell uses, such as `PATH`. The mod adds `SECRET_` before such a name.
- Pasted text does not replace a stored secret. A second value with the same name gets a number, for example `GITHUB_TOKEN_2`.
- A clipboard manager can keep a copy of what you copied.
- Other mods that record file or process calls can see a value when this mod stores it.
- The prompt history file of Claude Code was not examined. It can keep the text as you typed it.

## Uninstall

```
/plugin uninstall secrets
```

Then delete the folder `~/.claude-secrets` if you kept secrets.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The changes of each version are in [CHANGELOG.md](CHANGELOG.md).

## License

MIT. See [LICENSE](LICENSE).

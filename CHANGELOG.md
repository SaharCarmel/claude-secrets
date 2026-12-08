# Changelog

All notable changes to this project are in this file.
The format follows Keep a Changelog.

## 0.2.1 - 2026-12-08

### Fixed
- A command that uses the length form `${#NAME}` now gets the secret. Before, only `$NAME` and `${NAME}` did.

### Added
- A recorded demo (`docs/demo.gif`) and the script that makes it (`demo/record.sh`).
- `SECURITY.md`, `CONTRIBUTING.md`, this file, and a CI workflow.

## 0.2.0 - 2026-12-08

The corrections from a security review of version 0.1.

### Security
- Tools cannot open the secrets folder.
- A command gets a secret only when it expands the name as `$NAME`. Before, a mention of the name was sufficient.
- A kept secret is available to a session only after you answer "Allow".
- The prompt catch fails closed: a message is not sent when its secret could not be stored.
- The mask also finds the base64, hex, URL-encoded, JSON-escaped and reversed forms of a value, and values inside nested tool results.
- Pasted text does not replace a stored secret. The second value gets a numbered name.
- A secret cannot have a name that the shell or a loader reads, such as `PATH`.
- The question of the `request` tool has fixed words. The reason that Claude gives is quoted, on one line, with a length limit.

### Fixed
- A private key block is stored whole, also when the paste is cut short and when it follows `secret NAME:`.
- Quoted values, values with spaces, and values followed by punctuation are stored correctly.
- The mod acts only on text that you type or paste. Before, it also changed notifications.
- In auto mode, a command that the mod changed runs when Claude sends it again.

### Added
- Detection of URL passwords, `Bearer` and `Basic` headers, and assignments in lowercase such as `api_key=`.
- The catch also examines the arguments of other slash commands.

## 0.1.0 - 2026-12-08

### Added
- The first version: the prompt catch, `/secret`, the `request` tool, the Bash prefix, the mask, and removal at the end of the session.

# Contributing

## Run the tests

Run the mod tests:

```
claude plugin test .
```

The tests use a disk in memory. They never touch the real secrets folder, the clipboard or the network. All values in the tests are made up.

Run the plugin checks:

```
claude plugin validate .
```

Run the typecheck:

```
npx -p typescript@5 tsc -p .
```

Claude Code must write `.claude-plugin/types` first. Load the folder one time with `claude --plugin-dir .`, and Claude Code writes the types. If many MCP tools are connected, the typecheck can stop with "Type instantiation is excessively deep" on the `tool.call` hooks. This is a limit of the type checker, not a defect in the code.

## Try a change

```
claude --plugin-dir .
```

Claude Code loads the mod from the folder and loads it again when you save a file.

## Record the demo

To make `docs/demo.gif` again, run `demo/record.sh`. It needs tmux, asciinema and agg.

The script drives a real Claude Code session that loads only this mod. The token in the recording is made up. The session sends that token to httpbin.org, a public test service. The script closes the session with `/exit`, and the mod then removes the token.

## Code layout

- `hooks/detect.ts` finds secrets in text. It makes no engine calls, and the tests use it through the hooks.
- `hooks/register.ts` holds the hooks: the prompt catch, the `/secret` command, the `request` tool, the Bash prefix, the folder guard and the mask.
- `hooks/secrets.test.ts` holds the tests.

## Rules

- Never put a real secret in a test, a script or an issue. Build made-up values from pieces, so that no scanner reads the file as holding a key.
- Never put a value in a toast, a reply, a tool result, a log line, `$.store` or `$.state`.
- A hook that guards must fail closed. Give it a `.catch` that refuses.
- A function that takes `$` must be at the top level of the module. Claude Code does not load a module that passes `$` to a nested function.
- Add a test for each change in behavior.
- Add a line to `CHANGELOG.md`, and change the version in `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`.

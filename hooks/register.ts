import type { EngineInterface, Register } from 'claude-code'

import { SHORTEST, detect, formsOf, kindOf, nameOf, whyNot } from './detect'
import type { Found } from './detect'

// A secret reaches this mod by one of three doors: pasted in the chat (caught
// at `prompt.submit` before the model reads it), read from the clipboard by
// `/secret NAME`, or asked for by Claude through the `request` tool. Each is
// kept in a file only its owner reads, under a name. Claude is told the name
// and never the value: a Bash command that expands `$NAME` gets it as an
// environment variable, and any text the conversation keeps has the value
// replaced by `[secret:NAME]`.
//
// What this is and is not. It keeps values out of the model's context and the
// transcript in ordinary use, and it stops the accidents: a pasted key, an
// echoed variable, a `cat` of the wrong file. It is no wall against a model
// that has been turned against its user: a command the model writes receives
// the secret it names and can send it anywhere. A kept secret is therefore
// released to a session only on the person's yes.

type Entry = { value: string; isKept: boolean }
type Engine = EngineInterface
type Block = { type: string; [field: string]: unknown }

const TOOL = 'mcp__secrets__request'
const FOLDER = '.claude-secrets'
const REMOVED = '[A block that held a secret was removed by the Secrets mod.]'
const STALE_MS = 7 * 24 * 60 * 60 * 1000

// A prompt the person wrote: typed here, over Remote Control, or the SDK
// host's own. A notification, a peer's message or a scheduled prompt is
// machine text, where a look-alike is no secret and a rewrite would damage it.
const TYPED = new Set(['composer', 'bridge', 'sdk'])

// Which arguments of which tools name a place on disk. A call whose place is
// the secrets folder is refused: the files are for the mod's own prefix.
const PLACES: Readonly<Record<string, readonly string[]>> = {
  PowerShell: ['command'],
  Read: ['file_path'],
  Edit: ['file_path'],
  Write: ['file_path'],
  NotebookEdit: ['notebook_path'],
  Grep: ['path', 'glob'],
  Glob: ['path', 'pattern'],
}
const GUARDED = /\.claude-s[\w*?[\\'"{$]/

const CLOSED =
  'The secrets folder is closed to tools. Use a secret by expanding its name ("$NAME") in a Bash command.'
const UNCHECKED = 'The Secrets mod could not check this call, so it was refused. Try again.'

const vault = new Map<string, Entry>()
// Kept secrets the person released to this session.
const released = new Set<string>()
const forms = new Map<string, string[]>()
let root = ''
let sessionDir = ''
let isLoaded = false

const marker = (name: string): string => `[secret:${name}]`
const quote = (path: string): string => `'${path.replaceAll("'", `'\\''`)}'`
const keepDir = (): string => `${root}/keep`
const pathOf = (name: string, isKept: boolean): string =>
  `${isKept ? keepDir() : sessionDir}/${name}`

const HOW_TO_USE =
  'In a Bash command, expand the name as an environment variable ("$NAME"): ' +
  'the Secrets mod sets it for that command. Pass it by stdin or env where a ' +
  'tool allows, and never print, encode or copy it. You cannot read the ' +
  'value: output that holds it shows [secret:NAME] instead, and the folder ' +
  'that keeps it is closed to your tools.'

const mask = (text: string): string => {
  let out = text
  const entries = [...vault].sort((a, b) => b[1].value.length - a[1].value.length)

  for (const [name, entry] of entries) {
    let known = forms.get(entry.value)

    if (known === undefined) {
      known = formsOf(entry.value)
      forms.set(entry.value, known)
    }

    for (const form of known) {
      if (out.includes(form)) {
        out = out.split(form).join(marker(name))
      }
    }
  }

  return out
}

// Every string inside a tool's result, however deep, but for what names the
// block itself. A picture cannot be rewritten and is left.
const deep = (part: unknown): unknown => {
  if (typeof part === 'string') {
    return mask(part)
  }

  if (Array.isArray(part)) {
    return part.map(item => {
      const kind = (item as { type?: unknown } | null)?.type
      const isMedia = typeof kind === 'string' && kind !== 'text' && kind !== 'image'
      const raw = isMedia ? JSON.stringify(item) : ''

      // A document or search result cannot be rewritten, only dropped.
      return isMedia && mask(raw) !== raw ? { type: 'text', text: REMOVED } : deep(item)
    })
  }

  if (typeof part === 'object' && part !== null) {
    const fields = part as Record<string, unknown>

    if (fields.type === 'image') {
      return part
    }

    return Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        key === 'type' || key === 'id' || key === 'tool_use_id' || key === 'media_type'
          ? value
          : deep(value),
      ]),
    )
  }

  return part
}

// A row's blocks with every stored value masked, or undefined when none was.
const scrubbed = (content: readonly Block[]): Block[] | undefined => {
  if (vault.size === 0) {
    return undefined
  }

  const out = content.map(block => {
    if (block.type === 'text') {
      return { ...block, text: deep(block.text) }
    }

    if (block.type === 'tool_result') {
      return { ...block, content: deep(block.content) }
    }

    return block
  })

  return JSON.stringify(out) === JSON.stringify(content) ? undefined : out
}

const describe = (value: string): string => {
  const kind = kindOf(value)
  const looks = kind === undefined ? '' : `, looks like ${kind}`

  return `${value.length} characters${looks}`
}

// The names a command expands: `$NAME`, `${NAME...}` and `${#NAME}`, not a
// bare mention.
const expanded = (command: string): string[] =>
  [...vault.keys()].filter(name =>
    new RegExp(`\\$(?:${name}|\\{[#!]?${name})(?![A-Za-z0-9_])`).test(command),
  )

// The name a value goes under: its own if it is stored already, else the one
// asked for. Another value under that name is replaced only by the person's
// own `secret NAME: value` and only when it is not a kept one; anything else
// takes a numbered name, so pasted text never overwrites a secret.
const place = (one: Found): string => {
  for (const [name, entry] of vault) {
    if (entry.value === one.value) {
      return name
    }
  }

  const holder = vault.get(one.name)

  if (holder === undefined || (one.isExplicit && !holder.isKept)) {
    return one.name
  }

  let n = 2

  while (vault.has(`${one.name}_${n}`)) {
    n += 1
  }

  return `${one.name}_${n}`
}

const readDir = async ($: Engine, dir: string, isKept: boolean) => {
  const entries = await $.fs.list(dir).catch(() => [])

  for (const entry of entries) {
    if (entry.kind === 'file' && !entry.isLink && /^[A-Z][A-Z0-9_]*$/.test(entry.name)) {
      const value = await $.fs.read(`${dir}/${entry.name}`).catch(() => '')

      if (value.length >= SHORTEST) {
        vault.set(entry.name, { value, isKept })
      }
    }
  }
}

// A session that crashed left its files: drop those a week old.
const prune = async ($: Engine) => {
  const now = await $.clock.now()
  const dirs = await $.fs.list(`${root}/session`).catch(() => [])

  for (const dir of dirs) {
    const path = `${root}/session/${dir.name}`

    if (dir.kind === 'dir' && path !== sessionDir) {
      const files = await $.fs.list(path).catch(() => [])

      if (files.every(file => now - file.mtimeMs > STALE_MS)) {
        for (const file of files) {
          await $.fs.remove(`${path}/${file.name}`).catch(() => undefined)
        }

        await $.fs.remove(path).catch(() => undefined)
      }
    }
  }
}

const load = async ($: Engine) => {
  if (isLoaded) {
    return
  }

  const home = (await $.env.get('HOME')) ?? ''

  if (!home.startsWith('/') || home === '/') {
    throw new Error('no home folder to keep secrets in')
  }

  root = `${home}/${FOLDER}`
  sessionDir = `${root}/session/${await $.session.id()}`
  vault.clear()
  await readDir($, keepDir(), true)
  await readDir($, sessionDir, false)
  isLoaded = true
  await prune($).catch(() => undefined)
}

// In memory first, so the masking net knows the value even where the write
// then fails; the failure still reaches the caller, which refuses the prompt.
const save = async ($: Engine, name: string, value: string, isKept: boolean) => {
  vault.set(name, { value, isKept })
  await $.fs.write(pathOf(name, isKept), value)
}

const forget = async ($: Engine, name: string) => {
  const entry = vault.get(name)

  if (entry !== undefined) {
    await $.fs.remove(pathOf(name, entry.isKept)).catch(() => undefined)
    vault.delete(name)
    released.delete(name)
  }
}

// Stores what `detect` found and answers the text with markers in place.
const take = async ($: Engine, text: string, found: readonly Found[]) => {
  let out = text
  const names: string[] = []

  for (const one of [...found].reverse()) {
    const name = place(one)
    await save($, name, one.value, vault.get(name)?.isKept ?? false)
    out = `${out.slice(0, one.start)}${marker(name)}${out.slice(one.end)}`
    names.unshift(name)
  }

  return { text: out, names: [...new Set(names)] }
}

const isRemote = async ($: Engine): Promise<boolean> =>
  (await $.env.get('SSH_CONNECTION')) !== undefined ||
  (await $.env.get('SSH_CLIENT')) !== undefined ||
  (await $.env.get('SSH_TTY')) !== undefined

// Reads the clipboard into a name. Answers what to tell the person, and
// whether a value was stored.
const fromClipboard = async (
  $: Engine,
  name: string,
): Promise<{ isStored: boolean; text: string }> => {
  if (await isRemote($)) {
    return {
      isStored: false,
      text:
        'This session runs over SSH, so the clipboard here is not yours. ' +
        `Paste it in the chat instead, as: secret ${name}: <value>`,
    }
  }

  const read = await $.process.run(['/usr/bin/pbpaste']).catch(() => undefined)

  if (read === undefined || read.exitCode !== 0) {
    return {
      isStored: false,
      text:
        'The clipboard could not be read here. Paste it in the chat ' +
        `instead, as: secret ${name}: <value>`,
    }
  }

  const value = read.stdout.trim()
  const problem = whyNot(value)

  if (problem !== undefined) {
    return {
      isStored: false,
      text: `Nothing stored: ${problem}. Copy the key and try again.`,
    }
  }

  const holder = vault.get(name)

  if (holder !== undefined && holder.isKept && holder.value !== value) {
    return {
      isStored: false,
      text: `${name} is a kept secret with another value. Run /secret forget ${name} first, or use another name.`,
    }
  }

  await save($, name, value, holder?.isKept ?? false)
  const cleared = await $.process
    .run(['/usr/bin/pbcopy'], { stdin: '' })
    .catch(() => undefined)
  const after =
    cleared !== undefined && cleared.exitCode === 0
      ? 'The clipboard is cleared (a clipboard manager may still hold it).'
      : 'The clipboard could not be cleared: copy something else over it.'

  return { isStored: true, text: `Stored ${name} (${describe(value)}). ${after}` }
}

const listing = (): string => {
  if (vault.size === 0) {
    return 'No secrets stored. Paste one in the chat, or copy it and run /secret NAME.'
  }

  const rows = [...vault].map(
    ([name, entry]) =>
      `- ${name}: ${describe(entry.value)}${entry.isKept ? ', kept' : ', this session'}`,
  )

  return `${rows.join('\n')}\n\n/secret keep NAME keeps one for later sessions. /secret forget NAME removes one.`
}

// A kept secret is used in a session only once the person has said so there.
const release = async ($: Engine, name: string, why: string): Promise<boolean> => {
  const entry = vault.get(name)

  if (entry === undefined) {
    return false
  }

  if (!entry.isKept || released.has(name)) {
    return true
  }

  const answer = await $.ui
    .ask(`${why} Let Claude use the kept secret ${name} in this session's commands?`, {
      header: 'Secret',
      options: ['Allow', 'Deny'],
    })
    .catch(() => undefined)

  if (answer === 'Allow') {
    released.add(name)

    return true
  }

  return false
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command
      .register({
        name: 'secret',
        description:
          'Store the clipboard as a named secret, or list, keep and forget secrets',
        argumentHint: 'NAME | list | keep NAME | forget NAME|all',
      })
      .catch(() => undefined)
    await $.tool
      .register({
        name: 'request',
        title: 'Ask for a secret',
        description:
          'Ask the user for a secret (an API key, token or password) you ' +
          'need, without it entering the conversation. Use this instead of ' +
          'asking them to paste it, export it or write it to a file. The ' +
          'user hands it over privately and it is stored under `name`; you ' +
          `are told only whether it is there. ${HOW_TO_USE}`,
        inputSchema: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description:
                'The name to store it under, as an environment variable name (RAILWAY_TOKEN).',
            },
            purpose: {
              type: 'string',
              description:
                'A few words the user reads: which key, from where, what for.',
            },
          },
          required: ['name', 'purpose'],
        },
        isDeferred: false,
      })
      .catch(() => undefined)
    await load($).catch(() => undefined)

    return next(e)
  })

  // /clear goes on under a new session id: its secrets end with it.
  on('session.end', async ($, e, next) => {
    await load($).catch(() => undefined)

    for (const [name, entry] of [...vault]) {
      if (!entry.isKept) {
        await forget($, name)
      }
    }

    await $.fs.remove(sessionDir).catch(() => undefined)
    released.clear()
    isLoaded = false

    return next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)

    return {
      sections: [
        ...composed.sections,
        {
          id: 'secrets:how',
          scope: 'session' as const,
          text:
            '# Secrets\n' +
            "The Secrets mod keeps the user's keys and tokens out of this " +
            "conversation. Where the user's message holds [secret:NAME], " +
            'they pasted a secret and it is stored under NAME. When you need ' +
            `a secret you do not have, call the ${TOOL} tool; do not ask the ` +
            'user to paste it, export it, or write it to a file, and do not ' +
            `read the clipboard yourself. ${HOW_TO_USE} Use a secret only for ` +
            'what the user asked, and send it only to the service it belongs to.',
        },
      ],
    }
  })

  // Door 1: a secret the person pastes in the chat never reaches the model.
  // Fails closed: where the value cannot be stored, the prompt does not enter.
  on('prompt.submit', async ($, e, next) => {
    if (e.command !== undefined || e.isMeta === true || !TYPED.has(e.origin.kind)) {
      return next(e)
    }

    const found = detect(e.text)

    if (found.length === 0) {
      return next(e)
    }

    await load($)
    const took = await take($, e.text, found)
    $.ui.toast(`Secret caught and stored as ${took.names.join(', ')}`)

    return next({
      ...e,
      text: took.text,
      context: [
        ...(e.context ?? []),
        `The user pasted ${took.names.length === 1 ? 'a secret' : 'secrets'}. ` +
          `The Secrets mod took the value out of the message and stored it as ${took.names.join(', ')}. ` +
          HOW_TO_USE,
      ],
    })
  }).catch(($, e, next) => {
    if (next.called) {
      return next(e)
    }

    const isRisky =
      e.command === undefined &&
      e.isMeta !== true &&
      TYPED.has(e.origin.kind) &&
      detect(e.text).length > 0

    return isRisky
      ? {
          drop:
            'Your message looks like it holds a secret, and the Secrets mod ' +
            'could not store it safely, so the message was not sent. Send it ' +
            'again without the secret, or copy the secret and run /secret NAME.',
        }
      : next(e)
  })

  // The same catch for a key typed after another slash command.
  on('command.run', async ($, e, next) => {
    if (e.command === 'secret' || !TYPED.has(e.origin.kind)) {
      return next(e)
    }

    const found = detect(e.args)

    if (found.length === 0) {
      return next(e)
    }

    await load($)
    const took = await take($, e.args, found)
    $.ui.toast(`Secret caught and stored as ${took.names.join(', ')}`)

    return next({ ...e, args: took.text })
  })

  // Door 2: /secret NAME reads the clipboard.
  on('command.run', { command: 'secret' }, async ($, e) => {
    await load($)
    const words = e.args.trim().split(/\s+/).filter(word => word !== '')
    const [first = '', second = ''] = words
    const verb = first.toLowerCase()
    const say = (text: string, context?: string) => ({
      text,
      isTextDisplayOnly: true as const,
      ...(context === undefined ? {} : { context: [context] }),
    })

    if (first === '' || verb === 'list') {
      return say(listing())
    }

    if (verb === 'keep') {
      const name = nameOf(second)
      const entry = vault.get(name)

      if (entry === undefined) {
        return say(`No secret named ${name}.`)
      }

      if (!entry.isKept) {
        await $.fs.write(pathOf(name, true), entry.value)
        await $.fs.remove(pathOf(name, false)).catch(() => undefined)
        vault.set(name, { value: entry.value, isKept: true })
      }

      released.add(name)

      return say(`${name} is kept for later sessions. Each one asks you before Claude uses it.`)
    }

    if (verb === 'forget') {
      const names = second.toLowerCase() === 'all' ? [...vault.keys()] : [nameOf(second)]
      const gone = names.filter(name => vault.has(name))

      for (const name of gone) {
        await forget($, name)
      }

      return say(gone.length === 0 ? 'Nothing to forget.' : `Forgot ${gone.join(', ')}.`)
    }

    const name = nameOf(first)

    if (words.length > 1) {
      return say(
        'Nothing stored. A value typed after a slash command is saved as ' +
          `typed. Copy it and run /secret ${name}, or paste it in the chat as: secret ${name}: <value>`,
      )
    }

    const took = await fromClipboard($, name)

    return say(
      took.text,
      took.isStored ? `The user stored a secret as ${name}. ${HOW_TO_USE}` : undefined,
    )
  })

  // Door 3: Claude asks, the person answers out of the model's sight. The
  // question is the mod's own words; Claude's reason is quoted, one line.
  on('tool.call', { tool: TOOL }, async ($, e) => {
    await load($)
    const input = e as unknown as { name?: unknown; purpose?: unknown }

    if (typeof input.name !== 'string' || input.name.trim() === '') {
      return { result: 'Give a name for the secret, as an environment variable name.' }
    }

    const name = nameOf(input.name)
    const purpose = (typeof input.purpose === 'string' ? input.purpose : '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
      .replace(/"/g, "'")
      .trim()
      .slice(0, 120)
    const reason = purpose === '' ? 'Claude gave no reason.' : `Claude's reason: "${purpose}".`

    if (vault.has(name)) {
      const isOpen = await release($, name, reason)

      return {
        result: isOpen
          ? `${name} is stored. ${HOW_TO_USE}`
          : `${name} is not available to this session.`,
      }
    }

    const answer = await $.ui
      .ask(
        `Claude asks for a secret, to store as ${name}. ${reason} Claude will be able to use it in commands it runs. Copy it, then choose Read clipboard (do not type it here). Hand it over?`,
        { header: 'Secret', options: ['Read clipboard', 'Skip'] },
      )
      .catch(() => undefined)

    if (answer === undefined) {
      return {
        result:
          `${name} is not stored and nobody could be asked here. Ask the user to ` +
          `paste it in the chat as "secret ${name}: <value>" (the mod takes the ` +
          'value out before you read the message).',
      }
    }

    if (answer === 'Skip') {
      return { result: `The user chose not to hand over ${name} now.` }
    }

    if (answer !== 'Read clipboard') {
      // Typed under Other all the same: stored, so the net masks it from here on.
      const value = answer.trim()

      if (value.length < SHORTEST || /\s/.test(value)) {
        return { result: `The user answered, but gave no value for ${name}.` }
      }

      await save($, name, value, false)

      return { result: `${name} is stored. ${HOW_TO_USE}` }
    }

    const took = await fromClipboard($, name)

    return {
      result: took.isStored
        ? `${name} is stored. ${HOW_TO_USE}`
        : `${name} is not stored. The user was told why.`,
    }
  }).catch(() => ({ result: 'The secret could not be stored. Nothing was handed over.' }))

  // Using one, and guarding the folder. A call that names the secrets folder
  // is refused. A Bash command that expands a stored name gets it as a
  // variable, read from its file as the command runs, so the value is in no
  // command; a kept one only after the person's yes. Fails closed.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    await load($).catch(() => undefined)
    const used = expanded(e.command)
    const exports = used
      .map(name => {
        const path = pathOf(name, vault.get(name)?.isKept ?? false)

        return `export ${name}="$(/bin/cat ${quote(path)})"; `
      })
      .join('')
    // A command that already opens with this exact prefix is one the mod
    // wrote and the model sent again (auto mode asks for that, to review what
    // runs): it goes on as it is, so the review covers it.
    const isResent = exports !== '' && e.command.startsWith(exports)
    const own = isResent ? e.command.slice(exports.length) : e.command

    if (GUARDED.test(own)) {
      return { deny: CLOSED }
    }

    if (used.length === 0) {
      return next(e)
    }

    for (const name of used) {
      if (!(await release($, name, 'A command Claude wrote uses it.'))) {
        return { deny: `The user has not released the kept secret ${name} to this session.` }
      }
    }

    return next(isResent ? e : { ...e, command: `${exports}${e.command}` })
  }).catch(($, e, next) => (next.called ? next(e) : { deny: UNCHECKED }))

  on('tool.call', ($, e, next) => {
    const tool = String(e.tool)

    if (tool === 'Bash') {
      return next(e)
    }

    const input = e as unknown as Record<string, unknown>
    const isInside = (PLACES[tool] ?? []).some(field => {
      const value = input[field]

      return typeof value === 'string' && GUARDED.test(value)
    })

    return isInside ? { deny: CLOSED } : next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: UNCHECKED }))

  // The net under all of it: a stored value in any row the conversation keeps
  // (a tool's output, a reply, a prompt the catch missed) becomes its marker
  // before the row is stored or sent.
  on('session.append', async ($, e, next) => {
    await load($).catch(() => undefined)
    const content = scrubbed(e.message.content)

    return content === undefined
      ? next(e)
      : next({ ...e, message: { ...e.message, content } })
  }).catch(($, e, next) => {
    if (next.called) {
      return next(e)
    }

    const content = scrubbed(e.message.content)

    return content === undefined
      ? next(e)
      : next({ ...e, message: { ...e.message, content } })
  })
}

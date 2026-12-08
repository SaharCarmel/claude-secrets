// Finds secret-shaped text. Pure: no engine calls, so the same rules serve the
// prompt hook, the clipboard check and the tests.
//
// Best effort by design: a key of no known shape is caught only in the
// `secret NAME: value` form. The clipboard door (`/secret NAME`) has no such
// limit.

export type Found = {
  /** The name to store it under when the person gave none. */
  name: string
  value: string
  /** Where the replaced text sits (quotes around a value included). */
  start: number
  end: number
  /** True when the text gave a name (`secret NAME: v`, `NAME_KEY=v`). */
  isNamed: boolean
  /** True for `secret NAME: v` alone: the person's own, deliberate form. */
  isExplicit: boolean
}

/** No value shorter than this is stored: it could not be masked safely. */
export const SHORTEST = 8

const SHAPES: readonly { name: string; re: RegExp }[] = [
  { name: 'ANTHROPIC_KEY', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: 'OPENAI_KEY', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g },
  {
    name: 'GITHUB_TOKEN',
    re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g,
  },
  { name: 'SLACK_TOKEN', re: /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'AWS_KEY_ID', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'GOOGLE_KEY', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { name: 'GITLAB_TOKEN', re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { name: 'LINEAR_KEY', re: /\blin_(?:api|oauth)_[A-Za-z0-9]{20,}/g },
  { name: 'RESEND_KEY', re: /\bre_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}/g },
  { name: 'POSTHOG_KEY', re: /\bph[xc]_[A-Za-z0-9]{30,}/g },
  { name: 'SECRET_KEY', re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { name: 'WEBHOOK_SECRET', re: /\bwhsec_[A-Za-z0-9+/=_-]{20,}/g },
  { name: 'POLAR_TOKEN', re: /\bpolar_[a-z]{2,4}_[A-Za-z0-9]{20,}/g },
  { name: 'TROVE_KEY', re: /\b(?:trove|ck)_[A-Za-z0-9]{24,}/g },
  { name: 'NPM_TOKEN', re: /\bnpm_[A-Za-z0-9]{30,}/g },
  { name: 'HF_TOKEN', re: /\bhf_[A-Za-z0-9]{30,}/g },
  {
    name: 'JWT',
    re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  },
]

// Rules whose value is the first group, with `after` characters of the match
// following it: a bearer or basic header, the password in a URL.
const CAPTURED: readonly { name: string; re: RegExp; after: number }[] = [
  { name: 'BEARER_TOKEN', re: /\bBearer[ \t]+([A-Za-z0-9._~+/=-]{20,})/g, after: 0 },
  { name: 'BASIC_AUTH', re: /\bBasic[ \t]+([A-Za-z0-9+/=]{16,})/g, after: 0 },
  {
    name: 'URL_PASSWORD',
    re: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@]{0,128}:([^\s@/]{6,512})@/gi,
    after: 1,
  },
]

// A value: quoted (spaces allowed, to the closing quote) or one bare token.
const VALUE = `(?:"([^"\\n]{1,4096})"|'([^'\\n]{1,4096})'|(\\S+))`

// `secret: value` and `secret NAME: value`: the form that always works.
const EXPLICIT = new RegExp(
  `\\bsecret(?:[ \\t]+([A-Za-z0-9_]+))?[ \\t]*[:=][ \\t]*${VALUE}`,
  'gi',
)

// `SOMETHING_KEY=value`, any case, as copied from an env file or a dashboard.
const ASSIGNED = new RegExp(
  `\\b([A-Za-z][A-Za-z0-9_]*(?:key|token|secret|password|passwd|pwd|pat))[ \\t]*[=:][ \\t]*${VALUE}`,
  'gi',
)

// A long run of mixed letters and digits with nothing around it: a key of a
// kind no rule above names. A `/` before it marks a URL's path, which is left.
const OPAQUE = /(?<![A-Za-z0-9_\-+=/.:@])[A-Za-z0-9_\-+=]{32,}(?![A-Za-z0-9_\-+=])/g

const PEM_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g
const PEM_END = /-----END [A-Z ]*PRIVATE KEY-----/g

// Names a shell or a loader reads: storing a secret under one would change
// how later commands run.
const RESERVED =
  /^(?:PATH|HOME|USER|LOGNAME|SHELL|PWD|OLDPWD|IFS|ENV|BASH_.*|ZDOTDIR|PS[0-9]|PROMPT_COMMAND|TERM|LANG|LC_.*|TMPDIR|EDITOR|VISUAL|PAGER|LD_.*|DYLD_.*|NODE_OPTIONS|NODE_PATH|PYTHON.*|PERL5?.*|RUBY.*|GIT_.*|SSH_.*|CLAUDE.*|ANTHROPIC_BASE_URL|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|CDPATH|GLOBIGNORE|HISTFILE)$/

const isMixed = (value: string): boolean =>
  /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value)

const isPlaceholder = (value: string): boolean =>
  /^[$<[{(]/.test(value) ||
  /^\[secret:/.test(value) ||
  /^(?:process\.env|os\.environ|import\.meta)/.test(value) ||
  !/[0-9]/.test(value)

// "the secret: use hooks" is prose: a value is long and not a plain word.
const isValue = (value: string): boolean =>
  value.length >= SHORTEST &&
  !/^\[secret:/.test(value) &&
  (/[0-9]/.test(value) || /[^A-Za-z0-9\s]/.test(value))

// A bare token ends before the sentence's punctuation.
const bare = (token: string): string => token.replace(/[.,;:!?)\]}>"'`]+$/, '')

/** A stored name: capitals, digits and underscores, a letter first, and none
 * a shell or a loader reads. */
export const nameOf = (raw: string): string => {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 64)
  const name = /^[A-Z]/.test(cleaned) ? cleaned : `S_${cleaned}`

  return RESERVED.test(name) ? `SECRET_${name}` : name
}

const pemSpans = (text: string): { start: number; end: number }[] => {
  const spans: { start: number; end: number }[] = []
  let from = 0

  // A header with no footer is a key cut short: taken to the end of the text.
  while (from < text.length) {
    PEM_BEGIN.lastIndex = from
    const begin = PEM_BEGIN.exec(text)

    if (begin === null) {
      break
    }

    PEM_END.lastIndex = begin.index
    const end = PEM_END.exec(text)
    const stop = end === null ? text.length : end.index + end[0].length
    spans.push({ start: begin.index, end: stop })
    from = stop
  }

  return spans
}

/** The kind a value looks like (`ANTHROPIC_KEY`), or undefined for none. */
export const kindOf = (value: string): string | undefined => {
  const pem = pemSpans(value)[0]

  if (pem !== undefined && pem.start === 0) {
    return 'PRIVATE_KEY'
  }

  for (const shape of SHAPES) {
    shape.re.lastIndex = 0
    const hit = shape.re.exec(value)

    if (hit !== null && hit.index === 0 && hit[0].length === value.length) {
      return shape.name
    }
  }

  return undefined
}

/** Every secret in a text, in order, none overlapping another. */
export const detect = (text: string): Found[] => {
  const found: Found[] = []
  const add = (one: Found): void => {
    const isFree = found.every(f => one.end <= f.start || one.start >= f.end)

    if (isFree && one.value.length >= SHORTEST) {
      found.push(one)
    }
  }

  // A private key first and whole, so no rule below takes a piece of one.
  for (const span of pemSpans(text)) {
    const before = text.slice(0, span.start)
    const named = /\bsecret[ \t]+([A-Za-z0-9_]+)[ \t]*[:=][ \t]*$/i.exec(before)

    add({
      name: nameOf(named?.[1] ?? 'PRIVATE_KEY'),
      value: text.slice(span.start, span.end).trim(),
      start: span.start,
      end: span.end,
      isNamed: named !== null,
      isExplicit: named !== null,
    })
  }

  const assignments = (
    re: RegExp,
    isExplicit: boolean,
    accept: (value: string) => boolean,
  ): void => {
    for (const hit of text.matchAll(re)) {
      const quoted = hit[2] ?? hit[3]
      const value = quoted ?? bare(hit[4] ?? '')
      // The replaced span: the quotes go with a quoted value.
      const whole = quoted === undefined ? value : hit[0].slice(hit[0].length - quoted.length - 2)
      const tail = hit[0].length - (quoted === undefined ? (hit[4] ?? '').length : whole.length)
      const start = hit.index + tail

      if (accept(value)) {
        add({
          name: nameOf(hit[1] ?? kindOf(value) ?? 'PASTED'),
          value,
          start,
          end: start + whole.length,
          isNamed: hit[1] !== undefined,
          isExplicit,
        })
      }
    }
  }

  assignments(EXPLICIT, true, isValue)
  // Before the shapes, so `ANTHROPIC_API_KEY=sk-ant-...` keeps its own name.
  assignments(ASSIGNED, false, value => value.length >= 12 && !isPlaceholder(value))

  for (const shape of SHAPES) {
    for (const hit of text.matchAll(shape.re)) {
      add({
        name: shape.name,
        value: hit[0],
        start: hit.index,
        end: hit.index + hit[0].length,
        isNamed: false,
        isExplicit: false,
      })
    }
  }

  for (const rule of CAPTURED) {
    for (const hit of text.matchAll(rule.re)) {
      const value = hit[1] ?? ''
      const start = hit.index + hit[0].length - rule.after - value.length

      add({
        name: rule.name,
        value,
        start,
        end: start + value.length,
        isNamed: false,
        isExplicit: false,
      })
    }
  }

  for (const hit of text.matchAll(OPAQUE)) {
    if (isMixed(hit[0])) {
      add({
        name: 'PASTED',
        value: hit[0],
        start: hit.index,
        end: hit.index + hit[0].length,
        isNamed: false,
        isExplicit: false,
      })
    }
  }

  return found.sort((a, b) => a.start - b.start)
}

/** Why a clipboard's text is no secret, or undefined when it may be one. */
export const whyNot = (value: string): string | undefined => {
  if (value === '') {
    return 'the clipboard is empty'
  }

  if (kindOf(value) === 'PRIVATE_KEY') {
    return undefined
  }

  if (/\s/.test(value)) {
    const words = value.split(/\s+/).length

    return `the clipboard holds ${words} words of text, not one key`
  }

  if (value.length < SHORTEST) {
    return `the clipboard holds only ${value.length} characters`
  }

  return undefined
}

/** The forms a value is masked in: itself, and what a careless command turns
 * it into. A net for accidents, not a wall: other transforms pass. */
export const formsOf = (value: string): string[] => {
  const forms = new Set<string>([value])
  const add = (form: string | undefined): void => {
    if (form !== undefined && form.length >= SHORTEST) {
      forms.add(form)
    }
  }

  try {
    const bytes = new TextEncoder().encode(value)
    let binary = ''
    let hex = ''

    for (const byte of bytes) {
      binary += String.fromCharCode(byte)
      hex += byte.toString(16).padStart(2, '0')
    }

    add(btoa(binary))
    add(btoa(`${binary}\n`))
    add(hex)
  } catch {
    // No encoder here: the plain form still masks.
  }

  add(encodeURIComponent(value))
  add(JSON.stringify(value).slice(1, -1))
  add([...value].reverse().join(''))

  // A key of several lines is often printed a line at a time.
  if (value.includes('\n')) {
    for (const line of value.split('\n')) {
      if (line.trim().length >= 24 && !line.startsWith('-----')) {
        add(line.trim())
      }
    }
  }

  return [...forms].sort((a, b) => b.length - a.length)
}

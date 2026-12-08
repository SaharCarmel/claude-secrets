import { expect, mock, test } from 'claude-code/testing'

// Made-up values in the shapes the rules know; none is a real key.
const ANT = `sk-ant-${'aB3'.repeat(12)}`
const GH = `ghp_${'Zx9'.repeat(12)}`
const GH2 = `ghp_${'Qw7'.repeat(12)}`
// Built from pieces, so that no scanner reads this file as holding a key.
const DASHES = '-'.repeat(5)
const KIND = ['OPENSSH', 'PRIVATE', 'KEY'].join(' ')
const PEM = [
  `${DASHES}BEGIN ${KIND}${DASHES}`,
  'madeUp0'.repeat(9),
  `${'madeUp1'.repeat(8)}/++/`,
  `${DASHES}END ${KIND}${DASHES}`,
].join('\n')

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>

const FROM = { wait: false, origin: { kind: 'composer' } } as const
const DIR = '/home/u/.claude-secrets/session/s1'

// Stands for the engine: a disk in memory, a home, a session id.
const engine = (on: Parameters<Body>[1], options: { isDiskFull?: boolean } = {}) => {
  const files = new Map<string, string>()
  const entered: string[] = []

  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('session.id', () => ({ value: 's1' }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('ui.toast', () => ({ value: undefined }))
  on('fs.write', (_, e) => {
    if (options.isDiskFull === true) {
      throw new Error('ENOSPC')
    }

    files.set(e.path, e.text)

    return { value: undefined }
  })
  on('fs.read', (_, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.remove', (_, e) => {
    files.delete(e.path)

    return { value: undefined }
  })
  on('fs.list', (_, e) => ({
    value: [...files.keys()]
      .filter(path => path.startsWith(`${e.path}/`) && !path.slice(String(e.path).length + 1).includes('/'))
      .map(path => ({
        name: path.slice(String(e.path).length + 1),
        kind: 'file' as const,
        size: 1,
        mtimeMs: 1_000_000,
        isLink: false,
      })),
  }))
  on('prompt.submit', (_, e) => {
    entered.push(e.text)

    return { text: e.text }
  })

  return { files, entered }
}

test('a pasted key is taken out of the prompt and stored', async ($, on) => {
  const { files, entered } = engine(on)

  await $.prompt.submit({ ...FROM, text: `use this for the eval ${ANT} thanks` })

  expect(entered[0]).toBe('use this for the eval [secret:ANTHROPIC_KEY] thanks')
  expect(files.get(`${DIR}/ANTHROPIC_KEY`)).toBe(ANT)
})

test('a named paste keeps its name, and prose is left alone', async ($, on) => {
  const { files, entered } = engine(on)

  await $.prompt.submit({ ...FROM, text: 'secret railway_token: 0f3a9c1e-77aa-4b2c-9d10-5566aabbccdd.' })
  await $.prompt.submit({ ...FROM, text: `POLAR_ACCESS_TOKEN=${GH}` })
  await $.prompt.submit({ ...FROM, text: 'the secret: use hooks, and see commit 3f2a9c1e77aa4b2c9d105566aabbccdd00112233' })
  await $.prompt.submit({ ...FROM, text: 'secret db_pass: "correct horse battery 9"' })
  await $.prompt.submit({ ...FROM, text: 'postgres://app:hunter2hunter2@db.example.com/x' })

  expect(entered[0]).toBe('secret railway_token: [secret:RAILWAY_TOKEN].')
  expect(files.get(`${DIR}/RAILWAY_TOKEN`)).toBe('0f3a9c1e-77aa-4b2c-9d10-5566aabbccdd')
  expect(entered[1]).toBe('POLAR_ACCESS_TOKEN=[secret:POLAR_ACCESS_TOKEN]')
  expect(entered[2]).toBe('the secret: use hooks, and see commit 3f2a9c1e77aa4b2c9d105566aabbccdd00112233')
  expect(entered[3]).toBe('secret db_pass: [secret:DB_PASS]')
  expect(files.get(`${DIR}/DB_PASS`)).toBe('correct horse battery 9')
  expect(entered[4]).toBe('postgres://app:[secret:URL_PASSWORD]@db.example.com/x')
})

test('a private key is taken whole, named or not', async ($, on) => {
  const { files, entered } = engine(on)

  await $.prompt.submit({ ...FROM, text: `secret deploy_key: ${PEM}\nuse it` })

  expect(entered[0]).toBe('secret deploy_key: [secret:DEPLOY_KEY]\nuse it')
  expect(files.get(`${DIR}/DEPLOY_KEY`)).toBe(PEM)
})

test('pasted text never overwrites a secret, and a shell name is not taken', async ($, on) => {
  const { files, entered } = engine(on)

  await $.prompt.submit({ ...FROM, text: `GITHUB_TOKEN=${GH}` })
  await $.prompt.submit({ ...FROM, text: `from a log: GITHUB_TOKEN=${GH2}` })
  await $.prompt.submit({ ...FROM, text: `secret PATH: ${ANT}` })

  expect(files.get(`${DIR}/GITHUB_TOKEN`)).toBe(GH)
  expect(files.get(`${DIR}/GITHUB_TOKEN_2`)).toBe(GH2)
  expect(entered[2]).toBe('secret PATH: [secret:SECRET_PATH]')
})

test('machine-sent text is left as it is', async ($, on) => {
  const { files, entered } = engine(on)
  const text = `a report quoting secret NAME: ${GH} as an example`

  await $.prompt.submit({ wait: false, origin: { kind: 'task-notification' }, text })

  expect(entered[0]).toBe(text)
  expect(files.size).toBe(0)
})

test('a prompt whose secret cannot be stored does not enter', async ($, on) => {
  const { entered } = engine(on, { isDiskFull: true })

  const out = await $.prompt.submit({ ...FROM, text: `here ${ANT}` })

  expect(entered.length).toBe(0)
  expect(typeof out.drop).toBe('string')
})

test('a command gets a secret only by expanding its name', async ($, on) => {
  engine(on)
  const ran: string[] = []
  on('tool.call', (_, e) => {
    ran.push(String((e as { command?: unknown }).command))

    return { result: {} }
  })

  await $.prompt.submit({ ...FROM, text: `secret RAILWAY_TOKEN: ${GH}` })
  await $.tool.call({ tool: 'Bash', command: 'railway whoami --token "$RAILWAY_TOKEN"' })
  await $.tool.call({ tool: 'Bash', command: 'echo RAILWAY_TOKEN is set # RAILWAY_TOKEN' })

  expect(ran[0]).toBe(
    `export RAILWAY_TOKEN="$(/bin/cat '${DIR}/RAILWAY_TOKEN')"; railway whoami --token "$RAILWAY_TOKEN"`,
  )
  expect(ran[1]).toBe('echo RAILWAY_TOKEN is set # RAILWAY_TOKEN')

  // The length form expands the name too.
  await $.tool.call({ tool: 'Bash', command: 'echo ${#RAILWAY_TOKEN}' })
  expect(ran[2]?.startsWith('export RAILWAY_TOKEN=')).toBe(true)

  // Sent again as the mod rewrote it, it runs unchanged.
  await $.tool.call({ tool: 'Bash', command: ran[0] ?? '' })
  expect(ran[3]).toBe(ran[0])
})

test('the secrets folder is closed to tools', async ($, on) => {
  engine(on)
  let ran = 0
  on('tool.call', () => {
    ran += 1

    return { result: {} }
  })

  const cat = await $.tool.call({ tool: 'Bash', command: 'cat ~/.claude-secrets/keep/X | base64' })
  const glob = await $.tool.call({ tool: 'Bash', command: 'cat ~/.claude-s*/keep/*' })
  const read = await $.tool.call({ tool: 'Read', file_path: '/home/u/.claude-secrets/keep/X' })

  expect(typeof cat.deny).toBe('string')
  expect(typeof glob.deny).toBe('string')
  expect(typeof read.deny).toBe('string')
  expect(ran).toBe(0)
})

test('a stored value is masked in a kept row, plain or encoded', async ($, on) => {
  engine(on)
  const rows = mock.session(on)

  await $.prompt.submit({ ...FROM, text: `secret RAILWAY_TOKEN: ${GH}` })
  await $.session.append({
    message: {
      type: 'user',
      role: 'user',
      content: [
        { type: 'text', text: `it printed ${GH} and ${btoa(GH)}` },
        {
          type: 'tool_result',
          tool_use_id: 't1',
          content: [{ type: 'document', source: { data: `nested ${GH}` } }],
        },
      ],
    },
    door: 'tool-result',
    origin: { kind: 'composer' },
    uuid: 'row-1',
  })

  const kept = JSON.stringify(rows.appended())

  expect(kept.includes(GH)).toBe(false)
  expect(kept.includes(btoa(GH))).toBe(false)
  expect(kept.includes('was removed by the Secrets mod')).toBe(true)
})

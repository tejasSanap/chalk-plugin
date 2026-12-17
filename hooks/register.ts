// The Claude Code side: gives Claude its drawing tools, types the board's questions into the chat, and keeps the shared folder.
// There is no server and no MCP: the board's website opens the same folder. ../lib/chalk.js is built from src/ by build.mjs.
import type { Register } from 'claude-code'
import { basename, CHANGE, changeInput, check, COMPARE, compareInput, createCore, folderOf, INSTRUCTIONS, openTopics, put, RELEASE, schemaOf, SHOW, showInput } from '../lib/chalk.js'
import type { Alive, Core, Files, Posted } from '../lib/chalk.js'

const LOOK = 400 // ms between two looks into the inbox
const BEAT = 2000 // ms between two signs of life
const DEAD = 8000 // ms without one, and the chat has ended
const DAY = 24 * 3600_000
const SITE = "https://chalk-board.pages.dev/" // where the board is; pack.mjs puts the real address here
const README = `This folder connects the Chalk website with Claude Code on this computer.
It holds your pictures, your questions and Claude's answers. There is no code from your projects in it.

boards/  your pictures, one folder per project
chats/   what each running Claude Code chat and the website tell each other

You can delete it: you lose the pictures, and it is made again with the next chat.
`

export const register: Register = (on) => {
  let core: Core | undefined, open: ((always?: boolean) => Promise<string>) | undefined, finish: (() => Promise<void>) | undefined
  let guided = false // Claude has the rules of the board. They come with the first use of it: a chat that never chalks never reads them.
  const guide = () => { guided = true; return INSTRUCTIONS }
  const asked: string[] = [] // after /chalk: a command may not submit a prompt itself, so the next look does

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const log = (text: string) => void $.ui.log(text, { to: 'debug' })
    const files: Files = {
      read: (path) => $.fs.read(path), write: (path, text) => $.fs.write(path, text), rename: (from, to) => $.fs.rename(from, to),
      remove: (path) => $.fs.remove(path), list: (path) => $.fs.list(path),
    }
    const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '.'
    const folder = (await $.env.get('CHALK_FOLDER')) ?? `${home}/chalk`
    const me = (await $.session.id()).replace(/[^\w-]/g, '-'), chats = `${folder}/chats`, here = `${chats}/${me}`, began = Date.now()

    // ---- Who else is there ----

    const alive = new Set<string>([me])
    const lookAround = async (clean = false) => {
      const found = new Set<string>([me])
      for (const { name, kind } of await files.list(chats).catch(() => [])) {
        if (kind !== 'dir' && kind !== 'directory') continue
        if (name === me) continue
        const sign = await files.read(`${chats}/${name}/alive.json`).then((text) => JSON.parse(text) as Alive, () => undefined)
        if (sign && Date.now() - sign.at < DEAD) found.add(name)
        else if (clean && Date.now() - (sign?.began ?? 0) > DAY) await sweep(`${chats}/${name}`)
      }
      alive.clear()
      for (const name of found) alive.add(name)
    }
    const sweep = async (dir: string) => {
      for (const { name, kind } of await files.list(dir).catch(() => [])) {
        if (kind === 'dir' || kind === 'directory') await sweep(`${dir}/${name}`)
        else await files.remove(`${dir}/${name}`).catch(() => {})
      }
      await files.remove(dir).catch(() => {})
    }

    await put(files, `${folder}/chalk.json`, JSON.stringify({ app: 'chalk', version: 1 }))
    await files.write(`${folder}/README.txt`, README)
    await files.write(`${here}/inbox/.keep`, '') // so that there is a folder to look into
    await lookAround(true)
    const topics = openTopics(files, `${folder}/boards/${folderOf(e.cwd)}`, me, (chat) => alive.has(chat), log)
    await topics.look()

    // ---- What the page reads ----

    let dirty = true, writing: Promise<void> | undefined, beat = 0, ended = false
    const write = () => (writing ??= (async () => {
      while (!ended && (dirty || Date.now() - beat >= BEAT)) {
        const screen = now.screen()
        if (dirty) { dirty = false; await put(files, `${here}/screen.json`, JSON.stringify(screen)) }
        beat = Date.now()
        await put(files, `${here}/alive.json`, JSON.stringify({ id: me, name: basename(e.cwd), project: e.cwd, at: beat, began, n: screen.n, release: RELEASE } satisfies Alive))
      }
    })().catch((error) => { dirty = true; log(`could not write: ${(error as Error).message}`) }).finally(() => { writing = undefined }))

    // ---- The website ----

    const isShown = async () => {
      const page = await files.read(`${here}/page.json`).then((text) => JSON.parse(text) as { at: number; hidden: boolean }, () => undefined)
      return !!page && Date.now() - page.at < (page.hidden ? 90_000 : 9000) // the browser slows down a page that is not looked at
    }
    let opened = 0
    open = async (always = false) => {
      if (!always && (Date.now() - opened < 10_000 || (await isShown()))) return 'open'
      opened = Date.now()
      // On this computer the board may not be running, and that is worth saying. Online it is for the browser to find out: some networks let
      // the browser through and not the terminal.
      if (SITE.startsWith('http://localhost') && !(await $.http.fetch(SITE, { timeoutMs: 3000 }).then((r) => r.ok, () => false))) return 'unreachable'
      const url = `${SITE}#chat=${me}`, { sysname } = await $.session.machine()
      await $.process.run(/^win/i.test(sysname) ? ['cmd', '/c', 'start', '', url] : /^darwin/i.test(sysname) ? ['open', url] : ['xdg-open', url]).catch((error) => log(`could not open the browser: ${error.message}`))
      return 'open'
    }

    const now = core = createCore({
      me, project: e.cwd, topics, isAlive: (chat) => alive.has(chat), log,
      changed: () => { dirty = true; void write() },
      submit: (text) => void $.prompt.submit({ text, asUser: true }),
      check: (state) => check(state, async (path) => (await $.fs.exists(path)) ? await $.fs.read(path).catch(() => null) : undefined),
      open: () => void (async () => { if ((await $.env.get('CHALK_NO_OPEN')) !== '1') await open!() })().catch((error) => log(`open: ${error.message}`)),
    })

    // ---- Claude's tools. They only draw on the board, so they are there from the start and ask for nothing. ----

    await $.tool.register({ name: 'show', description: SHOW, inputSchema: schemaOf(showInput), isDeferred: false })
    await $.tool.register({ name: 'change', description: CHANGE, inputSchema: schemaOf(changeInput), isDeferred: false })
    await $.tool.register({ name: 'compare', description: COMPARE, inputSchema: schemaOf(compareInput), isDeferred: false })
    await $.command.register({ name: 'chalk', description: 'Draw it on the board: /chalk how does login work. Alone, it opens the board.', argumentHint: '[what to draw]' })

    // ---- The inbox ----

    let busy = false, looked = Date.now()
    const look = async () => {
      const letters = (await files.list(`${here}/inbox`).catch(() => [])).map(({ name }) => name).filter((name) => /^\d[\w-]*\.json$/.test(name)).sort()
      if (letters.length || Date.now() - looked > 1500) {
        looked = Date.now()
        await lookAround()
        if (await topics.look()) now.reloaded()
      }
      for (const name of letters) {
        const path = `${here}/inbox/${name}`, text = await files.read(path)
        await files.remove(path) // first, so that a bad one is not read for ever
        try {
          const post = JSON.parse(text) as Posted
          if (typeof post?.client === 'string' && typeof post.n === 'number' && typeof post.message?.type === 'string') now.onPage(post)
        } catch (error) { log(`from the page: ${(error as Error).message}`) }
      }
      await write()
    }
    await write()
    const timer = $.clock.every(LOOK, async () => {
      if (busy || ended) return
      busy = true
      for (const text of asked.splice(0)) void $.prompt.submit({ text, asUser: true })
      try { await look() } catch (error) { log(`inbox: ${(error as Error).message}`) } finally { busy = false }
    })
    finish = async () => {
      ended = true
      timer.cancel()
      await writing
      await topics.settled()
      await put(files, `${here}/alive.json`, JSON.stringify({ id: me, name: basename(e.cwd), project: e.cwd, at: 0, began, n: now.screen().n, release: RELEASE } satisfies Alive))
    }
    return started
  })
  on('session.end', async ($, e, next) => {
    if (e.reason !== 'clear' && e.reason !== 'resume') await finish?.() // after those two this chat goes on
    return next(e)
  })

  // ---- The tools ----

  const serve = async (name: string, e: object) => {
    const { text, isError } = core ? await core.tool(name, e) : { text: 'The board is not ready yet. Try again.', isError: true }
    return isError ? { deny: text } : { result: guided ? text : `${text}\n\n${guide()}` }
  }
  on('tool.call', { tool: 'mcp__chalk__show' }, (_, e) => serve('show', e))
  on('tool.call', { tool: 'mcp__chalk__change' }, (_, e) => serve('change', e))
  on('tool.call', { tool: 'mcp__chalk__compare' }, (_, e) => serve('compare', e))
  on('command.run', { command: 'chalk' }, async (_, e) => {
    const words = e.args.trim()
    if (words) { // it goes on as the developer's own prompt; drawing opens the board
      const tell = core?.typed(words)
      asked.push(`Chalk this on the board: ${words}${tell ? `\n\n${tell}` : ''}`)
      return { text: 'Chalking it. The board opens by itself.', context: [guide()] }
    }
    const how = await open?.(true)
    return { text: how === 'open' ? `The board is open in your browser: ${SITE}` : `The board's website does not answer: ${SITE}` }
  })
  on('session.compact', ($, e, next) => { guided = false; return next(e) }) // what was said before may be gone

  // ---- What the chat is doing. Nothing here may ever stop it, but for an edit while a design is being agreed. ----

  on('prompt.submit', ($, e, next) => {
    if (e.origin.kind === 'plugin' || e.isMeta) return next(e)
    const tell = [!guided && /\bchalk\b/i.test(e.text) && guide(), core?.typed(e.text)].filter((t) => typeof t === 'string' && t !== '') as string[]
    return next(tell.length ? { ...e, context: [...(e.context ?? []), ...tell] } : e)
  })
  on('turn.start', ($, e, next) => { if (!e.agentId) core?.begin(e.text); return next(e) })
  on('turn.complete', ($, e, next) => {
    if (!e.agentId) core?.end(e.isAborted ? 'Stopped.' : e.answer || (e.reason === 'answer' ? 'Done.' : 'Claude could not finish this. The terminal says why.'))
    return next(e)
  })
  on('session.state', ($, e, next) => { if (e.status === 'waiting') core?.waiting(); return next(e) })
  on('tool.call', async ($, e, next) => {
    const call = { tool: String(e.tool), input: e as unknown as Record<string, unknown> }
    const no = core?.refuse(call)
    if (no) return { deny: no }
    core?.calling(call)
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) core?.called(call)
    return ran
  }).catch(($, e, next) => next(e))
}

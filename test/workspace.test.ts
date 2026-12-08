import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LinkWorkspace } from '../src/workspace.js'
import type { WorkspaceEntityLike, WorkspaceRegistryLike } from '../src/workspace.js'

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'link-workspace-'))
}

function makeRegistry(calls: Array<[string, string | undefined]>, registered?: Map<string, WorkspaceEntityLike>): WorkspaceRegistryLike {
  return {
    async create(target, title) {
      calls.push([target, title])
      return { id: 'w1', path: target, title: title ?? '' }
    },
    async resolveByPath(target) {
      return registered?.get(target)
    },
  }
}

test('autoWorkspace 关闭且无 cwd 时使用 DSH 默认目录', async () => {
  const calls: Array<[string, string | undefined]> = []
  const workspace = new LinkWorkspace({
    cwd: '',
    enabled: false,
    directory: path.join(tempDir(), 'link'),
    title: 'Link',
    registry: () => makeRegistry(calls),
    log: () => {},
  })
  assert.equal(await workspace.resolveTarget(), undefined)
  assert.deepEqual(calls, [])
})

test('未注册的显式 cwd 直接用 cwd', async () => {
  const calls: Array<[string, string | undefined]> = []
  const explicit = path.join(tempDir(), 'custom')
  const workspace = new LinkWorkspace({
    cwd: explicit,
    enabled: true,
    directory: path.join(tempDir(), 'link'),
    title: 'Link',
    registry: () => makeRegistry(calls),
    log: () => {},
  })
  assert.deepEqual(await workspace.resolveTarget(), { cwd: explicit })
  assert.deepEqual(calls, [])
})

test('显式 cwd 是已注册工区时改用 workspaceId，让 DSH 自动挂接', async () => {
  const explicit = path.join(tempDir(), 'custom')
  const registered = new Map<string, WorkspaceEntityLike>([[explicit, { id: 'w9', path: explicit, title: 'Custom' }]])
  const workspace = new LinkWorkspace({
    cwd: explicit,
    enabled: true,
    directory: path.join(tempDir(), 'link'),
    title: 'Link',
    registry: () => makeRegistry([], registered),
    log: () => {},
  })
  assert.deepEqual(await workspace.resolveTarget(), { workspaceId: 'w9' })
})

test('自动创建目录并注册 Link 工区，返回 workspaceId', async () => {
  const directory = path.join(tempDir(), 'link')
  const seen: Array<[string, string | undefined]> = []
  const workspace = new LinkWorkspace({
    cwd: '',
    enabled: true,
    directory,
    title: 'Link',
    registry: () => makeRegistry(seen),
    log: () => {},
  })
  assert.deepEqual(await workspace.resolveTarget(), { workspaceId: 'w1' })
  assert.ok(fs.statSync(directory).isDirectory())
  assert.deepEqual(seen, [[directory, 'Link']])
})

test('启动时把已映射的旧会话补挂到工区', async () => {
  const attached: string[] = []
  const directory = path.join(tempDir(), 'link')
  const entity: WorkspaceEntityLike = {
    id: 'w1',
    path: directory,
    title: 'Link',
    async attachSession(sessionId) { attached.push(sessionId) },
  }
  const workspace = new LinkWorkspace({
    cwd: '',
    enabled: true,
    directory,
    title: 'Link',
    registry: () => ({ async create() { return entity } }),
    log: () => {},
  })
  await workspace.attachExisting(['s1', 's2', ''])
  assert.deepEqual(attached, ['s1', 's2'])
})

test('没有 workspaceRegistry 时回退默认目录且只告警一次', async () => {
  const logs: string[] = []
  const workspace = new LinkWorkspace({
    cwd: '',
    enabled: true,
    directory: path.join(tempDir(), 'link'),
    title: 'Link',
    registry: () => undefined,
    log: message => { logs.push(message) },
  })
  assert.equal(await workspace.resolveTarget(), undefined)
  assert.equal(await workspace.resolveTarget(), undefined)
  assert.equal(logs.length, 1)
})

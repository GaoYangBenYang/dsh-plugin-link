import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LinkWorkspace } from '../src/workspace.js'
import type { WorkspaceRegistryLike } from '../src/workspace.js'

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'link-workspace-'))
}

test('autoWorkspace 关闭且无 cwd 时使用 DSH 默认目录', async () => {
  const calls: string[] = []
  const registry: WorkspaceRegistryLike = {
    async create(target) {
      calls.push(target)
      return { id: 'w1', path: target, title: 'Link' }
    },
  }
  const workspace = new LinkWorkspace({
    cwd: '',
    enabled: false,
    directory: path.join(tempDir(), 'link'),
    title: 'Link',
    registry: () => registry,
    log: () => {},
  })
  assert.equal(await workspace.resolve(), undefined)
  assert.deepEqual(calls, [])
})

test('显式 cwd 优先，且不创建工区', async () => {
  const calls: string[] = []
  const explicit = path.join(tempDir(), 'custom')
  const workspace = new LinkWorkspace({
    cwd: explicit,
    enabled: true,
    directory: path.join(tempDir(), 'link'),
    title: 'Link',
    registry: () => ({
      async create(target) {
        calls.push(target)
        return { id: 'w1', path: target, title: 'Link' }
      },
    }),
    log: () => {},
  })
  assert.equal(await workspace.resolve(), explicit)
  assert.deepEqual(calls, [])
})

test('自动创建目录并注册 Link 工区，返回工区规范路径', async () => {
  const directory = path.join(tempDir(), 'link')
  const seen: Array<[string, string | undefined]> = []
  const workspace = new LinkWorkspace({
    cwd: '',
    enabled: true,
    directory,
    title: 'Link',
    registry: () => ({
      async create(target, title) {
        seen.push([target, title])
        return { id: 'w1', path: target, title: title ?? '' }
      },
    }),
    log: () => {},
  })
  assert.equal(await workspace.resolve(), directory)
  assert.ok(fs.statSync(directory).isDirectory())
  assert.deepEqual(seen, [[directory, 'Link']])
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
  assert.equal(await workspace.resolve(), undefined)
  assert.equal(await workspace.resolve(), undefined)
  assert.equal(logs.length, 1)
})

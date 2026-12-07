import test from 'node:test'
import assert from 'node:assert/strict'
import { charLength, progressLine, splitText, stripMarkdown } from '../src/render.js'

test('splitText 每段都不超过上限且不丢内容', () => {
  const text = `${'A'.repeat(50)}\n\n${'B'.repeat(50)}\n\n${'C'.repeat(50)}`
  const chunks = splitText(text, 60)
  assert.ok(chunks.length >= 3)
  for (const chunk of chunks) assert.ok(charLength(chunk) <= 60, `超限：${charLength(chunk)}`)
  assert.equal(chunks.join('').replace(/\s/g, '').length, 150)
})

test('splitText 优先在中文句末切分', () => {
  const sentence = `${'甲'.repeat(30)}。`
  const chunks = splitText(sentence.repeat(6), 80)
  for (const chunk of chunks.slice(0, -1)) assert.ok(chunk.endsWith('。'))
})

test('splitText 空输入返回空数组', () => {
  assert.deepEqual(splitText('   ', 100), [])
})

test('stripMarkdown 去掉围栏与强调，保留代码内容', () => {
  const input = '## 标题\n**加粗** 与 `行内`\n```js\nconst a = 1\n```\n[链接](https://example.com)'
  const output = stripMarkdown(input)
  assert.ok(!output.includes('##'))
  assert.ok(!output.includes('**'))
  assert.ok(!output.includes('```'))
  assert.ok(output.includes('const a = 1'))
  assert.ok(output.includes('链接 (https://example.com)'))
})

test('progressLine 把常见工具映射成中文', () => {
  assert.equal(progressLine('read'), '正在读取文件')
  assert.equal(progressLine('bash'), '正在执行命令')
  assert.equal(progressLine('some_tool'), '正在执行 some_tool')
})

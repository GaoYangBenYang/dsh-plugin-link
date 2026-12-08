import test from 'node:test'
import assert from 'node:assert/strict'
import { charLength, effectSummary, plainSummary, progressDetail, progressLine, splitText, stripMarkdown, toolLabel } from '../src/render.js'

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

test('progressDetail 带上具体命令、文件与查询', () => {
  assert.equal(progressDetail('bash', '{"command":"npm test"}'), '正在执行命令：npm test')
  assert.equal(progressDetail('read', '{"path":"src/bridge.ts"}'), '正在读取文件：bridge.ts')
  assert.equal(progressDetail('read', '{"path":"C:\\\\Repositories\\\\C\\\\dsh-plugin-link\\\\README.md"}'), '正在读取文件：README.md')
  assert.equal(progressDetail('grep', '{"pattern":"context_token"}'), '正在搜索内容：context_token')
  assert.equal(progressDetail('bash', '{"command":"curl -H \\"Authorization: Bearer abcdefgh\\""}'), '正在执行命令：curl -H "Authorization: ***"')
  assert.equal(progressDetail('bash', 'not-json'), '正在执行命令')
})

test('plainSummary 把 Markdown 表格转成可读行，不留下分隔线', () => {
  const input = '结果：\n| 项 | 结果 |\n|---|---|\n| 井头 | 15 口井 |\n| 套管 | 已导入 |'
  const output = plainSummary(input, 400)
  assert.ok(output.includes('项：井头；结果：15 口井'), output)
  assert.ok(output.includes('项：套管；结果：已导入'), output)
  assert.ok(!output.includes('|---'), output)
})

test('plainSummary 在句末截断并加省略号', () => {
  const output = plainSummary(`${'甲'.repeat(400)}。尾部`, 120)
  assert.ok(charLength(output) <= 121)
  assert.ok(output.endsWith('…'))
})

test('toolLabel 与 effectSummary 描述命令产生的效果', () => {
  assert.equal(toolLabel('bash', '{"command":"npm test"}'), 'npm test')
  assert.equal(effectSummary('bash', '58 项通过', false), '58 项通过')
  assert.equal(effectSummary('bash', 'line1\nline2', false), 'line1（共 2 行）')
  assert.equal(effectSummary('read', 'a\nb\nc', false), '3 行')
  assert.equal(effectSummary('edit', 'The file C:\\x\\README.md has been updated successfully.', false), '')
  assert.equal(effectSummary('bash', '', true, 'permission denied'), '失败：permission denied')
})

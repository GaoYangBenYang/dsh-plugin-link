/**
 * 出站文本的清洗与分片。聊天平台按纯文本展示，长回答必须分片。
 */

/**
 * 去掉常见的 Markdown 记号，保留代码内容与可读结构。
 * 表格转成「列名：值；列名：值」的行，聊天里比原始 `|` 表格可读。
 */
export function stripMarkdown(input: string): string {
  let text = String(input ?? '')
  text = convertMarkdownTables(text)
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code: string) => code.trimEnd())
  text = text.replace(/~~~[^\n]*\n([\s\S]*?)~~~/g, (_, code: string) => code.trimEnd())
  text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt: string, url: string) => `[图片${alt ? `: ${alt}` : ''}] ${url}`)
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, url: string) => (label === url ? url : `${label} (${url})`))
  text = text.replace(/^#{1,6}\s+/gm, '')
  text = text.replace(/^\s*>\s?/gm, '')
  text = text.replace(/^\s*([-*_])\s*\1\s*\1[\s\S]*?$/gm, '')
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1')
  text = text.replace(/__([^_]+)__/g, '$1')
  text = text.replace(/`([^`\n]+)`/g, '$1')
  text = text.replace(/\n{3,}/g, '\n\n')
  return text.trim()
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
}

function isTableSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell))
}

function convertMarkdownTables(input: string): string {
  const lines = input.split('\n')
  const output: string[] = []
  let index = 0
  while (index < lines.length) {
    if (!/^\s*\|.*\|\s*$/.test(lines[index])) {
      output.push(lines[index])
      index += 1
      continue
    }
    const block: string[] = []
    while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) {
      block.push(lines[index])
      index += 1
    }
    const rows = block.map(splitTableRow).filter(cells => !isTableSeparator(cells))
    if (rows.length === 0) continue
    if (rows.length === 1) {
      output.push(rows[0].join(' | '))
      continue
    }
    const header = rows[0]
    for (const cells of rows.slice(1)) {
      const parts = cells
        .map((cell, column) => (header[column] === undefined || header[column] === '' ? cell : `${header[column]}：${cell}`))
        .filter(part => part !== '')
      if (parts.length > 0) output.push(parts.join('；'))
    }
  }
  return output.join('\n')
}

/** 通知摘要：表格转行、压掉多余空白，并在句末/行末截断，避免切在半行表格里。 */
export function plainSummary(input: string, maxChars = 400): string {
  const text = stripMarkdown(String(input ?? ''))
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text === '') return ''
  if (charLength(text) <= maxChars) return text
  const sliced = takeCodePoints(text, maxChars)
  let cut = Math.max(sliced.lastIndexOf('\n'), sliced.lastIndexOf('。'), sliced.lastIndexOf('；'), sliced.lastIndexOf('. '))
  if (cut < maxChars * 0.5) cut = maxChars
  return `${sliced.slice(0, cut).trimEnd()}…`
}

function parseToolArguments(raw: string): Record<string, unknown> | undefined {
  const text = String(raw ?? '').trim()
  if (text === '') return undefined
  try {
    const parsed = JSON.parse(text) as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

function firstString(args: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = args[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

function clipDetail(value: string, max = 80): string {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim()
  return charLength(clean) <= max ? clean : `${takeCodePoints(clean, max)}…`
}

/** 只显示路径最后一段，避免把本机绝对路径发进聊天。 */
function displayPath(value: string): string {
  const parts = String(value ?? '').split(/[\\/]/).filter(Boolean)
  return parts.length === 0 ? String(value ?? '') : parts[parts.length - 1]
}

function sanitizeDetail(value: string): string {
  return String(value ?? '')
    .replace(/\bAuthorization\s*:\s*Bearer\s+[^\s"]+/gi, 'Authorization: ***')
    .replace(/\bBearer\s+[^\s"]+/gi, 'Bearer ***')
    .replace(/\b(token|secret|password|passwd|api[_-]?key)\b\s*[:=]\s*[^\s"]+/gi, '$1=***')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})/g, 'sk-***')
}

/** 进度提示带上具体命令/文件/查询，而不是只报工具类别。 */
interface ResolvedToolDetail {
  base: string
  detail: string
}

function resolveToolDetail(toolName: string, argumentsJson: string): ResolvedToolDetail {
  const name = String(toolName ?? '')
  const base = progressLine(name)
  const args = parseToolArguments(argumentsJson)
  if (args === undefined) return { base, detail: '' }
  const lower = name.toLowerCase()
  const command = firstString(args, ['command', 'cmd', 'script', 'commandLine', 'command_line'])
  const path = firstString(args, ['path', 'file_path', 'filePath', 'file', 'filename', 'target'])
  const pattern = firstString(args, ['pattern', 'query', 'q', 'search', 'regex'])
  const url = firstString(args, ['url', 'uri'])
  const description = firstString(args, ['description', 'label', 'summary'])
  let detail: string | undefined
  if (/^(bash|pwsh|shell|terminal|exec)/i.test(lower)) detail = command
  else if (/^(read|view|open|write|edit|apply_patch|create)/i.test(lower)) detail = path === undefined ? undefined : displayPath(path)
  else if (/^(grep|search|find)/i.test(lower)) detail = pattern
  else if (/^(glob|list|ls)/i.test(lower)) detail = pattern ?? path
  else if (/^(web_search|search_web)/i.test(lower)) detail = pattern
  else if (/^(web_fetch|fetch)/i.test(lower)) detail = url
  else if (/^(task|subagent|workflow)/i.test(lower)) detail = description
  else detail = command ?? path ?? pattern ?? url
  if (detail === undefined || detail.trim() === '') return { base, detail: '' }
  return { base, detail: clipDetail(sanitizeDetail(detail)) }
}

/** 进度文案：类别 + 具体命令/文件/查询。 */
export function progressDetail(toolName: string, argumentsJson: string): string {
  const resolved = resolveToolDetail(toolName, argumentsJson)
  return resolved.detail === '' ? resolved.base : `${resolved.base}：${resolved.detail}`
}

/** 命令/文件/查询的可读标签，用于「效果」行。 */
export function toolLabel(toolName: string, argumentsJson: string): string {
  const resolved = resolveToolDetail(toolName, argumentsJson)
  return resolved.detail === '' ? String(toolName ?? '') || resolved.base : resolved.detail
}

/** 工具结果的简短效果：成功给结果摘要，失败给原因。 */
export function effectSummary(toolName: string, resultText: string, isError: boolean, reason = ''): string {
  const name = String(toolName ?? '')
  const lower = name.toLowerCase()
  const lines = String(resultText ?? '')
    .split('\n')
    .map(line => stripMarkdown(line).trim())
    .filter(line => line !== '')
  const first = clipDetail(sanitizeDetail(lines[0] ?? ''), 60)
  if (isError) return `失败：${clipDetail(sanitizeDetail(reason || first || '工具返回错误'), 60)}`
  if (/^(read|view|open)/i.test(lower)) return lines.length > 0 ? `${lines.length} 行` : ''
  // 文件修改的原始结果常是英文长句，不原样转发；✓ 本身已经说明成功。
  if (/^(write|edit|apply_patch|create)/i.test(lower)) return ''
  if (/^(grep|search|find)/i.test(lower)) return lines.length > 0 ? `匹配 ${lines.length} 行` : '无匹配'
  if (/^(glob|list|ls)/i.test(lower)) return lines.length > 0 ? `列出 ${lines.length} 项` : ''
  if (/^(bash|pwsh|shell|terminal|exec)/i.test(lower)) {
    if (lines.length === 0) return '无输出'
    return lines.length > 1 ? `${first}（共 ${lines.length} 行）` : first
  }
  if (/^(web_search|search_web)/i.test(lower)) return ''
  if (/^(web_fetch|fetch)/i.test(lower)) return ''
  return ''
}

function takeCodePoints(text: string, limit: number): string {
  const points = Array.from(text)
  return points.length <= limit ? text : points.slice(0, limit).join('')
}

export function charLength(text: string): number {
  return Array.from(String(text ?? '')).length
}

/**
 * 把一段文本切成不超过 maxChars 的片段，优先段落、换行与句末标点。
 */
export function splitText(input: string, maxChars: number): string[] {
  const limit = Math.max(100, Number(maxChars) || 1800)
  const text = String(input ?? '').trim()
  if (text === '') return []
  if (charLength(text) <= limit) return [text]

  const chunks: string[] = []
  let rest = text
  while (charLength(rest) > limit) {
    const window = takeCodePoints(rest, limit)
    let cut = -1
    for (const separator of ['\n\n', '\n', '。', '！', '？', '；', '. ', '! ', '? ', '; ']) {
      const index = window.lastIndexOf(separator)
      if (index > limit * 0.4) {
        cut = index + separator.length
        break
      }
    }
    if (cut <= 0) cut = limit
    chunks.push(window.slice(0, cut).trim())
    rest = rest.slice(cut).trimStart()
  }
  if (rest !== '') chunks.push(rest)
  return chunks.filter(Boolean)
}

/** 工具名到一句进度提示。 */
export function progressLine(toolName: string): string {
  const name = String(toolName ?? '')
  const table: Array<[RegExp, string]> = [
    [/^(read|view|open)/i, '正在读取文件'],
    [/^(write|edit|apply_patch|create)/i, '正在修改文件'],
    [/^(bash|pwsh|shell|terminal|exec)/i, '正在执行命令'],
    [/^(grep|search|find)/i, '正在搜索内容'],
    [/^(glob|list|ls)/i, '正在查找文件'],
    [/^(web_search|search_web)/i, '正在联网搜索'],
    [/^(web_fetch|fetch)/i, '正在抓取网页'],
    [/^(task|subagent|workflow)/i, '正在处理子任务'],
    [/^(ask_user_question|askuserquestion)/i, '需要你确认'],
    [/^(browser|playwright|computer)/i, '正在操作界面'],
  ]
  for (const [pattern, label] of table) {
    if (pattern.test(name)) return label
  }
  return name === '' ? '正在处理' : `正在执行 ${name}`
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest === 0 ? `${minutes} 分钟` : `${minutes} 分 ${rest} 秒`
}

/** 日志里脱敏：只保留可辨识的短标识。 */
export function shortId(value: string, keep = 6): string {
  const text = String(value ?? '')
  if (text.length <= keep * 2) return text
  return `${text.slice(0, keep)}…${text.slice(-keep)}`
}

/**
 * 出站文本的清洗与分片。聊天平台按纯文本展示，长回答必须分片。
 */
/** 去掉常见的 Markdown 记号，保留代码内容与可读结构。 */
export function stripMarkdown(input) {
    let text = String(input ?? '');
    text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code) => code.trimEnd());
    text = text.replace(/~~~[^\n]*\n([\s\S]*?)~~~/g, (_, code) => code.trimEnd());
    text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt, url) => `[图片${alt ? `: ${alt}` : ''}] ${url}`);
    text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, url) => (label === url ? url : `${label} (${url})`));
    text = text.replace(/^#{1,6}\s+/gm, '');
    text = text.replace(/^\s*>\s?/gm, '');
    text = text.replace(/^\s*([-*_])\s*\1\s*\1[\s\S]*?$/gm, '');
    text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
    text = text.replace(/__([^_]+)__/g, '$1');
    text = text.replace(/`([^`\n]+)`/g, '$1');
    text = text.replace(/\n{3,}/g, '\n\n');
    return text.trim();
}
function takeCodePoints(text, limit) {
    const points = Array.from(text);
    return points.length <= limit ? text : points.slice(0, limit).join('');
}
export function charLength(text) {
    return Array.from(String(text ?? '')).length;
}
/**
 * 把一段文本切成不超过 maxChars 的片段，优先段落、换行与句末标点。
 */
export function splitText(input, maxChars) {
    const limit = Math.max(100, Number(maxChars) || 1800);
    const text = String(input ?? '').trim();
    if (text === '')
        return [];
    if (charLength(text) <= limit)
        return [text];
    const chunks = [];
    let rest = text;
    while (charLength(rest) > limit) {
        const window = takeCodePoints(rest, limit);
        let cut = -1;
        for (const separator of ['\n\n', '\n', '。', '！', '？', '；', '. ', '! ', '? ', '; ']) {
            const index = window.lastIndexOf(separator);
            if (index > limit * 0.4) {
                cut = index + separator.length;
                break;
            }
        }
        if (cut <= 0)
            cut = limit;
        chunks.push(window.slice(0, cut).trim());
        rest = rest.slice(cut).trimStart();
    }
    if (rest !== '')
        chunks.push(rest);
    return chunks.filter(Boolean);
}
/** 工具名到一句进度提示。 */
export function progressLine(toolName) {
    const name = String(toolName ?? '');
    const table = [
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
    ];
    for (const [pattern, label] of table) {
        if (pattern.test(name))
            return label;
    }
    return name === '' ? '正在处理' : `正在执行 ${name}`;
}
export function formatDuration(ms) {
    const seconds = Math.max(0, Math.round(ms / 1000));
    if (seconds < 60)
        return `${seconds} 秒`;
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return rest === 0 ? `${minutes} 分钟` : `${minutes} 分 ${rest} 秒`;
}
/** 日志里脱敏：只保留可辨识的短标识。 */
export function shortId(value, keep = 6) {
    const text = String(value ?? '');
    if (text.length <= keep * 2)
        return text;
    return `${text.slice(0, keep)}…${text.slice(-keep)}`;
}

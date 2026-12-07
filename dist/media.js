/**
 * 入站图片的下载、类型嗅探与解密。只接受 DSH 图片附件支持的四种格式。
 */
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
/** 按魔数判断图片类型；不认识的返回 undefined。 */
export function sniffMediaType(buffer) {
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
        return 'image/jpeg';
    if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47)
        return 'image/png';
    if (buffer.length >= 6 && buffer.toString('ascii', 0, 3) === 'GIF')
        return 'image/gif';
    if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP')
        return 'image/webp';
    return undefined;
}
/** 下载一张图片并转成 base64；超过上限视为失败。 */
export async function downloadImage(url, { timeoutMs = 20_000 } = {}) {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok)
        throw new Error(`下载图片失败：HTTP ${response.status}`);
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > MAX_IMAGE_BYTES)
        throw new Error('图片超过 20 MiB 上限');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_IMAGE_BYTES)
        throw new Error('图片超过 20 MiB 上限');
    const mediaType = sniffMediaType(buffer);
    if (mediaType === undefined)
        throw new Error('不支持的图片格式');
    return { mediaType, data: buffer.toString('base64'), name: 'image' };
}
/**
 * 解析 iLink 的 aes_key：可能是 base64(16 字节)，也可能是 32 位 hex。
 */
export function parseAesKey(input) {
    const text = String(input ?? '').trim();
    if (text === '')
        return undefined;
    if (/^[0-9a-fA-F]{32}$/.test(text))
        return Buffer.from(text, 'hex');
    const decoded = Buffer.from(text, 'base64');
    if (decoded.length === 16)
        return decoded;
    if (decoded.length === 32 && /^[0-9a-fA-F]{32}$/.test(decoded.toString('ascii'))) {
        return Buffer.from(decoded.toString('ascii'), 'hex');
    }
    return undefined;
}

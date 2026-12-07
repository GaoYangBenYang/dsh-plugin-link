/**
 * 持久化 peer→Session 映射、扫码得到的凭据与学习到的白名单。
 *
 * 用独立 JSON 状态文件而不是 DSH storageDomain：后者需要 schemastery/zod 依赖，
 * 而本插件刻意保持零运行时依赖；状态目录与 profile 配置分离。
 */
import fs from 'node:fs';
import path from 'node:path';
const STATE_VERSION = 1;
function emptySecurity() {
    return { owners: {}, privateAllow: {}, groupAllow: {}, pairings: {} };
}
function emptyState() {
    return { version: STATE_VERSION, peers: {}, bots: {}, security: emptySecurity() };
}
export class Store {
    file;
    log;
    state = emptyState();
    seen = new Map();
    saveTimer;
    constructor(file, log) {
        this.file = file;
        this.log = log;
        this.load();
    }
    load() {
        try {
            const text = fs.readFileSync(this.file, 'utf8');
            const parsed = JSON.parse(text);
            if (parsed !== null && typeof parsed === 'object' && typeof parsed.peers === 'object') {
                this.state = {
                    version: STATE_VERSION,
                    peers: parsed.peers ?? {},
                    bots: parsed.bots ?? {},
                    security: { ...emptySecurity(), ...(parsed.security ?? {}) },
                };
            }
        }
        catch (error) {
            const code = error.code;
            if (code !== 'ENOENT')
                this.log(`状态文件读取失败，使用空状态：${error.message}`);
        }
    }
    peer(key) {
        return this.state.peers[key];
    }
    setPeer(key, patch) {
        const record = { ...(this.state.peers[key] ?? { sessionId: '' }), ...patch };
        this.state.peers[key] = record;
        this.scheduleSave();
        return record;
    }
    removePeer(key) {
        if (this.state.peers[key] === undefined)
            return;
        delete this.state.peers[key];
        this.scheduleSave();
    }
    bot(name) {
        return this.state.bots[name];
    }
    /**
     * 从磁盘重新读取某个 bot 记录。
     * 扫码可能由另一个插件实例完成；本实例的启动快照里没有新 token，
     * 只在登录循环里用它探测，不覆盖内存中的其它状态。
     */
    refreshBot(name) {
        try {
            const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            return parsed?.bots?.[name];
        }
        catch {
            return undefined;
        }
    }
    setBot(name, patch) {
        this.state.bots[name] = { ...(this.state.bots[name] ?? {}), ...patch };
        this.flush();
        return this.state.bots[name];
    }
    security() {
        return this.state.security;
    }
    updateSecurity(mutator) {
        mutator(this.state.security);
        this.flush();
        return this.state.security;
    }
    /** 平台消息去重：窗口内重复返回 false。只存在内存，重启后接受重复。 */
    markSeen(id) {
        const now = Date.now();
        if (this.seen.size > 5000) {
            for (const [key, time] of this.seen) {
                if (now - time > 10 * 60_000)
                    this.seen.delete(key);
            }
        }
        const previous = this.seen.get(id);
        if (previous !== undefined && now - previous < 10 * 60_000)
            return false;
        this.seen.set(id, now);
        return true;
    }
    scheduleSave() {
        if (this.saveTimer !== undefined)
            return;
        this.saveTimer = setTimeout(() => {
            this.saveTimer = undefined;
            try {
                this.flush();
            }
            catch (error) {
                this.log(`状态文件写入失败：${error.message}`);
            }
        }, 300);
    }
    flush() {
        if (this.saveTimer !== undefined) {
            clearTimeout(this.saveTimer);
            this.saveTimer = undefined;
        }
        const dir = path.dirname(this.file);
        fs.mkdirSync(dir, { recursive: true });
        const temporary = path.join(dir, `.${path.basename(this.file)}.${process.pid}.tmp`);
        fs.writeFileSync(temporary, JSON.stringify(this.state, null, 2), 'utf8');
        fs.renameSync(temporary, this.file);
    }
    close() {
        try {
            this.flush();
        }
        catch (error) {
            this.log(`关闭时状态写入失败：${error.message}`);
        }
    }
}

/**
 * dsh-session-memo 跑在 DSH 进程里的部分。
 *
 * 职责只有三件：
 *   1. 把会话备忘存在一个 JSON 文件里（默认 ~/.dsh/memo/state.json），
 *      页面里的部分通过 /api/dsh-memo/* 读写它。
 *   2. 按设置的星期与时刻，把未完成的备忘整理成一条飞书消息发出去。
 *   3. 飞书凭证（群机器人地址、签名密钥、应用密钥）存在 DSH 的凭据服务里，
 *      不写进备忘文件，也不回传给页面（只回传是否已配置）。
 *
 * 页面里的部分只负责显示和操作，所有修改都经过这里，所以两个窗口看到的是同一份数据。
 */

import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const name = 'dsh-session-memo'

/** webServer 用来注册接口地址；connection 用来确认请求确实来自本页面，而不是别的网站。 */
export const inject = ['webServer', 'connection']

const API_PREFIX = '/api/dsh-memo'
const DATA_VERSION = 2
/** 凭据键：<插件范围>/<自己的编号>，凭据服务按这个格式存记录。 */
const SECRET_KEY = 'dsh-session-memo/feishu'
const MAX_BODY_BYTES = 256 * 1024
/** 定时检查间隔。选 30 秒：提醒按分钟设置，晚半分钟没有影响，频繁唤醒也无必要。 */
const TICK_MS = 30_000

/** 插件自己的版本号，显示在设置页里；读不到就不显示。 */
function readPluginVersion() {
  try {
    const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    return typeof manifest.version === 'string' ? manifest.version : ''
  } catch {
    return ''
  }
}

/** 插件发布在 GitHub 上，检查更新就查这个仓库的标签。 */
const UPDATE_REPO = 'sollor525/dsh-session-memo'
/** 检查更新用的接口地址；测试或内网镜像可以改这个环境变量。 */
const UPDATE_API_BASE = (process.env.DSH_SESSION_MEMO_UPDATE_API ?? 'https://api.github.com').replace(/\/+$/, '')
/** 只把 v1.2.3 或 1.2.3 这样的标签当版本。 */
const VERSION_TAG = /^v?(\d+)\.(\d+)\.(\d+)$/

function parseVersion(value) {
  const match = VERSION_TAG.exec(String(value ?? '').trim())
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** 逐段比较 x.y.z：返回 -1、0、1。 */
function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1
  }
  return 0
}

/** 一项备忘允许保存的字段。会话 id 之外的字段，都是加入备忘时由页面一并记下来的。 */
const ITEM_FIELDS = ['note', 'done', 'dueDate', 'sessionTitle', 'workspaceTitle', 'workspacePath', 'remote']

function defaultSettings() {
  return {
    reminderEnabled: false,
    /** 0 = 周日，与 Date#getDay 一致。默认工作日。 */
    weekdays: [1, 2, 3, 4, 5],
    /** 本机时间 HH:mm。 */
    time: '09:30',
    /** 没有未完成备忘时不发消息，避免空提醒。 */
    onlyWhenPending: true,
    feishu: {
      channel: 'none',
      domain: 'https://open.feishu.cn',
      appId: '',
      receiveIdType: 'email',
      receiveId: '',
      atOpenId: '',
    },
  }
}

function defaultState() {
  return {
    version: DATA_VERSION,
    items: [],
    settings: defaultSettings(),
    runtime: { lastSentDate: '', lastSentAt: 0, lastResult: null, retryCount: 0, nextAttemptAt: 0, updateCheck: null },
    /** 仅在凭据服务不可用时，才把密钥放在这里。 */
    secrets: {},
  }
}

function dataFilePath() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return join(home, 'memo', 'state.json')
}

function text(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function isWeekdays(list) {
  return Array.isArray(list) && list.length > 0
    && list.every(item => Number.isInteger(item) && item >= 0 && item <= 6)
}

/** HH:mm，24 小时制。 */
function normalizeTime(value) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? '').trim())
  if (match === null) return undefined
  return `${match[1].padStart(2, '0')}:${match[2]}`
}

function normalizeSettings(raw) {
  const base = defaultSettings()
  const incoming = raw !== null && typeof raw === 'object' ? raw : {}
  const feishu = incoming.feishu !== null && typeof incoming.feishu === 'object' ? incoming.feishu : {}
  const channel = ['none', 'webhook', 'app'].includes(feishu.channel) ? feishu.channel : base.feishu.channel
  const receiveIdType = ['email', 'open_id', 'user_id', 'chat_id'].includes(feishu.receiveIdType)
    ? feishu.receiveIdType
    : base.feishu.receiveIdType
  const domain = text(feishu.domain, '').trim().replace(/\/+$/, '')
  return {
    reminderEnabled: bool(incoming.reminderEnabled, base.reminderEnabled),
    weekdays: isWeekdays(incoming.weekdays) ? [...incoming.weekdays].sort((a, b) => a - b) : base.weekdays,
    time: normalizeTime(incoming.time) ?? base.time,
    onlyWhenPending: bool(incoming.onlyWhenPending, base.onlyWhenPending),
    feishu: {
      channel,
      domain: /^https?:\/\//.test(domain) ? domain : base.feishu.domain,
      appId: text(feishu.appId).trim(),
      receiveIdType,
      receiveId: text(feishu.receiveId).trim(),
      atOpenId: text(feishu.atOpenId).trim(),
    },
  }
}

/** 读盘并补齐缺失字段，容忍手工改坏的局部字段。 */
function normalizeState(raw) {
  const base = defaultState()
  if (raw === null || typeof raw !== 'object') return base
  const items = Array.isArray(raw.items)
    ? raw.items
      .filter(item => item !== null && typeof item === 'object' && text(item.sessionId) !== '')
      .map(item => ({
        id: text(item.id) || `m_${Math.random().toString(36).slice(2, 10)}`,
        sessionId: text(item.sessionId),
        sessionTitle: text(item.sessionTitle),
        workspaceId: text(item.workspaceId),
        workspaceTitle: text(item.workspaceTitle),
        workspacePath: text(item.workspacePath),
        cwd: text(item.cwd),
        remote: bool(item.remote, false),
        note: text(item.note),
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(text(item.dueDate)) ? text(item.dueDate) : '',
        done: bool(item.done, false),
        createdAt: Number(item.createdAt) || Date.now(),
        updatedAt: Number(item.updatedAt) || Date.now(),
      }))
    : []
  const runtime = raw.runtime !== null && typeof raw.runtime === 'object' ? raw.runtime : {}
  return {
    version: DATA_VERSION,
    items,
    settings: normalizeSettings(raw.settings),
    runtime: {
      lastSentDate: text(runtime.lastSentDate),
      lastSentAt: Number(runtime.lastSentAt) || 0,
      lastResult: runtime.lastResult !== null && typeof runtime.lastResult === 'object'
        ? { ok: Boolean(runtime.lastResult.ok), message: text(runtime.lastResult.message), at: Number(runtime.lastResult.at) || 0 }
        : null,
      retryCount: Number(runtime.retryCount) || 0,
      nextAttemptAt: Number(runtime.nextAttemptAt) || 0,
      updateCheck: runtime.updateCheck !== null && typeof runtime.updateCheck === 'object'
        ? {
          checkedAt: Number(runtime.updateCheck.checkedAt) || 0,
          current: text(runtime.updateCheck.current),
          latest: text(runtime.updateCheck.latest),
          updateAvailable: Boolean(runtime.updateCheck.updateAvailable),
          url: text(runtime.updateCheck.url),
          error: text(runtime.updateCheck.error),
        }
        : null,
    },
    secrets: raw.secrets !== null && typeof raw.secrets === 'object' ? { ...raw.secrets } : {},
  }
}

function localDateKey(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function clockText(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function addDays(date, days) {
  const next = new Date(date.getTime())
  next.setDate(next.getDate() + days)
  return next
}

/** 下一次提醒的时刻；关闭提醒或没有任何星期时返回 null。 */
function nextReminderAt(settings, from) {
  if (!settings.reminderEnabled || settings.weekdays.length === 0) return null
  const [hour, minute] = settings.time.split(':').map(Number)
  for (let offset = 0; offset <= 8; offset += 1) {
    const day = addDays(from, offset)
    if (!settings.weekdays.includes(day.getDay())) continue
    const target = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0)
    if (target.getTime() > from.getTime()) return target
  }
  return null
}

function daysBetween(fromDate, toDate) {
  const from = Date.UTC(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
  const to = Date.UTC(toDate.getFullYear(), toDate.getMonth(), toDate.getDate())
  return Math.round((to - from) / 86_400_000)
}

/** 待办排前面，再按目标日期、更新时间排序。 */
function sortedPending(items) {
  return items
    .filter(item => !item.done)
    .sort((left, right) => {
      if (left.dueDate !== right.dueDate) {
        if (left.dueDate === '') return 1
        if (right.dueDate === '') return -1
        return left.dueDate < right.dueDate ? -1 : 1
      }
      return right.updatedAt - left.updatedAt
    })
}

/**
 * 拼出飞书消息正文。只用 DSH 进程里已有的数据，不会去唤醒任何会话。
 * 排版保持紧凑：抬头紧跟条目，条目之间不留空行，只在末尾提示前空一行。
 */
function buildDigest(items, settings, now) {
  const pending = sortedPending(items)
  const clock = clockText(now)
  if (pending.length === 0) {
    return `【会话备忘】${clock} 检查：没有未完成的备忘。`
  }
  const lines = [`【会话备忘】${clock} 共 ${pending.length} 条未完成，挑一条接着做：`]
  pending.forEach((item, index) => {
    const where = item.workspaceTitle !== '' ? item.workspaceTitle : (item.remote ? '远程工作区' : '未记录工作区')
    const remoteTag = item.remote ? '（远程）' : ''
    lines.push(`${index + 1}. ${where}${remoteTag} / ${item.sessionTitle || '未命名会话'}`)
    if (item.note.trim() !== '') {
      const note = item.note.trim().replace(/\s*\n+\s*/g, ' / ')
      lines.push(`   备注：${note.length > 300 ? `${note.slice(0, 300)}…` : note}`)
    }
    if (item.dueDate !== '') {
      const days = daysBetween(now, new Date(`${item.dueDate}T00:00:00`))
      const when = days === 0 ? '就是今天' : days > 0 ? `还有 ${days} 天` : `已过期 ${-days} 天`
      lines.push(`   目标日期：${item.dueDate}（${when}）`)
    }
  })
  lines.push('', '在 DSH 左侧栏点「会话备忘」图标可以打开面板，点会话名即可回到那个对话。')
  return lines.join('\n')
}

/**
 * 群自定义机器人的签名。飞书这里的算法反直觉：
 * 把 `${时间戳}\n密钥` 当作 HMAC 的密钥，对空字符串做 HMAC-SHA256，再 base64。
 * 见 https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot.md（签名校验一节）。
 */
function webhookSignature(timestamp, secret) {
  return createHmac('sha256', `${timestamp}\n${secret}`).digest('base64')
}

/** 飞书请求的超时信号：慢响应不该把 30 秒一轮的定时检查一直占着。 */
function timeoutSignal() {
  try {
    return AbortSignal.timeout(15_000)
  } catch {
    return undefined
  }
}

async function readBody(req, limit) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > limit) throw new Error('请求内容过大')
    chunks.push(chunk)
  }
  if (total === 0) return {}
  const raw = Buffer.concat(chunks).toString('utf8')
  try {
    const parsed = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw new Error('请求内容不是合法 JSON')
  }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

/**
 * 插件主体。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  const file = dataFilePath()
  const pluginVersion = readPluginVersion()
  /** 凭据服务在插件启动后也可能补挂，所以每次用的时候现查。 */
  const credentialsService = () => ctx.get('credentials')
  const log = {
    warn: (message, error) => console.warn(
      `[${name}] ${message}${error === undefined ? '' : `：${error && error.message ? error.message : String(error)}`}`,
    ),
  }

  let state = defaultState()
  let loaded = false
  let loading = null
  let loadFailed = null
  let writing = Promise.resolve()

  /** 密钥读取：优先凭据服务，退回数据文件里的 secrets 字段。 */
  async function readSecrets() {
    const secrets = credentialsService()
    if (secrets !== undefined) {
      try {
        const record = await secrets.readRecord(SECRET_KEY)
        if (record !== undefined && record !== null && record.kind === 'grant') {
          const payload = record.payload !== null && typeof record.payload === 'object' ? record.payload : {}
          return {
            webhookUrl: text(payload.webhookUrl),
            webhookSecret: text(payload.webhookSecret),
            appSecret: text(payload.appSecret),
          }
        }
        return { webhookUrl: '', webhookSecret: '', appSecret: '' }
      } catch (error) {
        log.warn('读取飞书凭据失败，改用数据文件里的密钥', error)
      }
    }
    return {
      webhookUrl: text(state.secrets.webhookUrl),
      webhookSecret: text(state.secrets.webhookSecret),
      appSecret: text(state.secrets.appSecret),
    }
  }

  /** 写入密钥；空字符串表示清除该项。 */
  async function writeSecrets(patch) {
    const current = await readSecrets()
    const next = { ...current }
    for (const key of ['webhookUrl', 'webhookSecret', 'appSecret']) {
      if (typeof patch[key] === 'string') next[key] = patch[key].trim()
    }
    const secrets = credentialsService()
    if (secrets !== undefined) {
      const empty = next.webhookUrl === '' && next.webhookSecret === '' && next.appSecret === ''
      // modifyRecord 返回 undefined 的意思是「不改」，删除必须走 deleteRecord。
      if (empty) await secrets.deleteRecord(SECRET_KEY)
      else await secrets.modifyRecord(SECRET_KEY, async () => ({ kind: 'grant', payload: next }))
    } else {
      state.secrets = next
      await persist()
    }
    return next
  }

  async function load() {
    try {
      const raw = await readFile(file, 'utf8')
      state = normalizeState(JSON.parse(raw))
      loadFailed = null
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        loadFailed = String(error && error.message ? error.message : error)
        log.warn('会话备忘数据读取失败，按空数据启动', error)
        // 坏文件先改名留底，别让下一次写盘把用户原来的数据直接盖掉。
        try {
          await rename(file, `${file}.broken-${Date.now()}`)
        } catch (renameError) {
          log.warn('会话备忘坏文件改名失败', renameError)
        }
      }
      state = defaultState()
    }
    loaded = true
  }

  /** 启动、定时器、首个请求都会要数据，共用一个加载过程，避免重复读盘。 */
  function ensureLoaded() {
    if (loaded) return Promise.resolve()
    if (loading === null) loading = load().finally(() => { loading = null })
    return loading
  }

  /** 顺序写盘：并发写入排队，后写覆盖前写，最后文件始终是完整 JSON。 */
  function persist() {
    const snapshot = JSON.stringify(state, null, 2)
    const task = writing.then(async () => {
      await mkdir(dirname(file), { recursive: true })
      const temporary = `${file}.${process.pid}.tmp`
      await writeFile(temporary, snapshot, 'utf8')
      await rename(temporary, file)
    })
    // 一次写盘失败不能把后续写入全部堵死：链条本身吞掉失败，调用方仍能看到这一次的错误。
    writing = task.catch((error) => {
      log.warn('会话备忘数据写入失败', error)
    })
    return task
  }

  /** 回传给浏览器的状态：不含密钥，只说明是否已配置。 */
  async function publicState() {
    const stored = await readSecrets()
    const now = new Date()
    const next = nextReminderAt(state.settings, now)
    return {
      items: state.items,
      settings: state.settings,
      runtime: {
        lastSentDate: state.runtime.lastSentDate,
        lastSentAt: state.runtime.lastSentAt,
        lastResult: state.runtime.lastResult,
        retryCount: state.runtime.retryCount || 0,
        nextAt: next === null ? 0 : next.getTime(),
        now: now.getTime(),
        weekday: now.getDay(),
        dataFile: file,
        credentialsService: credentialsService() !== undefined ? 'credentials' : 'file',
        pluginVersion,
        profileName: process.env.DSH_PROFILE ?? '',
        updateRepo: UPDATE_REPO,
        updateCheck: state.runtime.updateCheck,
      },
      secrets: {
        hasWebhookUrl: stored.webhookUrl !== '',
        hasWebhookSecret: stored.webhookSecret !== '',
        hasAppSecret: stored.appSecret !== '',
        webhookTail: stored.webhookUrl === '' ? '' : stored.webhookUrl.slice(-4),
        appId: state.settings.feishu.appId,
      },
      loadFailed,
    }
  }

  /**
   * 去 GitHub 查这个仓库的最新标签，和当前版本比一比。
   * 只查标签，不下载任何东西；失败时把原因原样带回去，界面照实显示。
   */
  async function checkUpdate() {
    const current = pluginVersion === '' ? '0.0.0' : pluginVersion
    const checkedAt = Date.now()
    const base = { checkedAt, current, latest: '', updateAvailable: false, url: '', error: '' }
    const currentParts = parseVersion(current)
    if (currentParts === null) {
      return { ...base, error: `当前版本号 ${current} 不是 x.y.z 格式，没法比较` }
    }
    let response
    try {
      response = await fetch(`${UPDATE_API_BASE}/repos/${UPDATE_REPO}/tags?per_page=30`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-session-memo' },
        signal: timeoutSignal(),
      })
    } catch (error) {
      return { ...base, error: `连不上 GitHub：${error && error.message ? error.message : error}` }
    }
    if (!response.ok) {
      const reason = response.status === 403
        ? 'GitHub 返回 403，查询太频繁了，过一会儿再试'
        : `GitHub 返回 ${response.status}`
      return { ...base, error: reason }
    }
    const listed = await response.json().catch(() => null)
    const versions = Array.isArray(listed)
      ? listed.map(entry => parseVersion(entry !== null && typeof entry === 'object' ? entry.name : undefined)).filter(Boolean)
      : []
    if (versions.length === 0) {
      return { ...base, error: '仓库里还没有版本标签' }
    }
    const latestParts = versions.reduce((best, parts) => (compareVersions(parts, best) > 0 ? parts : best))
    const latest = latestParts.join('.')
    return {
      ...base,
      latest,
      updateAvailable: compareVersions(latestParts, currentParts) > 0,
      url: `https://github.com/${UPDATE_REPO}/releases/tag/v${latest}`,
    }
  }

  /** 发一条飞书文本消息。返回 {ok, message}，不抛异常，调用方负责记录。 */
  async function sendFeishu(messageText) {
    const settings = state.settings.feishu
    const stored = await readSecrets()
    const withAt = settings.atOpenId === ''
      ? messageText
      : `<at user_id="${settings.atOpenId}"></at> ${messageText}`

    if (settings.channel === 'webhook') {
      if (stored.webhookUrl === '') return { ok: false, message: '还没有填写群机器人地址' }
      const timestamp = Math.floor(Date.now() / 1000)
      const body = { msg_type: 'text', content: { text: withAt } }
      if (stored.webhookSecret !== '') {
        body.timestamp = String(timestamp)
        body.sign = webhookSignature(timestamp, stored.webhookSecret)
      }
      return postJson(stored.webhookUrl, body, '群机器人')
    }

    if (settings.channel === 'app') {
      if (settings.appId === '' || stored.appSecret === '') {
        return { ok: false, message: '还没有填写应用 App ID 或 App Secret' }
      }
      if (settings.receiveId === '') return { ok: false, message: '还没有填写接收人' }
      const token = await tenantToken(settings.domain, settings.appId, stored.appSecret)
      if (!token.ok) return token
      const url = `${settings.domain}/open-apis/im/v1/messages?receive_id_type=${encodeURIComponent(settings.receiveIdType)}`
      return postJson(url, {
        receive_id: settings.receiveId,
        msg_type: 'text',
        content: JSON.stringify({ text: withAt }),
      }, '应用消息', token.value)
    }

    return { ok: false, message: '还没有选择飞书通道' }
  }

  async function postJson(url, body, label, token) {
    const headers = { 'content-type': 'application/json; charset=utf-8' }
    if (token !== undefined) headers.authorization = `Bearer ${token}`
    let response
    try {
      response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: timeoutSignal() })
    } catch (error) {
      return { ok: false, message: `${label}网络请求失败：${error && error.message ? error.message : error}` }
    }
    const raw = await response.text()
    let payload = {}
    try {
      payload = raw === '' ? {} : JSON.parse(raw)
    } catch {
      payload = { raw: raw.slice(0, 200) }
    }
    const code = payload.code
    // 新版接口用 code/msg，旧版群机器人用 StatusCode/StatusMessage；两者都要认。
    const statusCode = payload.StatusCode
    const ok = response.ok
      && (code === undefined || code === 0)
      && (statusCode === undefined || statusCode === 0)
    if (ok) return { ok: true, message: `已发送（${label}）` }
    const detail = payload.msg || payload.StatusMessage || response.status
    const failureCode = code ?? statusCode
    return { ok: false, message: `${label}返回错误：${detail}${failureCode === undefined ? '' : `（code ${failureCode}）`}` }
  }

  async function tenantToken(domain, appId, appSecret) {
    let response
    try {
      response = await fetch(`${domain}/open-apis/auth/v3/tenant_access_token/internal`, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
        signal: timeoutSignal(),
      })
    } catch (error) {
      return { ok: false, message: `换取访问令牌失败：${error && error.message ? error.message : error}` }
    }
    const payload = await response.json().catch(() => ({}))
    if (payload.tenant_access_token === undefined) {
      return { ok: false, message: `换取访问令牌失败：${payload.msg || response.status}` }
    }
    return { ok: true, value: payload.tenant_access_token }
  }

  /**
   * 发一次提醒。
   * @param {'scheduled' | 'manual'} mode 定时触发还是手动触发。
   * 手动发送不写「今天已发」，否则会悄悄吞掉当天的定时提醒；
   * 定时发送失败时依次等 1、5、15 分钟再试，四次都失败才放弃当天。
   */
  async function runReminder(mode) {
    const reason = mode === 'scheduled' ? '定时提醒' : '手动发送'
    const now = new Date()
    const pending = state.items.filter(item => !item.done)
    if (state.settings.onlyWhenPending && pending.length === 0) {
      state.runtime.lastResult = { ok: true, message: '没有未完成备忘，跳过发送', at: now.getTime() }
      if (mode === 'scheduled') {
        state.runtime.lastSentDate = localDateKey(now)
        state.runtime.retryCount = 0
        state.runtime.nextAttemptAt = 0
      }
      await persist()
      return state.runtime.lastResult
    }
    const result = await sendFeishu(buildDigest(state.items, state.settings, now))
    state.runtime.lastSentAt = now.getTime()
    state.runtime.lastResult = { ok: result.ok, message: `${reason}：${result.message}`, at: now.getTime() }
    if (mode === 'scheduled') {
      if (result.ok) {
        state.runtime.lastSentDate = localDateKey(now)
        state.runtime.retryCount = 0
        state.runtime.nextAttemptAt = 0
      } else {
        const attempts = (state.runtime.retryCount || 0) + 1
        const backoffMinutes = [0, 1, 5, 15][attempts] ?? 15
        state.runtime.retryCount = attempts
        if (attempts >= 4) {
          // 连续失败到上限就放弃当天，界面里能看到失败原因，用户可手动重发。
          state.runtime.lastSentDate = localDateKey(now)
          state.runtime.nextAttemptAt = 0
        } else {
          state.runtime.nextAttemptAt = now.getTime() + backoffMinutes * 60_000
        }
      }
    }
    await persist()
    if (!result.ok) log.warn(`会话备忘提醒发送失败：${result.message}`)
    return state.runtime.lastResult
  }

  /** 每 30 秒看一眼：今天是否提醒日、是否到点、今天发过没有、是否还在等下一次重试。当天错过会在启动后补发。 */
  async function tick() {
    if (!state.settings.reminderEnabled) return
    const now = new Date()
    if (!state.settings.weekdays.includes(now.getDay())) return
    const [hour, minute] = state.settings.time.split(':').map(Number)
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0)
    if (now.getTime() < target.getTime()) return
    if (state.runtime.lastSentDate === localDateKey(now)) return
    if ((state.runtime.nextAttemptAt || 0) > now.getTime()) return
    await runReminder('scheduled')
  }

  const fence = (req) => {
    const connection = ctx.connection
    // 0.2.2 之后 requestRejection 被 admit 取代：谁都没有就拒绝，不能默认放行。
    if (connection !== undefined && typeof connection.requestRejection === 'function') {
      return connection.requestRejection(req) === undefined
    }
    if (connection !== undefined && typeof connection.admit === 'function') {
      const admission = connection.admit(req)
      return admission !== null && typeof admission === 'object' && !('rejection' in admission)
    }
    return false
  }

  /** 路由分发表：方法名对应 /api/dsh-memo/<方法>。 */
  const routes = {
    async state() {
      return { state: await publicState() }
    },
    async 'items.add'(body) {
      const sessionId = text(body.sessionId).trim()
      if (sessionId === '') throw new Error('缺少会话 id')
      const session = body.session !== null && typeof body.session === 'object' ? body.session : {}
      const now = Date.now()
      const existing = state.items.find(item => item.sessionId === sessionId)
      if (existing !== undefined) {
        existing.sessionTitle = text(session.sessionTitle, existing.sessionTitle)
        existing.workspaceTitle = text(session.workspaceTitle, existing.workspaceTitle)
        existing.workspacePath = text(session.workspacePath, existing.workspacePath)
        existing.remote = bool(session.remote, existing.remote)
        existing.done = false
        existing.updatedAt = now
        if (typeof body.note === 'string') existing.note = body.note
        await persist()
        return { item: existing, state: await publicState() }
      }
      const item = {
        id: `m_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        sessionId,
        sessionTitle: text(session.sessionTitle),
        workspaceId: text(session.workspaceId),
        workspaceTitle: text(session.workspaceTitle),
        workspacePath: text(session.workspacePath),
        cwd: text(session.cwd),
        remote: bool(session.remote, false),
        note: text(body.note),
        dueDate: '',
        done: false,
        createdAt: now,
        updatedAt: now,
      }
      state.items.unshift(item)
      await persist()
      return { item, state: await publicState() }
    },
    async 'items.update'(body) {
      const id = text(body.id)
      const item = state.items.find(candidate => candidate.id === id)
      if (item === undefined) throw new Error('这条备忘已经不存在了')
      const patch = body.patch !== null && typeof body.patch === 'object' ? body.patch : {}
      const now = Date.now()
      for (const field of ITEM_FIELDS) {
        if (!Object.hasOwn(patch, field)) continue
        if ((field === 'done' || field === 'remote') && typeof patch[field] === 'boolean') item[field] = patch[field]
        else if (typeof patch[field] === 'string') item[field] = patch[field]
      }
      if (typeof patch.dueDate === 'string') {
        item.dueDate = /^\d{4}-\d{2}-\d{2}$/.test(patch.dueDate) ? patch.dueDate : ''
      }
      item.updatedAt = now
      await persist()
      return { item, state: await publicState() }
    },
    async 'items.remove'(body) {
      const id = text(body.id)
      const before = state.items.length
      state.items = state.items.filter(item => item.id !== id)
      if (state.items.length === before) throw new Error('这条备忘已经不存在了')
      await persist()
      return { state: await publicState() }
    },
    async 'settings.update'(body) {
      state.settings = normalizeSettings({ ...state.settings, ...(body.settings ?? {}), feishu: {
        ...state.settings.feishu,
        ...((body.settings && body.settings.feishu) || {}),
      } })
      await persist()
      return { state: await publicState() }
    },
    async 'secrets.update'(body) {
      await writeSecrets(body.secrets !== null && typeof body.secrets === 'object' ? body.secrets : {})
      return { state: await publicState() }
    },
    async 'test'(body) {
      const custom = text(body.text).trim()
      const result = custom === ''
        ? await sendFeishu(buildDigest(state.items, state.settings, new Date()))
        : await sendFeishu(custom)
      return { result, state: await publicState() }
    },
    async 'send-now'() {
      const result = await runReminder('manual')
      return { result, state: await publicState() }
    },
    async 'update.check'() {
      const result = await checkUpdate()
      state.runtime.updateCheck = result
      await persist()
      return { result, state: await publicState() }
    },
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: async (req, res) => {
      if (!fence(req)) {
        sendJson(res, 403, { ok: false, error: '这个请求不是本页面发来的' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      const method = url.pathname.startsWith(`${API_PREFIX}/`)
        ? url.pathname.slice(API_PREFIX.length + 1)
        : ''
      if (method === '' || method.includes('/')) {
        sendJson(res, 404, { ok: false, error: '没有这个接口' })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '只接受 POST 请求' })
        return
      }
      try {
        await ensureLoaded()
        const handler = Object.hasOwn(routes, method) ? routes[method] : undefined
        if (typeof handler !== 'function') {
          sendJson(res, 404, { ok: false, error: `没有这个接口：${method}` })
          return
        }
        const body = await readBody(req, MAX_BODY_BYTES)
        const result = await handler(body)
        sendJson(res, 200, { ok: true, ...result })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error && error.message ? error.message : error) })
      }
    },
  }), 'dsh-session-memo: /api/dsh-memo 路由')

  ctx.effect(() => {
    let stopped = false
    let running = false
    const run = async () => {
      // 发送一慢，下一轮可能在上一次还没结束时进来，重复发提醒。
      if (stopped || running) return
      running = true
      try {
        await ensureLoaded()
        await tick()
      } catch (error) {
        log.warn('会话备忘定时检查失败', error)
      } finally {
        running = false
      }
    }
    void run()
    const timer = setInterval(run, TICK_MS)
    if (typeof timer.unref === 'function') timer.unref()
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, 'dsh-session-memo: 工作日提醒定时器')

  // 启动时先把数据读进来，避免第一次打开面板看到空列表。
  void ensureLoaded()
}

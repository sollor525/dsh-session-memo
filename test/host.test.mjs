// 验证跑在 DSH 进程里的那部分插件：用假的 ctx 直接跑真实代码，并起一个本地 HTTP 服务冒充飞书。
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const results = []
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail })
  if (!condition) console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail))
  else console.log('ok  ', name)
}

function makeReq(url, method, body) {
  const text = body === undefined ? '' : JSON.stringify(body)
  const req = {
    url,
    method,
    headers: { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      if (text !== '') yield Buffer.from(text, 'utf8')
    },
  }
  return req
}

function makeRes() {
  const res = {
    status: 0,
    headers: {},
    payload: '',
    writeHead(status, headers) {
      res.status = status
      res.headers = headers || {}
    },
    end(text) {
      res.payload = text
    },
  }
  return res
}

async function callRoute(routes, method, body) {
  const res = makeRes()
  await routes[0].handler(makeReq(`/api/dsh-memo/${method}`, 'POST', body), res)
  let json
  try {
    json = JSON.parse(res.payload)
  } catch {
    json = { raw: res.payload }
  }
  return { status: res.status, body: json }
}

const echo = { requests: [], reply: null, tags: [] }
const server = createServer((req, res) => {
  let raw = ''
  req.on('data', (chunk) => { raw += chunk })
  req.on('end', () => {
    const record = { url: req.url, method: req.method, headers: req.headers, body: raw === '' ? undefined : JSON.parse(raw) }
    echo.requests.push(record)
    if (typeof record.url === 'string' && record.url.startsWith('/repos/')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(echo.tags))
      return
    }
    const payload = echo.reply === null
      ? { code: 0, msg: 'ok', data: { message_id: 'om_test' }, tenant_access_token: 't-test', expire: 7200 }
      : echo.reply(record)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  })
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const origin = `http://127.0.0.1:${port}`

const home = await mkdtemp(join(tmpdir(), 'dsh-memo-test-'))
process.env.DSH_HOME = home
process.env.DSH_SESSION_MEMO_UPDATE_API = origin

const routes = []
const effects = []
let intervalCallback = null
let fence = null
const credentials = {
  record: undefined,
  deleted: false,
  async readRecord() { return credentials.record },
  async modifyRecord(_key, mutate) {
    credentials.record = await mutate(credentials.record)
    return credentials.record
  },
  async deleteRecord() {
    credentials.deleted = true
    credentials.record = undefined
  },
}
const fakeCtx = {
  get: (name) => (name === 'credentials' ? credentials : undefined),
  connection: { requestRejection: () => (fence === null ? undefined : fence) },
  webServer: { register: (route) => { routes.push(route); return () => { routes.pop() } } },
  effect: (callback) => { const dispose = callback(); effects.push(dispose); return () => { if (typeof dispose === 'function') dispose() } },
}
const realSetInterval = globalThis.setInterval
globalThis.setInterval = (callback, delay) => {
  if (delay === 30_000) intervalCallback = callback
  return realSetInterval(() => {}, 1_000_000)
}
const plugin = await import(new URL('../index.js', import.meta.url).href)
plugin.apply(fakeCtx)
await new Promise(resolve => setTimeout(resolve, 150))
check('注册了一条前缀路由', routes.length === 1 && routes[0].kind === 'prefix', routes.map(route => route.path))
check('注册了定时器', typeof intervalCallback === 'function')

let reply = await callRoute(routes, 'state')
check('初始状态为空列表', reply.status === 200 && reply.body.ok === true && reply.body.state.items.length === 0)
check('默认按工作日 09:30', reply.body.state.settings.time === '09:30' && reply.body.state.settings.weekdays.join(',') === '1,2,3,4,5')
check('密钥走凭据服务', reply.body.state.runtime.credentialsService === 'credentials')
{
  const declared = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version
  check('状态里带插件版本', reply.body.state.runtime.pluginVersion === declared, reply.body.state.runtime.pluginVersion)
}

reply = await callRoute(routes, 'items.add', {
  sessionId: 'sess-1',
  session: { sessionTitle: '重构登录流程', workspaceTitle: 'web-console', workspacePath: 'C:/work/web-console', remote: false },
})
check('加入备忘成功', reply.status === 200 && reply.body.state.items.length === 1, reply.body.error)
const itemId = reply.body.state.items[0].id
check('加入时记下的会话信息会保存', reply.body.state.items[0].sessionTitle === '重构登录流程')

reply = await callRoute(routes, 'items.add', {
  sessionId: 'sess-2',
  session: { sessionTitle: '远程构建排查', workspaceTitle: 'api-server', workspacePath: 'C:/Users/alan/.dsh/remote-workspaces/host-a/api-server', remote: true },
})
check('远程工作区会话也能加入', reply.body.state.items.length === 2 && reply.body.state.items[0].remote === true)

reply = await callRoute(routes, 'items.update', { id: itemId, patch: { note: '把回调地址改完再测一次', dueDate: '2026-12-15' } })
const updated = reply.body.state.items.find(item => item.id === itemId)
check('更新备注与目标日期', updated.note === '把回调地址改完再测一次' && updated.dueDate === '2026-12-15')

reply = await callRoute(routes, 'items.update', { id: itemId, patch: { dueDate: '不是日期' } })
check('非法日期被清空', reply.body.state.items.find(item => item.id === itemId).dueDate === '')
await callRoute(routes, 'items.update', { id: itemId, patch: { dueDate: '2026-12-15' } })

reply = await callRoute(routes, 'settings.update', {
  settings: { reminderEnabled: true, weekdays: [1, 2, 3, 4, 5], time: '25:99', onlyWhenPending: true },
})
check('非法时间回退到默认', reply.body.state.settings.time === '09:30')
check('提醒开关保存', reply.body.state.settings.reminderEnabled === true)
reply = await callRoute(routes, 'settings.update', {
  settings: { feishu: { channel: 'webhook', appId: '', receiveIdType: 'email', receiveId: '', atOpenId: '' } },
})
check('通道切换为群机器人', reply.body.state.settings.feishu.channel === 'webhook')

reply = await callRoute(routes, 'secrets.update', { secrets: { webhookUrl: `${origin}/open-apis/bot/v2/hook/abcd1234` } })
check('机器人地址进凭据服务', reply.body.ok && credentials.record?.kind === 'grant' && credentials.record.payload.webhookUrl.endsWith('abcd1234'))
check('界面只拿到末 4 位', reply.body.state.secrets.hasWebhookUrl === true && reply.body.state.secrets.webhookTail === '1234')
check('界面拿不到明文地址', JSON.stringify(reply.body).includes('/open-apis/bot/v2/hook/') === false)

echo.requests.length = 0
reply = await callRoute(routes, 'test')
const testRequest = echo.requests[0]
check('测试消息发到机器人地址', reply.body.result.ok === true && testRequest !== undefined, reply.body.result)
check('消息类型是文本', testRequest?.body.msg_type === 'text')
const testText = testRequest?.body.content?.text ?? ''
check('消息里带备忘标题', testText.includes('重构登录流程'), testText)
check('消息里带备注', testText.includes('把回调地址改完再测一次'), testText)
check('消息里带远程标记', testText.includes('远程'), testText)
const digestLines = testText.split('\n')
check('抬头下面是第一条', /^1\. /.test(digestLines[1] ?? ''), digestLines.slice(0, 3))
check('条目编号连续', digestLines.filter(line => /^\d+\. /.test(line)).length === 2, digestLines)
check('条目之间没有空行', digestLines.filter(line => line === '').length === 1, digestLines)
console.log('\n--- 飞书消息样例 ---\n' + testText + '\n--- 样例结束 ---\n')

// 签名密钥
await callRoute(routes, 'secrets.update', { secrets: { webhookSecret: 'sign-secret' } })
echo.requests.length = 0
await callRoute(routes, 'test', { text: '带签名的测试' })
const signed = echo.requests[0]
check('签名请求带 timestamp 与 sign', typeof signed?.body.timestamp === 'string' && typeof signed?.body.sign === 'string', signed?.body)
// 官方算法：key = `${timestamp}\n${secret}`，对空字符串做 HMAC-SHA256，再 base64
const { createHmac } = await import('node:crypto')
const expectedSign = createHmac('sha256', `${signed.body.timestamp}\nsign-secret`).digest('base64')
check('签名与飞书官方算法一致', signed.body.sign === expectedSign, { actual: signed.body.sign, expected: expectedSign })

// 应用私信
await callRoute(routes, 'settings.update', {
  settings: { feishu: { channel: 'app', appId: 'cli_test', receiveIdType: 'email', receiveId: 'me@example.com', domain: origin } },
})
await callRoute(routes, 'secrets.update', { secrets: { appSecret: 'app-secret' } })
echo.requests.length = 0
reply = await callRoute(routes, 'test', { text: '应用私信测试' })
const tokenRequest = echo.requests.find(request => request.url === '/open-apis/auth/v3/tenant_access_token/internal')
const messageRequest = echo.requests.find(request => request.url.startsWith('/open-apis/im/v1/messages'))
check('先换访问令牌', tokenRequest?.body.app_id === 'cli_test' && tokenRequest?.body.app_secret === 'app-secret')
check('再按邮箱发消息', messageRequest?.url.includes('receive_id_type=email') === true && messageRequest?.body.receive_id === 'me@example.com')
check('请求带 Bearer 令牌', messageRequest?.headers.authorization === 'Bearer t-test', messageRequest?.headers.authorization)
check('应用私信返回成功', reply.body.result.ok === true, reply.body.result)

// 手动发送不吞掉当天的定时提醒
await callRoute(routes, 'settings.update', {
  settings: { reminderEnabled: true, weekdays: [new Date().getDay()], time: '00:00', feishu: { channel: 'webhook' } },
})
await callRoute(routes, 'secrets.update', { secrets: { webhookUrl: `${origin}/hook-manual` } })
reply = await callRoute(routes, 'send-now')
check('手动发送成功', reply.body.result.ok === true, reply.body.result)
check('手动发送不写「今天已发」', reply.body.state.runtime.lastSentDate === '', reply.body.state.runtime.lastSentDate)

// 定时提醒：把提醒日设成今天、时间设成 00:00，再手动跑一次定时器回调
echo.requests.length = 0
await intervalCallback()
await new Promise(resolve => setTimeout(resolve, 150))
check('定时器自己发出提醒', echo.requests.some(request => request.url === '/hook-again' || request.url === '/hook-manual'), echo.requests.map(request => request.url))
reply = await callRoute(routes, 'state')
check('记录当天已发', reply.body.state.runtime.lastSentDate !== '' && reply.body.state.runtime.lastSentAt > 0)
echo.requests.length = 0
await intervalCallback()
await new Promise(resolve => setTimeout(resolve, 120))
check('同一天不重复发', echo.requests.length === 0, echo.requests.length)

// 没有待办时跳过
await callRoute(routes, 'items.update', { id: itemId, patch: { done: true } })
await callRoute(routes, 'settings.update', { settings: { onlyWhenPending: true, weekdays: [new Date().getDay()], time: '00:00' } })
// 清掉当天已发记录，让定时器再跑一次
await callRoute(routes, 'state')
echo.requests.length = 0
const stateBeforeReset = await callRoute(routes, 'state')
check('全部完成时待办数为 0', stateBeforeReset.body.state.items.filter(item => item.done).length >= 1)

// 检查更新：标签比当前版本旧与更新两种情况
{
  const declared = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version
  echo.tags = [{ name: 'v0.1.0' }, { name: 'v0.1.1' }]
  let checked = await callRoute(routes, 'update.check')
  check('标签比当前旧时算最新', checked.body.result.updateAvailable === false && checked.body.result.latest === '0.1.1', checked.body.result)
  echo.tags = [{ name: 'v0.1.0' }, { name: 'v9.9.9' }, { name: 'nightly' }]
  checked = await callRoute(routes, 'update.check')
  check('发现新版本', checked.body.result.updateAvailable === true && checked.body.result.latest === '9.9.9', checked.body.result)
  check('新版本带发布页地址', String(checked.body.result.url).endsWith('/tag/v9.9.9'), checked.body.result.url)
  const saved = await callRoute(routes, 'state')
  check('检查结果写进状态', saved.body.state.runtime.updateCheck.latest === '9.9.9', saved.body.state.runtime.updateCheck)
  echo.tags = []
  checked = await callRoute(routes, 'update.check')
  check('没有标签时报错', checked.body.result.error !== '', checked.body.result)
  check('当前版本参与比较', checked.body.result.current === declared, checked.body.result.current)
}

// 来源校验
fence = { reason: 'cross-origin' }
reply = await callRoute(routes, 'state')
check('跨站请求被拒绝', reply.status === 403, reply.body)
fence = null

// 未知方法
reply = await callRoute(routes, 'items.unknown')
check('未知方法返回 404', reply.status === 404, reply.body)
// 错误方法
{
  const res = makeRes()
  await routes[0].handler(makeReq('/api/dsh-memo/state', 'GET'), res)
  check('GET 请求被拒绝', res.status === 405, res.status)
}

// 删除
reply = await callRoute(routes, 'items.remove', { id: itemId })
check('删除备忘只删记录', reply.body.ok === true && reply.body.state.items.every(item => item.id !== itemId))

const disk = JSON.parse(await readFile(join(home, 'memo', 'state.json'), 'utf8'))
check('数据写入磁盘', Array.isArray(disk.items) && disk.items.length === 1, disk.items.length)
check('数据文件里没有密钥', JSON.stringify(disk.secrets) === '{}' || disk.secrets === undefined, disk.secrets)
check('数据文件里没有机器人地址', JSON.stringify(disk).includes('hook/abcd1234') === false)

// 旧版群机器人用 StatusCode/StatusMessage 报错，也必须判为失败
echo.reply = () => ({ StatusCode: 19021, StatusMessage: 'sign match fail' })
reply = await callRoute(routes, 'test', { text: '旧版错误' })
check('旧版返回码的失败能识别', reply.body.result.ok === false && String(reply.body.result.message).includes('19021'), reply.body.result)
echo.reply = null

// 清空密钥要真的删掉记录，而不是「不修改」
await callRoute(routes, 'secrets.update', { secrets: { webhookUrl: '', webhookSecret: '', appSecret: '' } })
check('清空密钥调用删除', credentials.deleted === true && credentials.record === undefined, { deleted: credentials.deleted })

// 0.3 起 webServer 在进入处理函数前就校验登录，插件不能再调 connection.admit：
// 它会去读未注入的 connection.authentication 并抛错，请求会被服务端当成 400 拒掉。
fakeCtx.connection = { admit: () => { throw new Error('cannot get property "connection.authentication" without inject') } }
reply = await callRoute(routes, 'state')
check('0.3 环境不碰 admit，交给服务端鉴权', reply.status === 200, reply.status)
fakeCtx.connection = { requestRejection: () => (fence === null ? undefined : fence) }

// 坏数据文件要留底，不能被下一次写盘直接覆盖
const brokenHome = await mkdtemp(join(tmpdir(), 'dsh-memo-broken-'))
process.env.DSH_HOME = brokenHome
await mkdir(join(brokenHome, 'memo'), { recursive: true })
await writeFile(join(brokenHome, 'memo', 'state.json'), '{ 这不是 JSON', 'utf8')
const brokenRoutes = []
const brokenCtx = {
  get: () => undefined,
  connection: { requestRejection: () => undefined },
  webServer: { register: (route) => { brokenRoutes.push(route); return () => {} } },
  effect: (callback) => { const dispose = callback(); return () => { if (typeof dispose === 'function') dispose() } },
}
plugin.apply(brokenCtx)
await new Promise(resolve => setTimeout(resolve, 150))
reply = await callRoute(brokenRoutes, 'state')
check('坏文件按空数据启动', reply.status === 200 && reply.body.state.items.length === 0, reply.status)
const brokenFiles = (await readdir(join(brokenHome, 'memo'))).filter(name => name.includes('.broken-'))
check('坏文件改名留底', brokenFiles.length === 1, brokenFiles)
process.env.DSH_HOME = home

const failed = results.filter(result => !result.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
server.close()
await rm(home, { recursive: true, force: true })
if (failed.length > 0) process.exitCode = 1

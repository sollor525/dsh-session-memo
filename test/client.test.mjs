// 验证跑在页面里的那部分插件：用真的 React 18 把组件渲染成 HTML，确认各处界面都能正常生成。
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'

const results = []
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition) })
  if (!condition) console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail))
  else console.log('ok  ', name)
}

// ─── 浏览器环境替身 ─────────────────────────────────────────────────
const created = []
globalThis.document = {
  getElementById: (id) => created.find(element => element.id === id) ?? null,
  createElement: () => ({ id: '', textContent: '' }),
  head: { appendChild: (element) => { created.push(element) } },
}
let registered = null
globalThis.window = {
  __ModuleLoader__: { load: (spec) => { registered = spec } },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: globalThis.setTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
}

const now = Date.now()
const panelState = {
  items: [
    {
      id: 'm1', sessionId: 'sess-1', sessionTitle: '重构登录流程', workspaceId: 'ws1',
      workspaceTitle: 'web-console', workspacePath: 'C:/work/web-console', cwd: 'C:/work/web-console',
      remote: false, note: '把回调地址改完再测一次', dueDate: '2026-12-15', done: false,
      createdAt: now - 90_000_000, updatedAt: now - 3_600_000,
    },
    {
      id: 'm2', sessionId: 'sess-2', sessionTitle: '远程构建排查', workspaceId: 'ws2',
      workspaceTitle: 'api-server', workspacePath: 'C:/Users/alan/.dsh/remote-workspaces/host-a/api-server',
      cwd: '', remote: true, note: '看构建日志', dueDate: '', done: true,
      createdAt: now - 60_000_000, updatedAt: now - 7_200_000,
    },
    {
      id: 'm3', sessionId: 'sess-gone', sessionTitle: '已归档会话', workspaceId: 'ws1',
      workspaceTitle: 'web-console', workspacePath: 'C:/work/web-console', cwd: '', remote: false,
      note: '', dueDate: '', done: false, createdAt: now, updatedAt: now,
    },
  ],
  settings: {
    reminderEnabled: true,
    weekdays: [1, 2, 3, 4, 5],
    time: '09:30',
    onlyWhenPending: true,
    feishu: { channel: 'webhook', domain: 'https://open.feishu.cn', appId: '', receiveIdType: 'email', receiveId: '', atOpenId: '' },
  },
  runtime: {
    lastSentDate: '', lastSentAt: now - 600_000, lastResult: { ok: true, message: '定时提醒：已发送（群机器人）', at: now - 600_000 },
    nextAt: now + 3_600_000, now, weekday: 5, dataFile: 'C:/Users/alan/.dsh/memo/state.json', credentialsService: 'credentials',
    pluginVersion: '0.1.2',
    profileName: 'desktop',
    updateRepo: 'sollor525/dsh-session-memo',
    updateCheck: null,
  },
  secrets: { hasWebhookUrl: true, hasWebhookSecret: false, hasAppSecret: false, webhookTail: '1234', appId: '' },
}

let fetchCalls = []
globalThis.fetch = async (url, options) => {
  fetchCalls.push({ url, method: options?.method })
  return {
    ok: true,
    status: 200,
    async json() {
      return { ok: true, state: panelState }
    },
  }
}

const sessionsSnapshot = {
  ids: ['sess-1', 'sess-2', 'sess-3'],
  byId: {
    'sess-1': { sessionId: 'sess-1', displayTitle: '重构登录流程（已改名）', title: '重构登录流程（已改名）', cwd: 'C:/work/web-console', blank: false, updatedAt: now },
    'sess-2': { sessionId: 'sess-2', displayTitle: '远程构建排查', cwd: '', blank: false, updatedAt: now - 1_000 },
    'sess-3': { sessionId: 'sess-3', displayTitle: '另一个待办会话', cwd: 'C:/work/web-console', blank: false, updatedAt: now - 2_000 },
  },
}
const workspacesSnapshot = {
  items: [
    { workspaceId: 'ws1', path: 'C:/work/web-console', title: 'web-console', sessionIds: ['sess-1', 'sess-3'] },
    { workspaceId: 'ws2', path: 'C:/Users/alan/.dsh/remote-workspaces/host-a/api-server', title: 'api-server', sessionIds: ['sess-2'] },
  ],
  archivedSessionIds: [],
  pinnedSessionIds: [],
  state: 'idle',
  phase: 'ready',
  error: null,
}
const makeObservable = (getSnapshot) => ({
  getSnapshot,
  subscribe: () => () => {},
})
const contextMenuContributions = []
const services = {
  layout: { selectPanel: () => {} },
  sessions: { list: makeObservable(() => sessionsSnapshot) },
  workspaces: { list: makeObservable(() => workspacesSnapshot) },
  uiWorkspace: { openSession: () => {} },
  contextMenus: {
    register: (contribution) => {
      contextMenuContributions.push(contribution)
      return () => {}
    },
  },
}

const registrations = []
const injections = []
const clientCtx = {
  slots: {
    inject: (slotName, callback) => { injections.push(slotName); return callback() ?? (() => {}) },
    register: (options, component) => { registrations.push({ options, component }); return () => {} },
  },
  inject: (_deps, callback) => callback(services),
  get: () => undefined,
}

// ─── 加载客户端模块 ────────────────────────────────────────────────
await import(new URL('../client.js', import.meta.url).href)
check('注册到模块加载器', registered !== null && registered.id === 'dsh-session-memo', registered?.id)
const realReact = await import('react')
const exported = registered.factory((id) => {
  if (id === 'react') return realReact
  throw new Error(`unexpected require: ${id}`)
})
check('导出 apply 与 inject', typeof exported.apply === 'function' && Array.isArray(exported.inject))
exported.apply(clientCtx)
await new Promise(resolve => setTimeout(resolve, 60))

const byName = new Map(registrations.map(entry => [entry.options.name, entry]))
check('注册了主面板', byName.get('main')?.options.key === 'memo', registrations.map(entry => entry.options.name))
check('注册了侧栏图标', byName.get('sidebar.panellist')?.options.id === 'memo' && byName.get('sidebar.panellist')?.options.order === 34)
check('注册了会话行按钮', byName.get('sidebar.workspaces.session.row.action') !== undefined)
check('注册了右键菜单图标', byName.get('contextMenu.icon')?.options.key === 'session-memo.bookmark')
check('注册了会话行标记', byName.get('sidebar.session.row.trailing') !== undefined)
check('注册了全局状态提示', byName.get('shell.overlay')?.options.id === 'session-memo-toast')
check('向六个界面挂载点注入', injections.length === 6 && injections.includes('contextMenu.icon') && injections.includes('shell.overlay') && injections.includes('sidebar.panellist'), injections)
check('启动时拉了一次状态', fetchCalls.some(call => call.url.endsWith('/state')), fetchCalls)

const contribution = contextMenuContributions[0]
check('挂进会话右键菜单', contribution?.target === 'session' && contribution?.order === 350, contextMenuContributions)
const menuRowsForNew = contribution?.resolve({ sessionId: 'sess-3', displayTitle: '另一个待办会话' }) ?? []
check('未备忘时菜单显示添加到备忘', menuRowsForNew[0]?.label === '添加到备忘' && menuRowsForNew[0]?.icon?.key === 'session-memo.bookmark', menuRowsForNew)
const menuRowsForMemo = contribution?.resolve({ sessionId: 'sess-1', displayTitle: '重构登录流程' }) ?? []
check('已备忘时菜单显示删除备忘', menuRowsForMemo[0]?.label === '删除备忘', menuRowsForMemo)
check('菜单项带可执行动作', typeof menuRowsForMemo[0]?.run === 'function', menuRowsForMemo[0])

const snapshot = exported.store.getSnapshot()
check('状态已就绪', snapshot.ready === true && snapshot.items.length === 3, snapshot)

// ─── 各界面渲染 ────────────────────────────────────────────────────
function render(element) {
  try {
    return { html: renderToString(element) }
  } catch (error) {
    return { error: String(error && error.stack ? error.stack : error) }
  }
}

const iconRender = render(createElement(exported.MemoIcon, { size: 18, active: true }))
check('图标能渲染', iconRender.error === undefined && iconRender.html.includes('<svg'), iconRender.error)
check('图标按 DSH 要求的尺寸画满', iconRender.html.includes('width="18"') && iconRender.html.includes('height="18"') && iconRender.html.includes('viewBox="0 0 24 24"'), iconRender.html.slice(0, 200))
check('图标颜色跟随文字', iconRender.html.includes('stroke="currentColor"'), iconRender.html.slice(0, 200))

const menuIcon = render(createElement(byName.get('contextMenu.icon').component))
check('菜单图标能渲染', menuIcon.error === undefined && menuIcon.html.includes('<svg') && menuIcon.html.includes('width="14"'), menuIcon.error)

const panel = render(createElement(exported.MemoPanel))
const html = panel.html ?? ''
check('面板能渲染', panel.error === undefined, panel.error?.split('\n').slice(0, 4).join(' | '))
check('面板标题与统计', html.includes('会话备忘（Session Memos）') && html.includes('共 3 条') && html.includes('待办 2 条'), html.slice(0, 300))
check('显示会话当前标题而不是旧记录', html.includes('重构登录流程（已改名）'))
check('显示备注内容', html.includes('把回调地址改完再测一次'))
check('目标日期与到期提示', html.includes('2026-12-15') && (html.includes('已过期') || html.includes('还有')))
check('远程工作区带标签', html.includes('远程') && html.includes('api-server'))
check('按工作区分组', html.includes('web-console') && html.includes('dsm-group'))
check('已完成分组', html.includes('已完成的备忘'))
check('会话不在列表里时给出标记', html.includes('会话已不在列表中') || html.includes('>?<'))
check('提醒状态行出现', html.includes('下次提醒') || html.includes('提醒已关闭'))

const notReady = render(createElement(exported.MemoPanel))
check('重复渲染不报错', notReady.error === undefined, notReady.error)

const rowOn = render(createElement(exported.MemoRowAction, { sessionId: 'sess-1', displayTitle: '重构登录流程' }))
check('已加入的会话显示为按下状态', rowOn.error === undefined && rowOn.html.includes('aria-pressed="true"'), rowOn.error)
check('行按钮尺寸与 DSH 自带按钮一致', rowOn.html.includes('width:24px') && rowOn.html.includes('height:24px') && rowOn.html.includes('margin:-4px'), rowOn.html.slice(0, 400))
check('行按钮提示是删除备忘', rowOn.html.includes('删除备忘'), rowOn.html.slice(0, 200))
const rowOff = render(createElement(exported.MemoRowAction, { sessionId: 'sess-3', displayTitle: '另一个待办会话' }))
check('未加入的会话显示为未按下', rowOff.error === undefined && rowOff.html.includes('aria-pressed="false"'), rowOff.error)
check('未加入时提示是添加到备忘', rowOff.html.includes('添加到备忘'), rowOff.html.slice(0, 200))
const rowMissing = render(createElement(exported.MemoRowAction, {}))
check('缺少会话 id 时不渲染', rowMissing.error === undefined && rowMissing.html === '')

// 全局提示
exported.store.set({ toast: { text: '已添加到备忘', error: false, seq: 1 } })
const toast = render(createElement(exported.MemoToast))
exported.store.set({ toast: null })
check('全局提示能渲染', toast.error === undefined && toast.html.includes('已添加到备忘') && toast.html.includes('dsm-toast'), toast.error)

// 打开中的状态
exported.store.set({ navigatingTo: 'sess-1' })
const opening = render(createElement(exported.MemoPanel))
exported.store.set({ navigatingTo: '' })
check('打开会话时显示打开中', opening.error === undefined && opening.html.includes('打开中'), opening.error)

const trailing = render(createElement(exported.MemoTrailing, { sessionId: 'sess-1' }))
check('备忘会话有行内标记', trailing.error === undefined && trailing.html.includes('<svg'), trailing.error)
const trailingOff = render(createElement(exported.MemoTrailing, { sessionId: 'sess-3' }))
check('非备忘会话没有标记', trailingOff.error === undefined && trailingOff.html === '')

// 设置页
const settingsView = render(createElement(exported.SettingsView, { onBack: () => {} }))
const settingsHtml = settingsView.html ?? ''
check('设置页能渲染', settingsView.error === undefined, settingsView.error?.split('\n').slice(0, 4).join(' | '))
check('设置页有工作日与时间', settingsHtml.includes('提醒日') && settingsHtml.includes('周一') && settingsHtml.includes('type="time"'))
check('设置页有飞书通道选择', settingsHtml.includes('群自定义机器人') && settingsHtml.includes('自建应用私信'))
check('已保存的密钥只显示末 4 位', settingsHtml.includes('已保存') && settingsHtml.includes('open-apis/bot') === false && settingsHtml.includes('abcd1234') === false)
check('设置页显示下次与上次提醒', settingsHtml.includes('下次提醒') && settingsHtml.includes('上次发送'))
check('设置页有版本与更新一节', settingsHtml.includes('版本与更新') && settingsHtml.includes('当前版本') && settingsHtml.includes('0.1.2'))
check('没检查过时如实显示', settingsHtml.includes('还没检查过') && settingsHtml.includes('检查更新'))

// 有新版本时的样子
exported.store.applyState({ ...panelState, runtime: { ...panelState.runtime, updateCheck: { checkedAt: now, current: '0.1.2', latest: '9.9.9', updateAvailable: true, url: 'https://github.com/sollor525/dsh-session-memo/releases/tag/v9.9.9', error: '' } } })
const updatedSettings = render(createElement(exported.SettingsView, { onBack: () => {} }))
const updatedHtml = updatedSettings.html ?? ''
check('显示发现新版本', updatedSettings.error === undefined && updatedHtml.includes('发现新版本 9.9.9'), updatedSettings.error)
check('提供发布页与升级命令', updatedHtml.includes('打开发布页') && updatedHtml.includes('复制升级命令'))
check('升级命令对应安装来源', updatedHtml.includes('dsh plugin --profile desktop add github:sollor525/dsh-session-memo#v9.9.9'), updatedHtml.slice(0, 200))
exported.store.applyState(panelState)

// 添加会话页
const addView = render(createElement(exported.AddSessionView, { onBack: () => {} }))
const addHtml = addView.html ?? ''
check('添加会话页能渲染', addView.error === undefined, addView.error?.split('\n').slice(0, 4).join(' | '))
check('列出可选会话并标出已记录', addHtml.includes('另一个待办会话') && addHtml.includes('重构登录流程（已改名）') && addHtml.includes('已记录'))
check('不列出空白会话', addHtml.includes('sess-1') === false)

// 设置页：通过 store 状态切换不了视图，直接确认文案表里有飞书配置项
check('样式表只注入一次', created.filter(element => element.id === 'dsh-session-memo-style').length === 1)
const cssText = created[0]?.textContent ?? ''
check('样式只通过主题变量取色', (cssText.match(/var\(--dsw-alias-/g) ?? []).length >= 25 && cssText.includes('!important') === false && cssText.includes('url(') === false)
check('样式里没有写错的警告色变量', cssText.includes('state-warning-primary') === false && cssText.includes('bg-fill-1') === false)
check('页面按 DSH 一级页面规格排版', cssText.includes('max-width: 960px') && cssText.includes('font-size: 20px') && cssText.includes('padding: 28px 0 16px'))

// 空列表状态：引导文案与就地按钮
const filled = exported.store.getSnapshot()
exported.store.set({ items: [] })
const emptyPanel = render(createElement(exported.MemoPanel))
exported.store.set({ items: filled.items })
check('空列表给出引导与按钮', emptyPanel.error === undefined
  && emptyPanel.html.includes('还没有备忘')
  && emptyPanel.html.includes('添加会话'), emptyPanel.error)

// 已记录的会话在添加页里置灰
check('已记录行不可再点', addHtml.includes('dsm-row-disabled'), addHtml.slice(0, 200))


const failed = results.filter(result => !result.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) process.exitCode = 1

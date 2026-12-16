/**
 * dsh-session-memo 在浏览器页面里运行的部分。
 *
 * 三处界面：
 *   1. 左侧栏的「会话备忘」图标（sidebar.panellist），点开是主区域里的备忘面板（main）。
 *   2. 会话行悬停时出现的书签按钮（sidebar.workspaces.session.row.action），一键加入或移出。
 *   3. 会话行的「...」菜单里同一动作（sidebar.workspaces.session.menu.item），触屏也能用。
 *
 * 数据都来自 DSH 进程里的 /api/dsh-memo/*，这里只负责显示和操作。
 * 会话标题、所属工作区这些每次都用浏览器里现成的会话列表算，避免存下来的旧标题过时。
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-memo',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const { useState, useEffect, useMemo, useRef, useCallback } = React

    /** 左侧栏图标 id 与主面板 key 必须一致。 */
    const PANEL_ID = 'memo'
    /** 排在内置面板与「飞书」「记忆」之后。 */
    const PANEL_ORDER = 34
    const API_PREFIX = '/api/dsh-memo'
    const ROW_ACTION_ID = 'session-memo-toggle'
    /** 右键菜单里的书签图标 key。 */
    const MENU_ICON_KEY = 'session-memo.bookmark'
    const TRAILING_ID = 'session-memo-mark'
    /** 面板开着时的刷新间隔：别的窗口改了也能看到。 */
    const POLL_MS = 20_000

    // ─── 主题 ──────────────────────────────────────────────────────────
    // 颜色全部用 DSH 的主题变量，深浅色自动跟随；主按钮用 fill + foreground 这一对。
    const T = {
      text: 'var(--dsw-alias-label-primary, #1f2329)',
      desc: 'var(--dsw-alias-label-secondary, #646a73)',
      weak: 'var(--dsw-alias-label-tertiary, #8f959e)',
      border: 'var(--dsw-alias-border-l4, rgba(128, 134, 144, 0.32))',
      borderStrong: 'var(--dsw-alias-border-l3, rgba(128, 134, 144, 0.45))',
      field: 'var(--dsw-alias-bg-layer-1, rgba(128, 134, 144, 0.08))',
      hover: 'var(--dsw-alias-interactive-bg-hover, rgba(128, 134, 144, 0.14))',
      accent: 'var(--dsw-alias-state-business-primary, #3370ff)',
      accentSoft: 'var(--dsw-alias-interactive-bg-hover-accent, rgba(51, 112, 255, 0.12))',
      danger: 'var(--dsw-alias-state-error-primary, #d83931)',
      dangerSoft: 'var(--dsw-alias-interactive-bg-hover-danger, rgba(216, 57, 49, 0.12))',
      success: 'var(--dsw-alias-state-success-primary, #2ea121)',
      warn: 'var(--dsw-alias-state-warn-primary, #d88600)',
      cardFill: 'var(--dsw-alias-card-fill, rgba(128, 134, 144, 0.06))',
      onAccent: 'var(--dsw-alias-label-primary-foreground, #ffffff)',
      accentFill: 'var(--dsw-alias-button-primary-fill, #3370ff)',
      accentFillHover: 'var(--dsw-alias-button-primary-hover, #2860e1)',
    }

    const STYLE_ID = 'dsh-session-memo-style'
    const CSS = `
.dsm-root { display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 0 clamp(24px, 4vw, 48px); color: ${T.text}; font-size: 13px; line-height: 20px; }
@media (max-width: 767px) { .dsm-root { padding: 0 20px; } }
.dsm-head { display: flex; align-items: flex-start; gap: 16px; padding: 28px 0 16px; flex: none; width: 100%; max-width: 960px; margin-inline: auto; box-sizing: border-box; }
.dsm-head-title { font-size: 20px; font-weight: 500; line-height: 28px; margin: 0; }
.dsm-head-sub { font-size: 13px; line-height: 20px; color: ${T.desc}; margin-top: 4px; }
.dsm-head-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; padding-top: 2px; }
.dsm-body { flex: 1; min-height: 0; overflow: auto; padding: 4px 0 48px; }
.dsm-body > * { width: 100%; max-width: 960px; margin-inline: auto; box-sizing: border-box; }
.dsm-btn { height: 30px; padding: 0 12px; font: inherit; font-size: 13px; line-height: 1; border-radius: 6px; cursor: pointer; white-space: nowrap;
  color: ${T.text}; background: transparent; border: 0.5px solid ${T.borderStrong}; transition: background 120ms ease, border-color 120ms ease; }
.dsm-btn:hover:not(:disabled) { background: ${T.hover}; }
.dsm-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.dsm-btn-primary { color: ${T.onAccent}; background: ${T.accentFill}; border-color: transparent; }
.dsm-btn-primary:hover:not(:disabled) { background: ${T.accentFillHover}; }
.dsm-btn-danger { color: ${T.danger}; border-color: transparent; }
.dsm-btn-danger:hover:not(:disabled) { background: ${T.dangerHover}; }
.dsm-btn-quiet { border-color: transparent; color: ${T.desc}; }
.dsm-btn-quiet:hover:not(:disabled) { background: ${T.hover}; color: ${T.text}; }
.dsm-btn-quiet-danger { border-color: transparent; color: ${T.danger}; }
.dsm-btn-quiet-danger:hover:not(:disabled) { background: ${T.dangerSoft}; }
.dsm-notice { width: 100%; max-width: 960px; margin: 0 auto 12px; padding: 7px 10px; border-radius: 7px; font-size: 12px;
  background: ${T.accentSoft}; color: ${T.desc}; box-sizing: border-box; }
.dsm-notice-error { background: ${T.dangerSoft}; color: ${T.danger}; }
.dsm-group { margin-bottom: 24px; }
.dsm-group-head { display: flex; align-items: baseline; gap: 8px; margin: 0 0 8px; min-width: 0; }
.dsm-group-name { font-size: 13px; font-weight: 500; color: ${T.desc}; flex: none; }
.dsm-group-path { font-size: 12px; color: ${T.weak}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.dsm-tag { font-size: 11px; line-height: 18px; padding: 0 6px; border-radius: 4px; border: 0.5px solid ${T.borderStrong}; color: ${T.desc}; flex: none; }
.dsm-tag-remote { color: ${T.accent}; border-color: ${T.accent}; }
.dsm-card { border: 0.5px solid ${T.border}; border-radius: 10px; padding: 12px 14px; margin-bottom: 8px; background: ${T.cardFill}; }
.dsm-card:hover { border-color: ${T.borderStrong}; }
.dsm-card-done { opacity: 0.62; }
.dsm-card-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dsm-session { font-size: 14px; font-weight: 500; color: ${T.text}; background: none; border: none; padding: 0; cursor: pointer; text-align: left;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 46%; }
.dsm-session:hover { color: ${T.accent}; text-decoration: underline; }
.dsm-card-tools { margin-left: auto; display: flex; align-items: center; gap: 8px; flex: none; }
.dsm-note { width: 100%; box-sizing: border-box; margin-top: 10px; min-height: 48px; resize: vertical; font: inherit; font-size: 13px; line-height: 20px;
  color: ${T.text}; background: ${T.field}; border: 0.5px solid ${T.border}; border-radius: 7px; padding: 7px 9px; outline: none; }
.dsm-note:focus { border-color: ${T.accent}; }
.dsm-note::placeholder { color: ${T.weak}; }
.dsm-meta { display: flex; align-items: center; gap: 10px; margin-top: 8px; font-size: 12px; color: ${T.weak}; flex-wrap: wrap; }
.dsm-date { font: inherit; font-size: 12px; color: ${T.text}; background: ${T.field}; border: 0.5px solid ${T.border}; border-radius: 6px; padding: 2px 6px; }
.dsm-due-soon { color: ${T.warn}; }
.dsm-due-late { color: ${T.danger}; }
.dsm-empty { padding: 56px 0; text-align: center; color: ${T.weak}; font-size: 13px; line-height: 22px; }
.dsm-empty-title { font-size: 14px; color: ${T.desc}; margin-bottom: 4px; }
.dsm-empty-action { margin-top: 16px; }
.dsm-sec { border: 0.5px solid ${T.border}; border-radius: 10px; padding: 14px 16px; margin-bottom: 16px; }
.dsm-sec-title { font-size: 16px; font-weight: 500; line-height: 24px; margin: 0 0 4px; }
.dsm-sec-desc { font-size: 12px; color: ${T.weak}; margin: 0 0 12px; line-height: 20px; }
.dsm-field { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
.dsm-field-label { width: 96px; flex: none; font-size: 13px; color: ${T.desc}; }
.dsm-input { flex: 1; min-width: 160px; height: 30px; box-sizing: border-box; padding: 0 9px; font: inherit; font-size: 13px; color: ${T.text};
  background: ${T.field}; border: 0.5px solid ${T.border}; border-radius: 7px; outline: none; }
.dsm-input:focus { border-color: ${T.accent}; }
.dsm-input::placeholder { color: ${T.weak}; }
.dsm-select { flex: none; height: 30px; font: inherit; font-size: 13px; color: ${T.text}; background: ${T.field};
  border: 0.5px solid ${T.border}; border-radius: 7px; padding: 0 6px; }
.dsm-check { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: ${T.text}; cursor: pointer; }
.dsm-check input { width: 14px; height: 14px; accent-color: ${T.accent}; }
.dsm-days { display: flex; gap: 6px; flex-wrap: wrap; }
.dsm-day { min-width: 36px; height: 28px; padding: 0 10px; font: inherit; font-size: 12px; border-radius: 999px; cursor: pointer;
  color: ${T.desc}; background: transparent; border: 0.5px solid ${T.borderStrong}; }
.dsm-day-on { color: ${T.onAccent}; background: ${T.accentFill}; border-color: transparent; }
.dsm-hint { font-size: 12px; color: ${T.weak}; line-height: 20px; margin: 8px 0 0; }
.dsm-row { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 7px; min-width: 0; }
.dsm-row:not(.dsm-row-disabled) { cursor: pointer; }
.dsm-row:not(.dsm-row-disabled):hover { background: ${T.hover}; }
.dsm-row-disabled { opacity: 0.55; cursor: default; }
.dsm-row-title { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsm-row-sub { font-size: 12px; color: ${T.weak}; margin-left: auto; flex: none; }
.dsm-search { width: 100%; box-sizing: border-box; margin-bottom: 10px; min-width: 0; }
.dsm-status { font-size: 12px; color: ${T.weak}; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; line-height: 20px; }
.dsm-status-bad { color: ${T.danger}; }
.dsm-saved { font-size: 12px; color: ${T.success}; }
.dsm-subhead { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
.dsm-toast { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 1200; box-sizing: border-box;
  max-width: min(560px, calc(100vw - 40px)); padding: 8px 14px; border-radius: 8px; font-size: 13px; line-height: 20px;
  color: var(--dsw-alias-toast-label, var(--dsw-alias-label-primary));
  background: var(--dsw-alias-toast-bg, var(--dsw-alias-bg-overlay));
  box-shadow: var(--dsw-elevation-prominent, 0 6px 24px rgba(0, 0, 0, 0.18)); pointer-events: none; }
.dsm-toast-error { color: var(--dsw-alias-state-error-primary, #d83931); }
`
    /** 注入一次样式表，返回卸载时的清理函数。 */
    function ensureStyle() {
      if (typeof document === 'undefined') return () => {}
      const existing = document.getElementById(STYLE_ID)
      if (existing !== null) return () => {}
      const element = document.createElement('style')
      element.id = STYLE_ID
      element.textContent = CSS
      document.head.appendChild(element)
      return () => {
        if (element.parentNode !== null && element.parentNode !== undefined) element.parentNode.removeChild(element)
      }
    }

    // ─── 文案 ──────────────────────────────────────────────────────────
    const ZH = {
      'title': '会话备忘（Session Memos）',
      'subtitle': '共 {total} 条 · 待办 {pending} 条',
      'add': '添加会话',
      'addToMemo': '添加到备忘',
      'removeFromMemo': '删除备忘',
      'menuFailed': '会话备忘操作失败，请再试一次',
      'settings': '提醒设置',
      'back': '返回列表',
      'refresh': '刷新',
      'empty': '还没有备忘',
      'emptyHint': '在会话上点书签按钮，或点右上角「添加会话」，把要跟进的会话记下来。',
      'notePlaceholder': '备注：下次从这里继续做什么？',
      'save': '保存备注',
      'saved': '已保存',
      'open': '打开会话',
      'opening': '打开中…',
      'done': '标记完成',
      'reopen': '恢复待办',
      'remove': '删除',
      'removeConfirm': '确认删除',
      'cancel': '取消',
      'remote': '远程',
      'missing': '会话已不在列表中',
      'noWorkspace': '未归属工作区',
      'due': '目标日期',
      'updated': '更新于 {time}',
      'overdue': '已过期 {days} 天',
      'dueToday': '今天到期',
      'dueIn': '还有 {days} 天',
      'addTitle': '选择要记录的会话',
      'searchPlaceholder': '按会话标题搜索…',
      'searchEmpty': '没有匹配的会话',
      'already': '已记录',
      'doneGroup': '已完成的备忘',
      'weekday.0': '周日',
      'weekday.1': '周一',
      'weekday.2': '周二',
      'weekday.3': '周三',
      'weekday.4': '周四',
      'weekday.5': '周五',
      'weekday.6': '周六',
      'remindTitle': '工作日提醒',
      'remindDesc': '到点后把未完成的备忘记成一条飞书消息发出去。DSH 没开着的那天不会发，下次启动当天会补发一次。',
      'remindEnabled': '开启定时提醒',
      'onlyPending': '没有待办时不发送',
      'weekdays': '提醒日',
      'time': '提醒时间',
      'feishuTitle': '飞书通知方式',
      'feishuDesc': '两种任选其一：群自定义机器人地址最省事；自建应用私信需要 App ID 与 App Secret。密钥保存在 DSH 的凭据服务里，界面上不会显示原文。',
      'channel': '发送方式',
      'channel.none': '不发送',
      'channel.webhook': '群自定义机器人',
      'channel.app': '自建应用私信',
      'webhookUrl': '机器人地址',
      'webhookSecret': '签名密钥',
      'atOpenId': '@某人 open_id',
      'appId': 'App ID',
      'appSecret': 'App Secret',
      'receiveIdType': '接收人类型',
      'receiveId': '接收人',
      'domain': '开放平台域名',
      'secretSaved': '已保存（{tail}），留空表示不改',
      'secretSet': '已保存，留空表示不改',
      'saveSettings': '保存设置',
      'testSend': '发送测试消息',
      'sendNow': '立即发送一次',
      'sending': '发送中…',
      'loading': '载入中…',
      'lastSend': '上次发送：{time}',
      'neverSent': '还没发送过',
      'nextSend': '下次提醒：{time}',
      'remindOff': '定时提醒已关闭',
      'dataFile': '数据文件：{path}',
      'versionTitle': '版本与更新',
      'versionDesc': 'DSH 自带的「检查更新」只对从 npm 安装的插件生效；本插件在 GitHub 上发布，所以在这里查最新版本。',
      'versionLabel': '当前版本',
      'checkNow': '检查更新',
      'checkingNow': '检查中…',
      'upToDate': '已是最新版本',
      'hasUpdate': '发现新版本 {version}',
      'checkFailed': '检查失败：{message}',
      'lastChecked': '上次检查：{time}',
      'neverChecked': '还没检查过',
      'openRelease': '打开发布页',
      'copyUpgrade': '复制升级命令',
      'upgradeCopied': '升级命令已复制',
      'upgradeHint': '要升级就执行下面这条命令，然后重启 DSH：',
      'devInstallHint': '本机是本地目录（软链接）安装，更新请在源码目录 git pull 后重启 DSH。',
      'pluginVersion': '插件版本：{version}',
      'savedOk': '已保存',
      'openFailed': '打开会话失败：{message}',
      'dueHint': '留空表示没有具体日期',
      'receiveIdHint': '填你的飞书邮箱最省事；也可填 open_id、user_id 或群 chat_id',
      'armRemove': '再点一次移出备忘',
      'doneHint': '已标记完成，可在「已完成的备忘」里恢复',
      'reopenedHint': '已恢复到待办',
      'truncated': '只列出最近 {shown} 条，输入关键字缩小范围',
      'noSessions': '当前还没有任何会话',
      'loadingList': '会话列表载入中…',
      'credentialsFile': '当前 DSH 配置档没有可用的密钥保管服务，密钥会保存到数据文件里，请注意文件权限。',
    }
    const EN = {
      'title': 'Session memos',
      'subtitle': '{total} total · {pending} open',
      'add': 'Add session',
      'addToMemo': 'Add to memos',
      'removeFromMemo': 'Remove from memos',
      'menuFailed': 'Session memo action failed; please try again',
      'settings': 'Reminder settings',
      'back': 'Back to list',
      'refresh': 'Refresh',
      'empty': 'No memos yet',
      'emptyHint': 'Use the bookmark button on a session row, or "Add session" at the top right, to remember the sessions you want to follow up.',
      'notePlaceholder': 'Note: where should this pick up next time?',
      'save': 'Save note',
      'saved': 'Saved',
      'open': 'Open session',
      'opening': 'Opening…',
      'done': 'Mark done',
      'reopen': 'Reopen',
      'remove': 'Delete',
      'removeConfirm': 'Confirm delete',
      'cancel': 'Cancel',
      'remote': 'Remote',
      'missing': 'Session is no longer listed',
      'noWorkspace': 'No workspace',
      'due': 'Target date',
      'updated': 'updated {time}',
      'overdue': '{days} days overdue',
      'dueToday': 'due today',
      'dueIn': 'due in {days} days',
      'addTitle': 'Pick a session to remember',
      'searchPlaceholder': 'Search session titles…',
      'searchEmpty': 'No matching session',
      'already': 'Added',
      'doneGroup': 'Completed memos',
      'weekday.0': 'Sun',
      'weekday.1': 'Mon',
      'weekday.2': 'Tue',
      'weekday.3': 'Wed',
      'weekday.4': 'Thu',
      'weekday.5': 'Fri',
      'weekday.6': 'Sat',
      'remindTitle': 'Weekday reminder',
      'remindDesc': 'At the chosen time, open memos are sent as one Feishu message. Days when DSH is closed are skipped; a missed same-day reminder is sent once after the next start.',
      'remindEnabled': 'Enable scheduled reminder',
      'onlyPending': 'Skip when nothing is open',
      'weekdays': 'Days',
      'time': 'Time',
      'feishuTitle': 'Feishu delivery',
      'feishuDesc': 'Pick one: a group custom-bot webhook is simplest; an app DM needs App ID and App Secret. Secrets live in DSH\'s credential store and are never shown again.',
      'channel': 'Channel',
      'channel.none': 'Off',
      'channel.webhook': 'Group bot webhook',
      'channel.app': 'App direct message',
      'webhookUrl': 'Webhook URL',
      'webhookSecret': 'Sign secret',
      'atOpenId': '@mention open_id',
      'appId': 'App ID',
      'appSecret': 'App Secret',
      'receiveIdType': 'Receiver type',
      'receiveId': 'Receiver',
      'domain': 'Open platform domain',
      'secretSaved': 'Saved ({tail}) — leave blank to keep',
      'secretSet': 'Saved — leave blank to keep',
      'saveSettings': 'Save settings',
      'testSend': 'Send a test message',
      'sendNow': 'Send one now',
      'sending': 'Sending…',
      'loading': 'Loading…',
      'lastSend': 'Last send: {time}',
      'neverSent': 'Never sent',
      'nextSend': 'Next reminder: {time}',
      'remindOff': 'Scheduled reminder is off',
      'dataFile': 'Data file: {path}',
      'versionTitle': 'Version and updates',
      'versionDesc': "DSH's built-in update check only covers plugins installed from npm; this plugin ships on GitHub, so the latest version is checked here.",
      'versionLabel': 'Current version',
      'checkNow': 'Check for updates',
      'checkingNow': 'Checking…',
      'upToDate': 'Up to date',
      'hasUpdate': 'Version {version} is available',
      'checkFailed': 'Check failed: {message}',
      'lastChecked': 'last checked {time}',
      'neverChecked': 'Not checked yet',
      'openRelease': 'Open release page',
      'copyUpgrade': 'Copy upgrade command',
      'upgradeCopied': 'Upgrade command copied',
      'upgradeHint': 'To upgrade, run this command and restart DSH:',
      'devInstallHint': 'This machine has a local directory (linked) install; run git pull in the source directory and restart DSH.',
      'pluginVersion': 'Plugin version: {version}',
      'savedOk': 'Saved',
      'openFailed': 'Could not open the session: {message}',
      'dueHint': 'Leave empty for no specific date',
      'receiveIdHint': 'Your Feishu email is easiest; open_id, user_id and group chat_id also work',
      'armRemove': 'Click again to remove from memos',
      'doneHint': 'Marked done — restore it under "Completed memos"',
      'reopenedHint': 'Reopened',
      'truncated': 'Showing the latest {shown} sessions; type a keyword to narrow it down',
      'noSessions': 'There are no sessions yet',
      'loadingList': 'Loading sessions…',
      'credentialsFile': 'This DSH profile has no secret store available, so secrets are saved in the data file. Mind the file permissions.',
    }

    let translate = (key, params) => format(ZH[key] ?? key, params)
    function format(template, params) {
      if (params === undefined) return template
      return template.replace(/\{(\w+)\}/g, (whole, key) => (params[key] === undefined ? whole : String(params[key])))
    }

    // ─── 数据存取 ──────────────────────────────────────────────────────
    /** 从 DSH 拿到的几个服务，由 apply 填入；组件用它们读会话列表和打开会话。 */
    const services = { sessions: undefined, workspaces: undefined, uiWorkspace: undefined, contextMenus: undefined }

    const store = {
      snapshot: {
        ready: false,
        loading: false,
        error: '',
        notice: '',
        items: [],
        settings: null,
        runtime: null,
        secrets: null,
        navigatingTo: '',
        toast: null,
      },
      /** 上一次应用的数据内容：内容没变就不通知订阅者，省掉整列表重绘。 */
      appliedSignature: '',
      listeners: new Set(),
      getSnapshot() {
        return store.snapshot
      },
      subscribe(listener) {
        store.listeners.add(listener)
        return () => { store.listeners.delete(listener) }
      },
      set(patch) {
        store.snapshot = { ...store.snapshot, ...patch }
        for (const listener of [...store.listeners]) listener()
      },
      applyState(state) {
        if (state === null || typeof state !== 'object') return
        const items = Array.isArray(state.items) ? state.items : []
        const settings = state.settings ?? store.snapshot.settings
        const runtime = state.runtime ?? store.snapshot.runtime
        const secrets = state.secrets ?? store.snapshot.secrets
        // 时间戳每次都会变，比较内容时跳过它们，其余运行时字段（检查更新结果等）要参与比较。
        const runtimeKey = runtime === null ? null : { ...runtime, now: 0, nextAt: 0 }
        const signature = JSON.stringify([items, settings, secrets, runtimeKey])
        if (signature === store.appliedSignature && store.snapshot.ready) return
        store.appliedSignature = signature
        store.set({ ready: true, items, settings, runtime, secrets })
      },
    }

    function useStore() {
      return useObservable(store)
    }

    /** 兼容没有 useSyncExternalStore 的 React 版本；第三个参数让服务端渲染时也能取到当前数据。 */
    function useObservable(source) {
      if (typeof React.useSyncExternalStore === 'function') {
        return React.useSyncExternalStore(
          useCallback(listener => source.subscribe(listener), []),
          useCallback(() => source.getSnapshot(), []),
          useCallback(() => source.getSnapshot(), []),
        )
      }
      const [value, setValue] = useState(() => source.getSnapshot())
      useEffect(() => {
        setValue(source.getSnapshot())
        return source.subscribe(() => setValue(source.getSnapshot()))
      }, [])
      return value
    }

    function useSessionsState() {
      const sessions = services.sessions
      const fallback = useMemo(() => ({ ids: [], byId: {} }), [])
      const list = sessions?.list
      return useObservable(list ?? { getSnapshot: () => fallback, subscribe: () => () => {} })
    }

    function useWorkspacesState() {
      const workspaces = services.workspaces
      const fallback = useMemo(() => ({ items: [] }), [])
      const list = workspaces?.list
      return useObservable(list ?? { getSnapshot: () => fallback, subscribe: () => () => {} })
    }

    async function call(method, body) {
      const response = await fetch(`${API_PREFIX}/${method}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      const payload = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }))
      if (response.ok !== true || payload.ok !== true) {
        throw new Error(typeof payload.error === 'string' && payload.error !== '' ? payload.error : `HTTP ${response.status}`)
      }
      if (payload.state !== undefined) store.applyState(payload.state)
      return payload
    }

    async function refresh() {
      // 正在切换会话时不刷新：一次状态往返和导航抢在一起，只会让切换更难等。
      if (store.snapshot.loading || navigationPending) return
      store.set({ loading: true })
      try {
        const payload = await call('state')
        store.applyState(payload.state)
        store.set({ error: '' })
      } catch (error) {
        store.set({ error: String(error && error.message ? error.message : error) })
      } finally {
        store.set({ loading: false })
      }
    }

    /** 正在打开某条会话：此刻不再轮询，卡片上也显示「打开中」。 */
    let navigationPending = false

    /**
     * 操作结果用整个页面右下角的小提示反馈，而不是只在面板里显示：
     * 从会话行按钮或右键菜单操作时面板根本没打开，也必须能看到结果。
     */
    let toastSeq = 0
    function notify(text, isError) {
      if (typeof text !== 'string' || text === '') return
      toastSeq += 1
      const seq = toastSeq
      store.set({ toast: { text, error: isError === true, seq } })
      window.setTimeout(() => {
        const current = store.getSnapshot().toast
        if (current !== null && current !== undefined && current.seq === seq) store.set({ toast: null })
      }, 2600)
    }

    // ─── 会话信息 ──────────────────────────────────────────────────────
    function isRemotePath(path) {
      return typeof path === 'string' && /[\\/]remote-workspaces[\\/]/i.test(path)
    }

    /**
     * 用浏览器里现成的会话列表与工作区列表算出一条备忘的当前信息。
     * 存下来的只是加入备忘时记下的信息，会话改名后这里会显示新名字。
     */
    /** 会话到工作区的对应表，跟着工作区列表一起缓存：每个会话都扫一遍工作区太费时。 */
    let workspaceIndex = { source: undefined, bySession: new Map() }

    function workspaceIndexOf(sessionId) {
      const snapshot = services.workspaces?.list?.getSnapshot()
      if (snapshot === undefined || snapshot === null) return undefined
      if (workspaceIndex.source !== snapshot) {
        const bySession = new Map()
        for (const workspace of snapshot.items ?? []) {
          for (const id of workspace.sessionIds ?? []) bySession.set(id, workspace)
        }
        workspaceIndex = { source: snapshot, bySession }
      }
      return workspaceIndex.bySession.get(sessionId)
    }

    function describeSession(sessionId, item) {
      const sessions = services.sessions?.list?.getSnapshot() ?? { ids: [], byId: {} }
      const summary = sessions.byId === undefined ? undefined : sessions.byId[sessionId]
      const listed = workspaceIndexOf(sessionId)
      const cwd = summary?.cwd ?? ''
      let workspace = listed
      if (workspace === undefined && typeof cwd === 'string' && cwd !== '') {
        workspace = (services.workspaces?.list?.getSnapshot()?.items ?? []).find((candidate) => {
          const path = candidate.path
          return typeof path === 'string' && path !== ''
            && (cwd === path || cwd.startsWith(`${path}\\`) || cwd.startsWith(`${path}/`))
        })
      }
      const path = workspace?.path ?? cwd ?? ''
      return {
        missing: summary === undefined,
        title: (summary?.displayTitle ?? summary?.title ?? '').trim(),
        workspaceId: workspace?.workspaceId ?? '',
        workspaceTitle: (workspace?.title ?? '').trim(),
        workspacePath: typeof path === 'string' ? path : '',
        cwd: typeof cwd === 'string' ? cwd : '',
        remote: isRemotePath(path) || Boolean(item?.remote && !path),
      }
    }

    function addSessionPayload(sessionId, item) {
      const detail = describeSession(sessionId, item)
      return {
        sessionId,
        session: {
          sessionTitle: detail.title,
          workspaceId: detail.workspaceId,
          workspaceTitle: detail.workspaceTitle,
          workspacePath: detail.workspacePath,
          cwd: detail.cwd,
          remote: detail.remote,
        },
      }
    }

    async function addSession(sessionId) {
      try {
        await call('items.add', addSessionPayload(sessionId))
        notify(translate('savedOk'))
        return true
      } catch (error) {
        notify(String(error && error.message ? error.message : error), true)
        return false
      }
    }

    async function removeSession(sessionId) {
      const snapshot = store.getSnapshot()
      const item = snapshot.items.find(candidate => candidate.sessionId === sessionId)
      if (item === undefined) return false
      return removeItem(item.id)
    }

    async function removeItem(id) {
      try {
        await call('items.remove', { id })
        return true
      } catch (error) {
        notify(String(error && error.message ? error.message : error), true)
        return false
      }
    }

    async function updateItem(id, patch) {
      try {
        await call('items.update', { id, patch })
        return true
      } catch (error) {
        notify(String(error && error.message ? error.message : error), true)
        return false
      }
    }

    function isMemorized(sessionId) {
      return store.getSnapshot().items.some(item => item.sessionId === sessionId)
    }

    /**
     * 打开会话。先打开再关面板：打开失败时会话没切走，面板还在，
     * 失败原因才看得见（成功时 uiWorkspace 自己会把主区域切回对话）。
     * 切换本身是同步的，先让「打开中」画出来再切，点击才不显得没反应。
     */
    function openSession(sessionId) {
      if (navigationPending) return
      navigationPending = true
      store.set({ navigatingTo: sessionId })
      window.setTimeout(() => {
        try {
          services.uiWorkspace?.openSession?.(sessionId)
        } catch (error) {
          navigationPending = false
          store.set({ navigatingTo: '' })
          notify(translate('openFailed', { message: String(error && error.message ? error.message : error) }), true)
          return
        }
        // 正常情况下主区域已经切走；3 秒后自动解除，避免极端情况下一直不刷新。
        window.setTimeout(() => {
          navigationPending = false
          store.set({ navigatingTo: '' })
        }, 3000)
      }, 0)
    }

    // ─── 时间显示 ──────────────────────────────────────────────────────
    function pad(value) {
      return String(value).padStart(2, '0')
    }

    function dateText(timestamp) {
      if (!timestamp) return ''
      const date = new Date(timestamp)
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    function dueHint(dueDate) {
      if (dueDate === '') return null
      const today = new Date()
      const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
      const start = new Date(`${todayKey}T00:00:00`)
      const target = new Date(`${dueDate}T00:00:00`)
      const days = Math.round((target.getTime() - start.getTime()) / 86_400_000)
      if (Number.isNaN(days)) return null
      if (days < 0) return { text: translate('overdue', { days: -days }), tone: 'late' }
      if (days === 0) return { text: translate('dueToday'), tone: 'soon' }
      return { text: translate('dueIn', { days }), tone: days <= 3 ? 'soon' : '' }
    }

    function nextReminderText(settings, runtime) {
      if (settings === null || runtime === null) return ''
      if (settings.reminderEnabled !== true) return translate('remindOff')
      const next = Number(runtime.nextAt) || 0
      if (next === 0) return translate('remindOff')
      return translate('nextSend', { time: dateText(next) })
    }

    // ─── 图标 ──────────────────────────────────────────────────────────
    // 统一按 24×24 的画布描边，图形占满约 20×20，和 DSH 自带的线条图标看起来一样大。
    function BookmarkGlyph({ size, filled }) {
      return React.createElement('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeWidth: filled ? 1.2 : 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        style: { display: 'block' },
      }, React.createElement('path', {
        d: 'M6 4.6h12v15.2a.5.5 0 0 1-.77.42L12 17.1l-5.23 3.12A.5.5 0 0 1 6 19.8Z',
      }), filled ? null : React.createElement('path', { d: 'M9 9.2h6M9 12.6h4' }))
    }

    /** 左侧栏的全局面板图标：尺寸由 DSH 传入，颜色跟随所在行的文字。 */
    function MemoIcon(props) {
      return React.createElement(BookmarkGlyph, { size: props?.size ?? 16, filled: false })
    }

    // ─── 会话行上的按钮 ───────────────────────────────────────────────
    function MemoRowAction(props) {
      const snapshot = useStore()
      const sessionId = props?.sessionId
      const memorized = snapshot.ready && sessionId !== undefined && isMemorized(sessionId)
      const [busy, setBusy] = useState(false)
      const [failed, setFailed] = useState('')
      /** 已备忘的行要再点一次才移出，免得误点一下连备注一起删掉。 */
      const [armed, setArmed] = useState(false)
      if (sessionId === undefined) return null
      const label = memorized
        ? (armed ? translate('armRemove') : translate('removeFromMemo'))
        : translate('addToMemo')
      return React.createElement('button', {
        type: 'button',
        title: failed !== '' ? failed : label,
        'aria-label': label,
        'aria-pressed': memorized,
        disabled: busy,
        onClick: async (event) => {
          event.stopPropagation()
          event.preventDefault()
          if (memorized && !armed) {
            setArmed(true)
            window.setTimeout(() => setArmed(false), 4000)
            return
          }
          setArmed(false)
          setBusy(true)
          try {
            const ok = memorized ? await removeSession(sessionId) : await addSession(sessionId)
            if (!ok) {
              setFailed(store.getSnapshot().error || label)
              window.setTimeout(() => setFailed(''), 4000)
            }
          } finally {
            setBusy(false)
          }
        },
        // 与 DSH 自带的会话行按钮同尺寸：24×24、-4px 外边距、14px 图标。
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 24, height: 24, margin: -4, padding: 0, borderRadius: 4, cursor: 'pointer',
          color: failed !== '' || armed ? T.danger : memorized ? T.accent : T.weak,
          background: memorized && !armed ? T.accentSoft : 'transparent',
          border: 'none',
        },
      }, React.createElement(BookmarkGlyph, { size: 14, filled: memorized }))
    }

    /** 会话菜单里的图标：DSH 会把这块统一设为 14×14。 */
    function ContextMenuIcon() {
      return React.createElement(BookmarkGlyph, { size: 14, filled: false })
    }

    /** 全局小提示：加入、移出、保存、发送的结果都在这里显示，面板没打开也能看到。 */
    function MemoToast() {
      const snapshot = useStore()
      const toast = snapshot.toast
      if (toast === null || toast === undefined) return null
      return React.createElement('div', {
        className: `dsm-toast${toast.error ? ' dsm-toast-error' : ''}`,
        role: 'status',
        'aria-live': 'polite',
      }, toast.text)
    }

    /** 会话行时间后面的小标记：这条会话有备忘。 */
    function MemoTrailing(props) {
      const snapshot = useStore()
      const sessionId = props?.sessionId
      if (!snapshot.ready || sessionId === undefined || !isMemorized(sessionId)) return null
      return React.createElement('span', {
        title: translate('title'),
        style: { display: 'inline-flex', alignItems: 'center', color: T.accent, opacity: 0.85 },
      }, React.createElement(BookmarkGlyph, { size: 12, filled: true }))
    }

    // ─── 备忘卡片 ──────────────────────────────────────────────────────
    function MemoCard({ item }) {
      const snapshot = useStore()
      const detail = describeSession(item.sessionId, item)
      const [draft, setDraft] = useState(item.note)
      const [saved, setSaved] = useState(false)
      const [confirmRemove, setConfirmRemove] = useState(false)
      const [saving, setSaving] = useState(false)
      const noteRef = useRef(item.note)
      const due = dueHint(item.dueDate)

      useEffect(() => {
        setDraft(item.note)
        noteRef.current = item.note
      }, [item.note])

      const save = useCallback(async () => {
        if (draft === noteRef.current) return
        setSaving(true)
        const ok = await updateItem(item.id, { note: draft })
        setSaving(false)
        if (ok) {
          noteRef.current = draft
          setSaved(true)
          window.setTimeout(() => setSaved(false), 1600)
        }
      }, [draft, item.id])

      const title = detail.title !== '' ? detail.title : (item.sessionTitle || translate('missing'))
      const where = detail.workspaceTitle !== '' ? detail.workspaceTitle : (item.workspaceTitle || translate('noWorkspace'))
      const remote = detail.remote
      const opening = snapshot.navigatingTo === item.sessionId

      return React.createElement('div', { className: `dsm-card${item.done ? ' dsm-card-done' : ''}` }, [
        React.createElement('div', { className: 'dsm-card-top', key: 'top' }, [
          React.createElement('button', {
            key: 'title',
            type: 'button',
            className: 'dsm-session',
            title: `${title} · ${where}`,
            onClick: () => openSession(item.sessionId),
          }, title),
          remote ? React.createElement('span', { key: 'remote', className: 'dsm-tag dsm-tag-remote' }, translate('remote')) : null,
          detail.missing ? React.createElement('span', { key: 'missing', className: 'dsm-tag', title: translate('missing') }, '?') : null,
          React.createElement('span', { key: 'where', className: 'dsm-tag' }, where),
          saved ? React.createElement('span', { key: 'saved', className: 'dsm-saved' }, translate('saved')) : null,
          React.createElement('div', { className: 'dsm-card-tools', key: 'tools' }, [
            React.createElement('button', {
              key: 'open', type: 'button', className: 'dsm-btn dsm-btn-quiet',
              disabled: opening,
              onClick: () => openSession(item.sessionId),
            }, opening ? translate('opening') : translate('open')),
            React.createElement('button', {
              key: 'done', type: 'button', className: 'dsm-btn dsm-btn-quiet',
              onClick: async () => {
                const ok = await updateItem(item.id, { done: !item.done })
                if (ok) notify(item.done ? translate('reopenedHint') : translate('doneHint'))
              },
            }, item.done ? translate('reopen') : translate('done')),
            confirmRemove
              ? React.createElement('button', {
                key: 'remove', type: 'button', className: 'dsm-btn dsm-btn-danger',
                onClick: () => { void removeItem(item.id) },
                onBlur: () => setConfirmRemove(false),
              }, translate('removeConfirm'))
              : React.createElement('button', {
                key: 'remove', type: 'button', className: 'dsm-btn dsm-btn-quiet-danger',
                onClick: () => setConfirmRemove(true),
              }, translate('remove')),
          ]),
        ]),
        React.createElement('textarea', {
          key: 'note',
          className: 'dsm-note',
          value: draft,
          placeholder: translate('notePlaceholder'),
          onChange: (event) => setDraft(event.target.value),
          onBlur: () => { void save() },
          onKeyDown: (event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              void save()
            }
          },
        }),
        React.createElement('div', { className: 'dsm-meta', key: 'meta' }, [
          React.createElement('span', { key: 'due-label' }, translate('due')),
          React.createElement('input', {
            key: 'due',
            className: 'dsm-date',
            type: 'date',
            value: item.dueDate,
            onChange: (event) => { void updateItem(item.id, { dueDate: event.target.value }) },
          }),
          due === null ? null : React.createElement('span', {
            key: 'due-hint',
            className: due.tone === 'late' ? 'dsm-due-late' : due.tone === 'soon' ? 'dsm-due-soon' : undefined,
          }, due.text),
          React.createElement('span', { key: 'spacer', style: { flex: 1 } }),
          saving ? React.createElement('span', { key: 'saving' }, translate('sending')) : null,
          React.createElement('span', { key: 'updated' }, translate('updated', { time: dateText(item.updatedAt) })),
        ]),
      ])
    }

    // ─── 添加会话 ──────────────────────────────────────────────────────
    function AddSessionView({ onBack }) {
      const sessions = useSessionsState()
      const workspaces = useWorkspacesState()
      const snapshot = useStore()
      const [query, setQuery] = useState('')
      const [busyId, setBusyId] = useState('')

      const rows = useMemo(() => {
        const byId = sessions.byId ?? {}
        const known = new Set(snapshot.items.map(item => item.sessionId))
        const workspaceOf = new Map()
        for (const workspace of workspaces.items ?? []) {
          for (const id of workspace.sessionIds ?? []) workspaceOf.set(id, workspace)
        }
        const keyword = query.trim().toLowerCase()
        const matched = (sessions.ids ?? [])
          .map((id) => {
            const summary = byId[id]
            if (summary === undefined || summary.blank === true) return null
            if (summary.origin === 'subagent') return null
            const title = (summary.displayTitle ?? summary.title ?? '').trim() || id
            const workspace = workspaceOf.get(id)
            const path = workspace?.path ?? summary.cwd ?? ''
            return {
              id,
              title,
              workspaceTitle: (workspace?.title ?? '').trim(),
              workspacePath: typeof path === 'string' ? path : '',
              remote: isRemotePath(path),
              updatedAt: Number(summary.updatedAt) || 0,
              added: known.has(id),
            }
          })
          .filter(Boolean)
          .filter(row => keyword === '' || row.title.toLowerCase().includes(keyword) || row.workspaceTitle.toLowerCase().includes(keyword))
          .sort((left, right) => right.updatedAt - left.updatedAt)
        return { items: matched.slice(0, 80), total: matched.length }
      }, [sessions, workspaces, snapshot.items, query])

      const availableSessions = (sessions.ids ?? []).length
      let emptyNote = null
      if (rows.items.length === 0) {
        if (availableSessions === 0) emptyNote = translate('loadingList')
        else if (query.trim() === '') emptyNote = translate('noSessions')
        else emptyNote = translate('searchEmpty')
      }

      return React.createElement('div', null, [
        React.createElement('div', { key: 'bar', className: 'dsm-subhead' }, [
          React.createElement('button', { key: 'back', type: 'button', className: 'dsm-btn dsm-btn-quiet', onClick: onBack }, `← ${translate('back')}`),
          React.createElement('span', { key: 'title', style: { fontSize: 16, fontWeight: 500 } }, translate('addTitle')),
        ]),
        React.createElement('input', {
          key: 'search',
          className: 'dsm-input dsm-search',
          value: query,
          autoFocus: true,
          placeholder: translate('searchPlaceholder'),
          onChange: (event) => setQuery(event.target.value),
        }),
        emptyNote !== null
          ? React.createElement('div', { key: 'empty', className: 'dsm-empty' }, emptyNote)
          : React.createElement('div', { key: 'list' }, [
            ...rows.items.map(row => React.createElement('div', {
              key: row.id,
              className: `dsm-row${row.added ? ' dsm-row-disabled' : ''}`,
              onClick: async () => {
                if (row.added || busyId !== '') return
                setBusyId(row.id)
                const ok = await addSession(row.id)
                setBusyId('')
                if (ok) onBack()
              },
            }, [
              React.createElement('span', { key: 'title', className: 'dsm-row-title' }, row.title),
              row.remote ? React.createElement('span', { key: 'remote', className: 'dsm-tag dsm-tag-remote' }, translate('remote')) : null,
              row.workspaceTitle !== ''
                ? React.createElement('span', { key: 'ws', className: 'dsm-tag' }, row.workspaceTitle)
                : null,
              React.createElement('span', {
                key: 'state',
                className: 'dsm-row-sub',
              }, row.added ? translate('already') : (row.updatedAt ? dateText(row.updatedAt) : '')),
            ])),
            rows.total > rows.items.length
              ? React.createElement('p', { key: 'more', className: 'dsm-hint' },
                translate('truncated', { shown: rows.items.length }))
              : null,
          ]),
      ])
    }

    // ─── 提醒设置 ──────────────────────────────────────────────────────
    function SettingsView({ onBack }) {
      const snapshot = useStore()
      const settings = snapshot.settings
      const runtime = snapshot.runtime
      const secrets = snapshot.secrets ?? {}
      const [draft, setDraft] = useState(settings)
      const [secretDraft, setSecretDraft] = useState({ webhookUrl: '', webhookSecret: '', appSecret: '' })
      const [busy, setBusy] = useState('')
      const [checking, setChecking] = useState(false)
      const initialized = useRef(false)
      const autoChecked = useRef(false)

      // 只在第一次拿到设置时填一次草稿：面板每 20 秒会刷新一次，
      // 每次都覆盖的话，正在改的字段会被悄悄改回去。
      useEffect(() => {
        if (initialized.current) return
        if (settings === null) return
        initialized.current = true
        setDraft(settings)
      }, [settings])

      // 第一次打开设置页且还没查过时，自动查一次，省得用户还要多点一下。
      useEffect(() => {
        if (autoChecked.current || runtime === null) return
        autoChecked.current = true
        // 版本变过（比如刚更新完插件）就再查一次，别拿旧版本的检查结果充数。
        if (runtime.updateCheck !== null && runtime.updateCheck !== undefined && runtime.updateCheck.current === runtime.pluginVersion) return
        setChecking(true)
        void call('update.check').catch(() => {}).finally(() => { setChecking(false) })
      }, [runtime])

      if (draft === null) {
        return React.createElement('div', { className: 'dsm-empty' }, translate('loading'))
      }

      const update = (patch) => setDraft(current => ({ ...current, ...patch }))
      const updateFeishu = (patch) => setDraft(current => ({ ...current, feishu: { ...current.feishu, ...patch } }))

      /** @returns 是否全部保存成功；失败时调用方不应继续发送。 */
      const saveSettings = async (keepBusy) => {
        if (!keepBusy) setBusy('save')
        try {
          const payload = await call('settings.update', { settings: draft })
          const saved = payload.state?.settings
          if (saved !== undefined && saved !== null) setDraft(saved)
          const keys = Object.keys(secretDraft)
          if (keys.some(key => secretDraft[key] !== '')) {
            await call('secrets.update', { secrets: secretDraft })
            setSecretDraft({ webhookUrl: '', webhookSecret: '', appSecret: '' })
          }
          notify(translate('savedOk'))
          return true
        } catch (error) {
          notify(String(error && error.message ? error.message : error), true)
          return false
        } finally {
          if (!keepBusy) setBusy('')
        }
      }

      /** 有改动还没保存时，先写入磁盘再发消息，免得用旧配置发出误导的结果。 */
      const dirty = JSON.stringify(draft) !== JSON.stringify(settings)
        || Object.values(secretDraft).some(value => value !== '')

      const runAction = async (method) => {
        setBusy(method)
        try {
          if (dirty && !(await saveSettings(true))) return
          const payload = await call(method)
          const result = payload.result
          if (result !== undefined) notify(result.message ?? '', result.ok !== true)
        } catch (error) {
          notify(String(error && error.message ? error.message : error), true)
        } finally {
          setBusy('')
        }
      }

      const dayButtons = [1, 2, 3, 4, 5, 6, 0].map(day => React.createElement('button', {
        key: day,
        type: 'button',
        className: `dsm-day${Array.isArray(draft.weekdays) && draft.weekdays.includes(day) ? ' dsm-day-on' : ''}`,
        onClick: () => {
          const current = Array.isArray(draft.weekdays) ? draft.weekdays : []
          const next = current.includes(day) ? current.filter(item => item !== day) : [...current, day]
          // 全部取消会让提醒变成没有触发日，这里至少留一天。
          if (next.length === 0) return
          update({ weekdays: next.sort((left, right) => left - right) })
        },
      }, translate(`weekday.${day}`)))

      const channel = draft.feishu?.channel ?? 'none'

      const check = runtime?.updateCheck ?? null
      const repo = runtime?.updateRepo ?? ''
      const latest = check !== null && check.latest !== '' ? check.latest : ''
      const upgradeCommand = repo !== '' && latest !== ''
        ? `dsh plugin ${runtime?.profileName ? `--profile ${runtime.profileName} ` : ''}add github:${repo}#v${latest}`
        : ''
      const checkStatus = checking
        ? { text: translate('checkingNow'), bad: false }
        : check === null
          ? { text: translate('neverChecked'), bad: false }
          : check.error !== ''
            ? { text: translate('checkFailed', { message: check.error }), bad: true }
            : {
              text: `${check.updateAvailable ? translate('hasUpdate', { version: check.latest }) : translate('upToDate')} · ${translate('lastChecked', { time: dateText(check.checkedAt) })}`,
              bad: false,
            }

      const runUpdateCheck = async () => {
        setChecking(true)
        try {
          const payload = await call('update.check')
          const result = payload.result
          if (result !== undefined && result.error !== '') notify(translate('checkFailed', { message: result.error }), true)
          else if (result !== undefined && result.updateAvailable) notify(translate('hasUpdate', { version: result.latest }))
          else notify(translate('upToDate'))
        } catch (error) {
          notify(String(error && error.message ? error.message : error), true)
        } finally {
          setChecking(false)
        }
      }

      const openReleasePage = () => {
        const url = check === null ? '' : check.url
        if (url !== '') window.open(url, '_blank', 'noopener')
      }

      const copyUpgradeCommand = async () => {
        if (upgradeCommand === '') return
        try {
          await navigator.clipboard.writeText(upgradeCommand)
          notify(translate('upgradeCopied'))
        } catch (error) {
          notify(String(error && error.message ? error.message : error), true)
        }
      }

      return React.createElement('div', null, [
        React.createElement('div', { key: 'bar', style: { display: 'flex', gap: 8, marginBottom: 12 } }, [
          React.createElement('button', { key: 'back', type: 'button', className: 'dsm-btn dsm-btn-quiet', onClick: onBack }, `← ${translate('back')}`),
        ]),
        React.createElement('section', { key: 'remind', className: 'dsm-sec' }, [
          React.createElement('h3', { key: 't', className: 'dsm-sec-title' }, translate('remindTitle')),
          React.createElement('p', { key: 'd', className: 'dsm-sec-desc' }, translate('remindDesc')),
          React.createElement('div', { key: 'on', className: 'dsm-field' },
            React.createElement('label', { className: 'dsm-check' }, [
              React.createElement('input', {
                key: 'cb', type: 'checkbox',
                checked: draft.reminderEnabled === true,
                onChange: (event) => update({ reminderEnabled: event.target.checked }),
              }),
              translate('remindEnabled'),
            ])),
          React.createElement('div', { key: 'days', className: 'dsm-field' }, [
            React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('weekdays')),
            React.createElement('div', { key: 'v', className: 'dsm-days' }, dayButtons),
          ]),
          React.createElement('div', { key: 'time', className: 'dsm-field' }, [
            React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('time')),
            React.createElement('input', {
              key: 'v', className: 'dsm-input', style: { maxWidth: 120 }, type: 'time',
              value: draft.time,
              onChange: (event) => update({ time: event.target.value }),
            }),
            React.createElement('label', { key: 'only', className: 'dsm-check' },
              React.createElement('input', {
                type: 'checkbox',
                checked: draft.onlyWhenPending !== false,
                onChange: (event) => update({ onlyWhenPending: event.target.checked }),
              }), translate('onlyPending')),
          ]),
          React.createElement('div', { key: 'status', className: 'dsm-status' }, [
            React.createElement('span', { key: 'next' }, nextReminderText(draft, runtime)),
            React.createElement('span', { key: 'sep' }, '·'),
            React.createElement('span', { key: 'last' }, runtime?.lastSentAt
              ? translate('lastSend', { time: dateText(runtime.lastSentAt) })
              : translate('neverSent')),
            runtime?.lastResult?.message
              ? React.createElement('span', {
                key: 'result',
                className: runtime.lastResult.ok ? undefined : 'dsm-status-bad',
              }, `（${runtime.lastResult.message}）`)
              : null,
          ]),
        ]),
        React.createElement('section', { key: 'feishu', className: 'dsm-sec' }, [
          React.createElement('h3', { key: 't', className: 'dsm-sec-title' }, translate('feishuTitle')),
          React.createElement('p', { key: 'd', className: 'dsm-sec-desc' }, translate('feishuDesc')),
          React.createElement('div', { key: 'channel', className: 'dsm-field' }, [
            React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('channel')),
            React.createElement('select', {
              key: 'v', className: 'dsm-select',
              value: channel,
              onChange: (event) => updateFeishu({ channel: event.target.value }),
            }, [
              React.createElement('option', { key: 'none', value: 'none' }, translate('channel.none')),
              React.createElement('option', { key: 'webhook', value: 'webhook' }, translate('channel.webhook')),
              React.createElement('option', { key: 'app', value: 'app' }, translate('channel.app')),
            ]),
          ]),
          channel === 'webhook' ? React.createElement('div', { key: 'webhook' }, [
            React.createElement('div', { key: 'url', className: 'dsm-field' }, [
              React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('webhookUrl')),
              React.createElement('input', {
                key: 'v', className: 'dsm-input', type: 'password', autoComplete: 'off',
                placeholder: secrets.hasWebhookUrl
                  ? translate('secretSaved', { tail: secrets.webhookTail ?? '' })
                  : 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
                value: secretDraft.webhookUrl,
                onChange: (event) => setSecretDraft(current => ({ ...current, webhookUrl: event.target.value })),
              }),
            ]),
            React.createElement('div', { key: 'secret', className: 'dsm-field' }, [
              React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('webhookSecret')),
              React.createElement('input', {
                key: 'v', className: 'dsm-input', type: 'password', autoComplete: 'off',
                placeholder: secrets.hasWebhookSecret ? translate('secretSet') : '',
                value: secretDraft.webhookSecret,
                onChange: (event) => setSecretDraft(current => ({ ...current, webhookSecret: event.target.value })),
              }),
            ]),
            React.createElement('div', { key: 'at', className: 'dsm-field' }, [
              React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('atOpenId')),
              React.createElement('input', {
                key: 'v', className: 'dsm-input',
                placeholder: 'ou_xxx',
                value: draft.feishu?.atOpenId ?? '',
                onChange: (event) => updateFeishu({ atOpenId: event.target.value }),
              }),
            ]),
          ]) : null,
          channel === 'app' ? React.createElement('div', { key: 'app' }, [
            React.createElement('div', { key: 'id', className: 'dsm-field' }, [
              React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('appId')),
              React.createElement('input', {
                key: 'v', className: 'dsm-input',
                placeholder: 'cli_xxx',
                value: draft.feishu?.appId ?? '',
                onChange: (event) => updateFeishu({ appId: event.target.value }),
              }),
            ]),
            React.createElement('div', { key: 'secret', className: 'dsm-field' }, [
              React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('appSecret')),
              React.createElement('input', {
                key: 'v', className: 'dsm-input', type: 'password', autoComplete: 'off',
                placeholder: secrets.hasAppSecret ? translate('secretSet') : '',
                value: secretDraft.appSecret,
                onChange: (event) => setSecretDraft(current => ({ ...current, appSecret: event.target.value })),
              }),
            ]),
            React.createElement('div', { key: 'receiver', className: 'dsm-field' }, [
              React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('receiveIdType')),
              React.createElement('select', {
                key: 'type', className: 'dsm-select',
                value: draft.feishu?.receiveIdType ?? 'email',
                onChange: (event) => updateFeishu({ receiveIdType: event.target.value }),
              }, ['email', 'open_id', 'user_id', 'chat_id'].map(type => React.createElement('option', { key: type, value: type }, type))),
              React.createElement('input', {
                key: 'v', className: 'dsm-input',
                placeholder: translate('receiveId'),
                value: draft.feishu?.receiveId ?? '',
                onChange: (event) => updateFeishu({ receiveId: event.target.value }),
              }),
            ]),
            React.createElement('div', { key: 'domain', className: 'dsm-field' }, [
              React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('domain')),
              React.createElement('input', {
                key: 'v', className: 'dsm-input',
                value: draft.feishu?.domain ?? 'https://open.feishu.cn',
                onChange: (event) => updateFeishu({ domain: event.target.value }),
              }),
            ]),
            React.createElement('p', { key: 'hint', className: 'dsm-hint' }, translate('receiveIdHint')),
          ]) : null,
        ]),
        React.createElement('div', { key: 'actions', style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 } }, [
          React.createElement('button', {
            key: 'save', type: 'button', className: 'dsm-btn dsm-btn-primary',
            disabled: busy !== '', onClick: () => { void saveSettings(false) },
          }, translate('saveSettings')),
          React.createElement('button', {
            key: 'test', type: 'button', className: 'dsm-btn',
            disabled: busy !== '', onClick: () => { void runAction('test') },
          }, busy === 'test' ? translate('sending') : translate('testSend')),
          React.createElement('button', {
            key: 'now', type: 'button', className: 'dsm-btn',
            disabled: busy !== '', onClick: () => { void runAction('send-now') },
          }, busy === 'send-now' ? translate('sending') : translate('sendNow')),
        ]),
        React.createElement('section', { key: 'version', className: 'dsm-sec' }, [
          React.createElement('h3', { key: 't', className: 'dsm-sec-title' }, translate('versionTitle')),
          React.createElement('p', { key: 'd', className: 'dsm-sec-desc' }, translate('versionDesc')),
          React.createElement('div', { key: 'now', className: 'dsm-field' }, [
            React.createElement('span', { key: 'l', className: 'dsm-field-label' }, translate('versionLabel')),
            React.createElement('span', { key: 'v', style: { fontSize: 13 } }, runtime?.pluginVersion ?? '—'),
            React.createElement('span', {
              key: 's',
              className: checkStatus.bad ? 'dsm-status dsm-status-bad' : 'dsm-status',
            }, checkStatus.text),
          ]),
          React.createElement('div', { key: 'actions', style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, [
            React.createElement('button', {
              key: 'check', type: 'button', className: 'dsm-btn dsm-btn-primary',
              disabled: checking || busy !== '',
              onClick: () => { void runUpdateCheck() },
            }, checking ? translate('checkingNow') : translate('checkNow')),
            check !== null && check.updateAvailable && check.url !== ''
              ? React.createElement('button', {
                key: 'release', type: 'button', className: 'dsm-btn',
                onClick: openReleasePage,
              }, translate('openRelease'))
              : null,
            upgradeCommand !== ''
              ? React.createElement('button', {
                key: 'copy', type: 'button', className: 'dsm-btn',
                onClick: () => { void copyUpgradeCommand() },
              }, translate('copyUpgrade'))
              : null,
          ]),
          upgradeCommand === '' ? null : React.createElement('p', { key: 'cmd', className: 'dsm-hint' }, [
            translate('upgradeHint'),
            React.createElement('br', { key: 'br' }),
            React.createElement('code', { key: 'code' }, upgradeCommand),
          ]),
          React.createElement('p', { key: 'dev', className: 'dsm-hint' }, translate('devInstallHint')),
        ]),
        React.createElement('p', { key: 'file', className: 'dsm-hint' },
          translate('dataFile', { path: runtime?.dataFile ?? '' })),
        runtime?.credentialsService === 'file'
          ? React.createElement('p', { key: 'cred', className: 'dsm-hint' }, translate('credentialsFile'))
          : null,
      ])
    }

    // ─── 主面板 ────────────────────────────────────────────────────────
    function MemoPanel() {
      const snapshot = useStore()
      const sessions = useSessionsState()
      const workspaces = useWorkspacesState()
      const [view, setView] = useState('list')

      useEffect(() => {
        ensureStyle()
        void refresh()
        const timer = window.setInterval(() => { void refresh() }, POLL_MS)
        return () => { window.clearInterval(timer) }
      }, [])

      // 提示条几秒后自己消失，避免一直挂在面板顶部。
      useEffect(() => {
        if (snapshot.notice === '' && snapshot.error === '') return undefined
        const timer = window.setTimeout(() => { store.set({ notice: '', error: '' }) }, 5000)
        return () => { window.clearTimeout(timer) }
      }, [snapshot.notice, snapshot.error])

      // 会话列表或工作区列表变化时不需要额外请求，渲染时重新计算即可，但要让 React 知道数据变了：
      const groups = useMemo(() => {
        const open = []
        const done = []
        for (const item of snapshot.items) {
          const detail = describeSession(item.sessionId, item)
          const row = { item, detail }
          if (item.done) done.push(row)
          else open.push(row)
        }
        const byWorkspace = new Map()
        for (const row of open) {
          const key = row.detail.workspaceId || row.item.workspaceId || row.detail.workspacePath || row.item.workspacePath || '—'
          if (!byWorkspace.has(key)) {
            byWorkspace.set(key, {
              key,
              title: row.detail.workspaceTitle || row.item.workspaceTitle || translate('noWorkspace'),
              path: row.detail.workspacePath || row.item.workspacePath || '',
              rows: [],
            })
          }
          byWorkspace.get(key).rows.push(row)
        }
        return { open: [...byWorkspace.values()], done }
      }, [snapshot, sessions, workspaces])

      const pending = snapshot.items.filter(item => !item.done).length
      const total = snapshot.items.length

      const header = React.createElement('div', { className: 'dsm-head', key: 'head' }, [
        React.createElement('div', { key: 'title' }, [
          React.createElement('h1', { key: 'h', className: 'dsm-head-title' }, translate('title')),
          React.createElement('div', { key: 's', className: 'dsm-head-sub' },
            translate('subtitle', { total, pending })),
        ]),
        React.createElement('div', { key: 'actions', className: 'dsm-head-actions' }, [
          view === 'list'
            ? React.createElement('button', {
              key: 'add', type: 'button', className: 'dsm-btn dsm-btn-primary',
              onClick: () => setView('add'),
            }, translate('add'))
            : null,
          React.createElement('button', {
            key: 'settings', type: 'button', className: 'dsm-btn',
            onClick: () => setView(current => (current === 'settings' ? 'list' : 'settings')),
          }, translate('settings')),
          React.createElement('button', {
            key: 'refresh', type: 'button', className: 'dsm-btn dsm-btn-quiet',
            disabled: snapshot.loading,
            onClick: () => { void refresh() },
          }, translate('refresh')),
        ]),
      ])

      let body
      if (view === 'add') {
        body = React.createElement(AddSessionView, { key: 'add', onBack: () => setView('list') })
      } else if (view === 'settings') {
        body = React.createElement(SettingsView, { key: 'settings', onBack: () => setView('list') })
      } else if (!snapshot.ready && snapshot.loading) {
        body = React.createElement('div', { key: 'loading', className: 'dsm-empty' }, translate('loading'))
      } else if (total === 0) {
        body = React.createElement('div', { key: 'empty', className: 'dsm-empty' }, [
          React.createElement('div', { key: 'a', className: 'dsm-empty-title' }, translate('empty')),
          React.createElement('div', { key: 'b', style: { fontSize: 12 } }, translate('emptyHint')),
          React.createElement('div', { key: 'c', className: 'dsm-empty-action' },
            React.createElement('button', {
              key: 'add',
              type: 'button',
              className: 'dsm-btn dsm-btn-primary',
              onClick: () => setView('add'),
            }, translate('add'))),
        ])
      } else {
        body = React.createElement('div', { key: 'list' }, [
          snapshot.settings === null
            ? null
            : React.createElement('div', { key: 'remind', className: 'dsm-status', style: { marginBottom: 10 } }, [
              React.createElement('span', { key: 'next' }, nextReminderText(snapshot.settings, snapshot.runtime)),
              snapshot.runtime?.lastResult?.message
                ? React.createElement('span', {
                  key: 'last',
                  className: snapshot.runtime.lastResult.ok ? undefined : 'dsm-status-bad',
                }, `· ${snapshot.runtime.lastResult.message}`)
                : null,
            ]),
          ...groups.open.map(group => React.createElement('section', { key: group.key, className: 'dsm-group' }, [
            React.createElement('div', { key: 'head', className: 'dsm-group-head' }, [
              React.createElement('span', { key: 'n', className: 'dsm-group-name' }, group.title),
              group.path !== '' ? React.createElement('span', { key: 'p', className: 'dsm-group-path', title: group.path }, group.path) : null,
            ]),
            ...group.rows.map(row => React.createElement(MemoCard, { key: row.item.id, item: row.item })),
          ])),
          groups.done.length === 0 ? null : React.createElement('section', { key: 'done', className: 'dsm-group' }, [
            React.createElement('div', { key: 'head', className: 'dsm-group-head' }, [
              React.createElement('span', { key: 'n', className: 'dsm-group-name' }, translate('doneGroup')),
            ]),
            ...groups.done.map(row => React.createElement(MemoCard, { key: row.item.id, item: row.item })),
          ]),
        ])
      }

      const notice = snapshot.notice !== '' || snapshot.error !== ''
        ? React.createElement('div', {
          key: 'notice',
          className: `dsm-notice${snapshot.error !== '' ? ' dsm-notice-error' : ''}`,
        }, snapshot.error !== '' ? snapshot.error : snapshot.notice)
        : null

      return React.createElement('div', { className: 'dsm-root' }, [header, notice, React.createElement('div', { key: 'body', className: 'dsm-body' }, body)])
    }

    // ─── 注册 ──────────────────────────────────────────────────────────
    const inject = ['slots']

    function apply(ctx) {
      if (!ctx || !ctx.slots) return
      // 样式表与语言字典也挂在插件生命周期上：插件卸载后不留 <style> 和悬空订阅。
      const installGlobalResources = () => {
        const removeStyle = ensureStyle()
        let disposeLocale = () => {}
        try {
          disposeLocale = registerLocale(ctx)
        } catch (error) {
          console.warn('[dsh-session-memo] 语言字典注册失败，改用内置中文', error)
        }
        return () => {
          disposeLocale()
          removeStyle()
        }
      }
      if (typeof ctx.effect === 'function') ctx.effect(installGlobalResources, 'dsh-session-memo: 样式与文案')
      else installGlobalResources()
      ctx.inject(['sessions', 'workspaces', 'uiWorkspace', 'contextMenus'], (scoped) => {
        services.sessions = scoped.sessions
        services.workspaces = scoped.workspaces
        services.uiWorkspace = scoped.uiWorkspace
        services.contextMenus = scoped.contextMenus
        void refresh()

        const disposeIcon = ctx.slots.inject('main', () => ctx.slots.inject('sidebar.panellist', () => {
          let stopIcon
          const stopMain = ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
          }, MemoPanel)
          try {
            stopIcon = ctx.slots.register({
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: PANEL_ORDER,
              label: () => translate('title'),
            }, MemoIcon)
          } catch (error) {
            stopMain()
            throw error
          }
          return () => {
            stopIcon?.()
            stopMain()
          }
        }))

        const disposeRowAction = ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.row.action',
          id: ROW_ACTION_ID,
          order: 300,
        }, MemoRowAction))

        const disposeTrailing = ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing',
          id: TRAILING_ID,
          order: 240,
        }, MemoTrailing))

        // 结果提示挂在框架级浮层上：从会话行按钮或右键菜单操作时也能看到反馈。
        const disposeToast = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'session-memo-toast',
        }, MemoToast))

        // 会话右键菜单用 DSH 自己的菜单入口：字体、行高、图标尺寸、鼠标悬停效果都由 DSH 统一，
        // 不再自己画一行，避免和「重命名」「归档」这些内置项长得不一样。
        const disposeMenuIcon = ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon',
          key: MENU_ICON_KEY,
        }, ContextMenuIcon))

        const disposeMenu = registerSessionMenu(scoped)

        // 窗口重新获得焦点时对一次账，别的窗口改了马上能看到。
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => {
            const onFocus = () => { void refresh() }
            window.addEventListener('focus', onFocus)
            return () => { window.removeEventListener('focus', onFocus) }
          }, 'dsh-session-memo: 焦点刷新')
        }

        return () => {
          disposeToast?.()
          disposeMenu?.()
          disposeMenuIcon?.()
          disposeTrailing?.()
          disposeRowAction?.()
          disposeIcon?.()
        }
      })
    }

    /**
     * 把「添加到备忘 / 删除备忘」挂进会话右键菜单。
     * 菜单每打开一次都会调 resolve，所以标签读的是当下状态。
     */
    function registerSessionMenu(ctx) {
      const contextMenus = ctx.contextMenus
      if (contextMenus === undefined || contextMenus === null || typeof contextMenus.register !== 'function') {
        return () => {}
      }
      const register = () => contextMenus.register({
        id: 'session.memo',
        target: 'session',
        /** 排在「创建分支」300 与「复制会话 ID」450 之间。 */
        order: 350,
        observe: () => [store],
        resolve: ({ sessionId }) => {
          const memorized = isMemorized(sessionId)
          return [{
            id: 'toggle',
            label: memorized ? translate('removeFromMemo') : translate('addToMemo'),
            icon: { key: MENU_ICON_KEY },
            // 菜单里的动作失败时由 DSH 弹出提示，这里要把失败原因抛出去，不要默默吞掉。
            failureLabel: translate('menuFailed'),
            run: async () => {
              const ok = memorized ? await removeSession(sessionId) : await addSession(sessionId)
              if (!ok) throw new Error(store.getSnapshot().error || translate('menuFailed'))
            },
          }]
        },
      })
      return typeof ctx.effect === 'function'
        ? ctx.effect(register, 'dsh-session-memo: 会话右键菜单')
        : register()
    }

    /** 注册中文与英文字典；locale 服务不在时用内置中文。返回卸载时的清理函数。 */
    function registerLocale(ctx) {
      const locale = ctx.get?.('locale') ?? ctx.locale
      if (locale === undefined || locale === null || typeof locale.register !== 'function') return () => {}
      const disposeDictionary = locale.register('sessionMemo', { zh: ZH, en: EN })
      const bound = locale.bind('sessionMemo')
      if (typeof bound === 'function') translate = (key, params) => bound(key, params)
      const disposeSubscription = typeof locale.subscribe === 'function'
        ? locale.subscribe(() => { store.set({}) })
        : () => {}
      return () => {
        disposeSubscription()
        disposeDictionary()
        translate = (key, params) => format(ZH[key] ?? key, params)
      }
    }

    exports.apply = apply
    exports.inject = inject
    exports.MemoPanel = MemoPanel
    exports.MemoIcon = MemoIcon
    exports.MemoRowAction = MemoRowAction
    exports.MemoTrailing = MemoTrailing
    exports.MemoToast = MemoToast
    exports.SettingsView = SettingsView
    exports.AddSessionView = AddSessionView
    exports.store = store
    exports.describeSession = describeSession
    return module.exports
  },
})

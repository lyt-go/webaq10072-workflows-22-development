import {
  archiveKey, isShiftDay, receiptFingerprint, suggestShiftDay,
  type Desk, type ShiftArchive, type ShiftRule,
} from './shiftDay'

// 班日归档台账：独立于旧交接台账，单独持久化，不改动旧回执的任何字段。
type ArchiveLedger = {
  version: 1
  // 办理口径：auto = 已登记规则覆盖时直接给可办归档；manual = 规则只作参考，一律等原出件席核实
  policy: 'auto' | 'manual'
  rules: ShiftRule[]
  archives: ShiftArchive[]
  events: { id: string; at: string; action: string; target: string; desk?: Desk; shiftDay?: string }[]
}

const storageKey = 'inject-filter-desk:handover:shift-v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `shift-${Date.now()}-${Math.random().toString(36).slice(2)}`

const seedRules = (): ShiftRule[] => [{
  id: 'rule-north-hall-night',
  originDesk: '晚班',
  label: '北厅夜间档案班日规则（北京时间 22:00–次日 06:00 归运行到的早晨班日）',
  timeZone: 'Asia/Shanghai',
  startHour: 22,
  cutHours: 8,
  createdAt: '2026-11-01T00:00:00.000Z',
}]

function emptyLedger(): ArchiveLedger {
  return { version: 1, policy: 'auto', rules: seedRules(), archives: [], events: [] }
}

export function readArchiveLedger(): ArchiveLedger {
  const data = localStorage.getItem(storageKey)
  if (!data) return emptyLedger()
  const loaded = JSON.parse(data) as Partial<ArchiveLedger>
  if (loaded.version !== 1 || !Array.isArray(loaded.archives) || !Array.isArray(loaded.rules)) {
    throw new Error('班日归档台账格式无法读取')
  }
  return {
    version: 1,
    policy: loaded.policy === 'manual' ? 'manual' : 'auto',
    rules: loaded.rules,
    archives: loaded.archives,
    events: Array.isArray(loaded.events) ? loaded.events : [],
  }
}

function update<T>(operation: (ledger: ArchiveLedger) => T): T {
  const ledger = readArchiveLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: ArchiveLedger, action: string, target: string, desk?: Desk, shiftDay?: string) {
  ledger.events.push({ id: id(), at: now(), action, target, desk, shiftDay })
}

export function setPolicy(policy: ArchiveLedger['policy']) {
  update(ledger => {
    ledger.policy = policy
    append(ledger, policy === 'auto' ? '启用规则自动可办口径' : '切换为人工核实口径', 'policy')
  })
}

export function registerRule(input: Omit<ShiftRule, 'id' | 'createdAt'>): string {
  if (!Number.isInteger(input.startHour) || input.startHour < 0 || input.startHour > 23) throw new Error('班日开始钟点须为 0 至 23')
  if (!Number.isInteger(input.cutHours) || input.cutHours < 1 || input.cutHours > 12) throw new Error('夜间班时长须为 1 至 12 小时')
  if (!input.label.trim()) throw new Error('规则名称不能为空')
  // 校验时区可识别
  new Intl.DateTimeFormat('en-CA', { timeZone: input.timeZone }).format(new Date())
  return update(ledger => {
    const rule: ShiftRule = { ...input, id: id(), createdAt: now() }
    ledger.rules.push(rule)
    append(ledger, '登记原出件点班日规则', rule.id, rule.originDesk)
    return rule.id
  })
}

export type IncomingReceipt = {
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
  originDesk?: Desk
}

// 把一份旧版回执迁入班日归档流程。同一份原回执（同指纹）跨时区重复打开只返回同一事项。
export function ingestReceipt(input: IncomingReceipt): ShiftArchive {
  if (!Number.isFinite(Date.parse(input.receivedAt))) throw new Error('实收时刻无法解析')
  const fingerprint = receiptFingerprint(input)
  return update(ledger => {
    const existing = ledger.archives.find(item => item.fingerprint === fingerprint)
    if (existing) return existing
    const originDesk: Desk = input.originDesk ?? '晚班'
    const rule = ledger.rules.find(r => r.originDesk === originDesk)
    const suggested = rule ? suggestShiftDay(input.receivedAt, rule) : undefined
    const item: ShiftArchive = {
      id: id(),
      fingerprint,
      originDesk,
      materialTitle: input.materialTitle,
      revision: input.revision,
      body: input.body,
      receivedAt: input.receivedAt,
      state: '待确认',
    }
    if (rule && isShiftDay(suggested)) {
      item.ruleId = rule.id
      item.suggestedShiftDay = suggested
      // auto 口径：规则覆盖即可办；manual 口径：只保留建议，仍待原出件席核实
      item.state = ledger.policy === 'auto' ? '可办理' : '待确认'
    }
    ledger.archives.push(item)
    append(ledger, '旧回执迁入班日归档', item.id, originDesk, item.suggestedShiftDay)
    return item
  })
}

function findByFingerprint(ledger: ArchiveLedger, fingerprint: string): ShiftArchive {
  const item = ledger.archives.find(r => r.fingerprint === fingerprint)
  if (!item) throw new Error('没有找到该回执对应的归档事项')
  return item
}

// 原出件席明确核实原时点对应的班日。浏览器日期不参与决定，班日由原席位确认后固定。
export function verifyShiftDay(fingerprint: string, shiftDay: string, by: Desk, note?: string): void {
  if (!isShiftDay(shiftDay)) throw new Error('班日须为 YYYY-MM-DD 格式')
  update(ledger => {
    const item = findByFingerprint(ledger, fingerprint)
    if (item.state === '已归档') throw new Error('该回执已正式归档，不能再改班日')
    item.shiftDay = shiftDay
    item.shiftDaySource = '人工核实'
    item.verifiedBy = by
    item.verifiedAt = now()
    item.state = '已核实'
    item.note = note?.trim() || item.note
    append(ledger, `原出件席核实班日 ${shiftDay}`, item.id, by, shiftDay)
  })
}

// 采纳规则建议作为核实结果（仍由原出件席确认动作触发，而非浏览器自动决定）。
export function acceptSuggestedShiftDay(fingerprint: string, by: Desk): void {
  update(ledger => {
    const item = findByFingerprint(ledger, fingerprint)
    if (item.state === '已归档') throw new Error('该回执已正式归档，不能再改班日')
    if (!isShiftDay(item.suggestedShiftDay)) throw new Error('该事项没有可采纳的规则建议班日')
    item.shiftDay = item.suggestedShiftDay
    item.shiftDaySource = '规则建议'
    item.verifiedBy = by
    item.verifiedAt = now()
    item.state = '已核实'
    append(ledger, `采纳规则建议班日 ${item.shiftDay}`, item.id, by, item.shiftDay)
  })
}

// 晚班尝试正式确认归档。可办理（规则口径）或已核实（人工口径）才有资格；待确认件没有归档资格。
// 同一次归档只能正式完成一次：已归档件再次确认直接拒绝，同一原回执不可能在两个日期都归档。
export function confirmArchive(fingerprint: string, desk: Desk, shiftDay: string): ShiftArchive {
  if (!isShiftDay(shiftDay)) throw new Error('班日须为 YYYY-MM-DD 格式')
  return update(ledger => {
    const item = findByFingerprint(ledger, fingerprint)
    if (item.originDesk !== desk) throw new Error('该事项不属于当前交接席位')
    if (item.state === '已归档') {
      throw new Error(`该回执已于 ${item.archivedAt} 按班日 ${item.shiftDay} 正式归档，不能重复归档`)
    }
    if (item.state === '待确认') {
      throw new Error('班日尚未经原出件席核实，当前没有归档资格')
    }
    const adopted = item.shiftDay ?? (item.state === '可办理' ? item.suggestedShiftDay : undefined)
    if (!isShiftDay(adopted)) throw new Error('缺少可采用的班日')
    if (adopted !== shiftDay) {
      // 用浏览器日期打开了别的班日页：不能替原席位改决定
      throw new Error(`打开的班日 ${shiftDay} 与已采用班日 ${adopted} 不一致，不能归档`)
    }
    item.shiftDay = adopted
    if (item.state === '可办理') {
      item.shiftDaySource = item.shiftDaySource ?? '规则建议'
      item.verifiedBy = item.verifiedBy ?? desk
      item.verifiedAt = item.verifiedAt ?? now()
    }
    item.state = '已归档'
    item.archiveDesk = desk
    item.archivedAt = now()
    append(ledger, `正式确认运输归档（班日 ${adopted}）`, item.id, desk, adopted)
    return item
  })
}

// 交接核对按席位和班日打开事项（含状态分组）。
export function archiveStatus(desk: Desk, shiftDay: string) {
  if (!isShiftDay(shiftDay)) throw new Error('班日须为 YYYY-MM-DD 格式')
  const ledger = readArchiveLedger()
  const items = ledger.archives.filter(item => item.originDesk === desk)
  const onDay = items.filter(item => (item.shiftDay ?? item.suggestedShiftDay) === shiftDay)
  return {
    key: archiveKey(desk, shiftDay),
    items: onDay,
    archivable: onDay.filter(item => item.state === '可办理' || item.state === '已核实'),
    pending: onDay.filter(item => item.state === '待确认'),
    archived: onDay.filter(item => item.state === '已归档'),
  }
}

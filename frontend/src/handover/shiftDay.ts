// 班日（可归班的业务日期）核心逻辑。
// 班日一旦由原出件席明确核实，就是一个固定的日历日期，不随打开浏览器的时区变化。
// 旧版内部回执只有实收时刻（绝对时间），需要按原出件点登记的班日规则换算，或留待人工核实。

export type Desk = '早班' | '晚班' | '发布值守'
export const receivingDesks: Desk[] = ['早班', '晚班', '发布值守']

// 班日规则：原出件点夜间班从 startHour 起、持续 cutHours 小时，跨午夜。
// 班日按夜班落到的早晨日历日期命名：例如北厅夜间档案 startHour=22、cutHours=8，
// 12 月 1 日 22:00 至 12 月 2 日 06:00 之间的实收都归班日 2026-12-02。
// 全部换算只在登记的原出件点时区里进行，与查看者浏览器时区无关。
export type ShiftRule = {
  id: string
  originDesk: Desk
  label: string
  // 原出件点时区（IANA 名称），班日只在此时区里判定，与查看者浏览器时区无关
  timeZone: string
  // 夜间班开始的钟点（0-23）
  startHour: number
  // 夜间班持续小时数（1-12）
  cutHours: number
  createdAt: string
}

// 待归档的迁移事项：一份旧版（v1，只有实收时刻）回执对应一个归档项。
export type ShiftArchive = {
  id: string
  // 原回执指纹：同一份原回执在任何时区都只对应这一个事项
  fingerprint: string
  originDesk: Desk
  materialTitle: string
  revision: number
  body: string
  receivedAt: string
  // 班日状态：规则可给建议时为“可办理（建议班日）”，否则为“待原出件席核实”
  state: '待确认' | '可办理' | '已核实' | '已归档'
  ruleId?: string
  suggestedShiftDay?: string
  // 明确核实后采用的班日（YYYY-MM-DD，时区无关的日历日期）
  shiftDay?: string
  shiftDaySource?: '规则建议' | '人工核实'
  verifiedBy?: Desk
  verifiedAt?: string
  archivedAt?: string
  archiveDesk?: Desk
  note?: string
}

export const shiftDayPattern = /^\d{4}-\d{2}-\d{2}$/

export function isShiftDay(value: unknown): value is string {
  return typeof value === 'string' && shiftDayPattern.test(value)
}

// 取某绝对时刻在指定 IANA 时区下的日历日期与钟点，全程不使用浏览器本地时区。
// 对 Date 用 en-CA 取 YYYY-MM-DD；钟点从 timeParts 取，避免依赖本地 Date 字段。
export function zonedParts(receivedAt: string, timeZone: string): { day: string; hour: number } {
  const instant = new Date(receivedAt)
  if (Number.isNaN(instant.getTime())) throw new Error('实收时刻无法解析')
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(instant)
  const hourText = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hour12: false }).format(instant)
  const hour = Number(hourText === '24' ? '00' : hourText)
  if (!isShiftDay(day) || !Number.isInteger(hour)) throw new Error('班日换算失败')
  return { day, hour }
}

function nextDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const instant = new Date(Date.UTC(y, m - 1, d))
  instant.setUTCDate(instant.getUTCDate() + 1)
  return instant.toISOString().slice(0, 10)
}

// 按登记规则把绝对实收时刻换算成建议班日。
// 夜间班跨午夜，整段班以它运行到的早晨日历日期命名：
// 北厅 22:00–06:00 窗口里，前一日 22:00 至当日 06:00 的实收都归当日班日。
// 返回 undefined 表示该规则不覆盖此件（交给人工）。
export function suggestShiftDay(receivedAt: string, rule: ShiftRule): string | undefined {
  const { day, hour } = zonedParts(receivedAt, rule.timeZone)
  const start = rule.startHour
  const end = start + rule.cutHours
  if (end <= 24) {
    // 不跨午夜的窗口：窗口内归当日，窗口外也归当日（普通班）
    return day
  }
  // 跨午夜窗口，例如 22 点起 8 小时：[22,24) 归次日，[0,6) 归当日
  const overflow = end - 24
  if (hour >= start) return nextDay(day)
  if (hour < overflow) return day
  return day
}

// 回执指纹只取旧回执的稳定业务内容，不含浏览器路径或本地展示信息。
// 同一文件在上海、洛杉矶打开得到同一指纹；不同文件指纹不同。
export function receiptFingerprint(input: {
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
}): string {
  const canonical = JSON.stringify([input.materialTitle, input.body, input.revision, new Date(input.receivedAt).getTime()])
  let hash = 0x811c9dc5
  for (const char of canonical) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `fp-${hash.toString(16).padStart(8, '0')}-${canonical.length.toString(16).padStart(6, '0')}`
}

export function archiveKey(desk: Desk, shiftDay: string): string {
  return `${desk}@${shiftDay}`
}

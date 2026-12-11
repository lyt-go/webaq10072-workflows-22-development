// 内部回执读取（按需加载的兼容资源）：
// - version 1：第一版回执，只有实收时刻，没有可归班的业务日期；
// - version 2：班日迁移后的回执，保留 v1 全部原始字段，另带明确核实采用的班日。
// 班日用普通 YYYY-MM-DD 日历日期表达，不依赖打开浏览器的时区。
import type { Desk } from './shiftDay'
import { isShiftDay, receivingDesks } from './shiftDay'

export type ReceiptDocument = {
  version: 1 | 2
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
  originDesk?: Desk
  shiftDay?: string
  shiftDaySource?: '规则建议' | '人工核实'
  archivedAt?: string
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readBase(value: Record<string, unknown>): Omit<ReceiptDocument, 'version'> {
  const { materialTitle, body, revision, receivedAt } = value
  if (typeof materialTitle !== 'string' || !materialTitle.trim() || materialTitle.length > 80
      || typeof body !== 'string' || !body.trim() || body.length > 60000
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  const document: Omit<ReceiptDocument, 'version'> = { materialTitle, body, revision, receivedAt }
  if (typeof value.originDesk === 'string' && receivingDesks.includes(value.originDesk as Desk)) {
    document.originDesk = value.originDesk as Desk
  }
  if (isShiftDay(value.shiftDay)) {
    document.shiftDay = value.shiftDay
    if (value.shiftDaySource === '规则建议' || value.shiftDaySource === '人工核实') {
      document.shiftDaySource = value.shiftDaySource
    }
  }
  if (typeof value.archivedAt === 'string' && Number.isFinite(Date.parse(value.archivedAt))) {
    document.archivedAt = value.archivedAt
  }
  return document
}

export async function readReceipt(file: File): Promise<ReceiptDocument> {
  if (file.size > 1024 * 1024) throw new Error('回执文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value) || !record(value.receipt)) throw new Error('未识别的回执格式')
  if (value.version === 1) return { version: 1, ...readBase(value.receipt) }
  if (value.version === 2) {
    const document = readBase(value.receipt)
    // v2 必须带已经核实采用的班日，否则退回按未识别处理
    if (!isShiftDay(document.shiftDay)) throw new Error('第二版回执缺少已核实的班日')
    return { version: 2, ...document }
  }
  throw new Error('未识别的回执版本')
}

// 生成第二版回执：原回执的实收人、实收时刻与正文原样保留，只追加班日信息。
export function buildShiftReceipt(
  original: ReceiptDocument,
  adopted: { shiftDay: string; shiftDaySource: '规则建议' | '人工核实'; archivedAt: string; originDesk: Desk },
) {
  return {
    version: 2,
    receipt: {
      materialTitle: original.materialTitle,
      body: original.body,
      revision: original.revision,
      receivedAt: original.receivedAt,
      originDesk: adopted.originDesk,
      shiftDay: adopted.shiftDay,
      shiftDaySource: adopted.shiftDaySource,
      archivedAt: adopted.archivedAt,
    },
  }
}

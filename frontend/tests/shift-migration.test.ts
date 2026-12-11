import './shim'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ingestReceipt, readArchiveLedger, verifyShiftDay, acceptSuggestedShiftDay,
  confirmArchive, setPolicy, archiveStatus,
} from '../src/handover/archiveStore'
import { receiptFingerprint, suggestShiftDay, zonedParts, type ShiftRule } from '../src/handover/shiftDay'
import { readReceipt, buildShiftReceipt } from '../src/handover/fileReceipt'
import { resetStorage } from './shim'

// 同一份实际下载的北厅夜间档案回执：实收时间为北京时间 2026-12-02 00:30（绝对时刻固定）。
const RECEIVED_AT = '2026-12-01T16:30:00.000Z' // 北京 +08:00 = 12-02 00:30；洛杉矶 -08:00 = 12-01 08:30
const v1ReceiptFile = () => new File([JSON.stringify({
  version: 1,
  receipt: {
    materialTitle: '北厅夜间档案',
    body: '夜间交接正文样本，复核两时区显示差异。',
    revision: 1,
    receivedAt: RECEIVED_AT,
  },
})], 'north-hall-v1.json', { type: 'application/json' })

const rule: ShiftRule = {
  id: 'rule-north-hall-night',
  originDesk: '晚班',
  label: '北厅夜间档案班日规则',
  timeZone: 'Asia/Shanghai',
  startHour: 22,
  cutHours: 8,
  createdAt: '2026-11-01T00:00:00.000Z',
}

test('同一绝对时刻在上海/洛杉矶显示不同日期，但规则班日与时区无关', () => {
  const shanghai = zonedParts(RECEIVED_AT, 'Asia/Shanghai')
  const losAngeles = zonedParts(RECEIVED_AT, 'America/Los_Angeles')
  assert.equal(shanghai.day, '2026-12-02')
  assert.equal(losAngeles.day, '2026-12-01')
  assert.equal(suggestShiftDay(RECEIVED_AT, rule), '2026-12-02')
  // 即使查看者机器在洛杉矶，规则仍按原出件点时区给 12-02
  assert.equal(suggestShiftDay(RECEIVED_AT, { ...rule }), '2026-12-02')
  // 窗口内 23:00（北京）归次日班日；06:30 已出窗口归当日
  assert.equal(suggestShiftDay('2026-12-01T15:00:00.000Z', rule), '2026-12-02')
  assert.equal(suggestShiftDay('2026-12-01T22:30:00.000Z', rule), '2026-12-02')
})

test('同一份回执跨时区打开指纹一致，重复迁入只产生一个事项', async () => {
  resetStorage()
  const parsed = await readReceipt(v1ReceiptFile())
  assert.equal(parsed.version, 1)
  const first = ingestReceipt({ ...parsed, originDesk: '晚班' })
  const second = ingestReceipt({ ...parsed, originDesk: '晚班' })
  assert.equal(first.id, second.id)
  assert.equal(readArchiveLedger().archives.length, 1)
  // 指纹只由业务内容决定，与文件来源无关
  assert.equal(receiptFingerprint(parsed), first.fingerprint)
})

test('auto 口径：规则先给 12-02 可办归档，晚班按席位班日一次确认成功', async () => {
  resetStorage()
  const parsed = await readReceipt(v1ReceiptFile())
  const item = ingestReceipt({ ...parsed, originDesk: '晚班' })
  assert.equal(item.state, '可办理')
  assert.equal(item.suggestedShiftDay, '2026-12-02')

  // 在另一日期（浏览器看到的 12-01）打开不能归档
  assert.throws(() => confirmArchive(item.fingerprint, '晚班', '2026-12-01'), /不一致/)
  const status = archiveStatus('晚班', '2026-12-02')
  assert.equal(status.archivable.length, 1)

  const archived = confirmArchive(item.fingerprint, '晚班', '2026-12-02')
  assert.equal(archived.state, '已归档')
  assert.equal(archived.shiftDay, '2026-12-02')

  // 同一次归档只能正式完成一次
  assert.throws(() => confirmArchive(item.fingerprint, '晚班', '2026-12-02'), /不能重复归档/)
  // 同一原回执不能在第二个日期也变成已归档
  assert.throws(() => confirmArchive(item.fingerprint, '晚班', '2026-12-01'), /不能重复归档/)
  assert.equal(archiveStatus('晚班', '2026-12-01').archived.length, 0)
  assert.equal(archiveStatus('晚班', '2026-12-02').archived.length, 1)
})

test('manual 口径：晚班打开 12-02 时无归档资格，原出件席核实后可继续原项', async () => {
  resetStorage()
  setPolicy('manual')
  const parsed = await readReceipt(v1ReceiptFile())
  const item = ingestReceipt({ ...parsed, originDesk: '晚班' })
  // 建议班日仍在，但状态是待确认
  assert.equal(item.state, '待确认')
  assert.equal(item.suggestedShiftDay, '2026-12-02')
  assert.throws(() => confirmArchive(item.fingerprint, '晚班', '2026-12-02'), /没有归档资格/)

  // 原出件席核实班日后，同一事项继续办理（不会新建）
  verifyShiftDay(item.fingerprint, '2026-12-02', '晚班', '原时点对应夜班 12-02')
  const after = readArchiveLedger().archives.find(a => a.fingerprint === item.fingerprint)!
  assert.equal(after.id, item.id)
  assert.equal(after.state, '已核实')
  const archived = confirmArchive(item.fingerprint, '晚班', '2026-12-02')
  assert.equal(archived.state, '已归档')
  assert.equal(archived.shiftDay, '2026-12-02')
})

test('人工核实可以给出与规则建议不同的班日，核实后浏览器日期不能推翻', async () => {
  resetStorage()
  const parsed = await readReceipt(v1ReceiptFile())
  const item = ingestReceipt({ ...parsed, originDesk: '晚班' })
  verifyShiftDay(item.fingerprint, '2026-12-03', '晚班')
  assert.throws(() => confirmArchive(item.fingerprint, '晚班', '2026-12-02'), /不一致/)
  const archived = confirmArchive(item.fingerprint, '晚班', '2026-12-03')
  assert.equal(archived.shiftDay, '2026-12-03')
  assert.equal(archived.shiftDaySource, '人工核实')
})

test('采纳规则建议同样固定班日', async () => {
  resetStorage()
  setPolicy('manual')
  const parsed = await readReceipt(v1ReceiptFile())
  const item = ingestReceipt({ ...parsed, originDesk: '晚班' })
  acceptSuggestedShiftDay(item.fingerprint, '晚班')
  const updated = readArchiveLedger().archives.find(a => a.fingerprint === item.fingerprint)!
  assert.equal(updated.state, '已核实')
  assert.equal(updated.shiftDay, '2026-12-02')
  assert.equal(updated.shiftDaySource, '规则建议')
})

test('第二版回执保留旧回执正文与实收时刻，班日为固定日历日期，跨时区可核对', async () => {
  resetStorage()
  const parsed = await readReceipt(v1ReceiptFile())
  const item = ingestReceipt({ ...parsed, originDesk: '晚班' })
  const archived = confirmArchive(item.fingerprint, '晚班', '2026-12-02')
  const v2 = buildShiftReceipt(parsed, {
    shiftDay: archived.shiftDay!,
    shiftDaySource: archived.shiftDaySource ?? '规则建议',
    archivedAt: archived.archivedAt!,
    originDesk: '晚班',
  })
  // 旧字段原样保留
  assert.equal(v2.receipt.body, parsed.body)
  assert.equal(v2.receipt.receivedAt, RECEIVED_AT)
  assert.equal(v2.receipt.revision, 1)
  assert.equal(v2.version, 2)

  const reparsed = await readReceipt(new File([JSON.stringify(v2)], 'v2.json', { type: 'application/json' }))
  assert.equal(reparsed.version, 2)
  assert.equal(reparsed.shiftDay, '2026-12-02')
  // 班日是普通日历日期字符串，不含时区偏移，任何浏览器打开都是 2026-12-02
  assert.match(reparsed.shiftDay!, /^\d{4}-\d{2}-\d{2}$/)
})

test('v2 回执缺班日时按无法识别处理', () => {
  const bad = new File([JSON.stringify({ version: 2, receipt: { materialTitle: 'x', body: 'y', revision: 1, receivedAt: RECEIVED_AT } })], 'bad.json')
  assert.rejects(() => readReceipt(bad), /缺少已核实的班日/)
})

test('夜间窗口边界：22:00 归次日班日，06:00 已出窗口归当日', () => {
  // 北京 2026-12-01 22:00 = UTC 14:00
  assert.equal(suggestShiftDay('2026-12-01T14:00:00.000Z', rule), '2026-12-02')
  // 北京 2026-12-02 06:00 = UTC 12-01 22:00，正好离开夜班窗口，归当日 12-02
  assert.equal(suggestShiftDay('2026-12-01T22:00:00.000Z', rule), '2026-12-02')
  // 北京 2026-12-02 05:59 仍在窗口，归 12-02
  assert.equal(suggestShiftDay('2026-12-01T21:59:00.000Z', rule), '2026-12-02')
  // 北京 2026-12-02 12:00 白天，归当日
  assert.equal(suggestShiftDay('2026-12-02T04:00:00.000Z', rule), '2026-12-02')
})

test('不同原回执指纹不同；指纹不受展示字段影响', () => {
  const a = receiptFingerprint({ materialTitle: '北厅夜间档案', body: '正文一', revision: 1, receivedAt: RECEIVED_AT })
  const b = receiptFingerprint({ materialTitle: '北厅夜间档案', body: '正文二', revision: 1, receivedAt: RECEIVED_AT })
  const c = receiptFingerprint({ materialTitle: '北厅夜间档案', body: '正文一', revision: 2, receivedAt: RECEIVED_AT })
  assert.notEqual(a, b)
  assert.notEqual(a, c)
  // 同一绝对时刻的不同字符串写法（Z 与 +00:00）指纹相同
  const same = receiptFingerprint({
    materialTitle: '北厅夜间档案', body: '正文一', revision: 1,
    receivedAt: '2026-12-01T16:30:00+00:00',
  })
  assert.equal(a, same)
})

test('归档后原回执字段在台账里原样保留，未被迁移改写', async () => {
  resetStorage()
  const parsed = await readReceipt(v1ReceiptFile())
  const item = ingestReceipt({ ...parsed, originDesk: '晚班' })
  confirmArchive(item.fingerprint, '晚班', '2026-12-02')
  const stored = readArchiveLedger().archives.find(a => a.fingerprint === item.fingerprint)!
  assert.equal(stored.body, parsed.body)
  assert.equal(stored.receivedAt, RECEIVED_AT)
  assert.equal(stored.materialTitle, parsed.materialTitle)
  assert.equal(stored.revision, 1)
})

<script setup lang="ts">
import { computed, ref } from 'vue'
import { publicCatalog, recordReceiptCheck, type ReceiptCheck } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import {
  acceptSuggestedShiftDay, ingestReceipt, readArchiveLedger, verifyShiftDay,
} from '@/handover/archiveStore'
import { archiveKey, isShiftDay, receiptFingerprint, type ShiftArchive } from '@/handover/shiftDay'
import type { ReceiptDocument } from '@/handover/fileReceipt'

const { ledger, notice, error, run } = useLedger()
const receipt = ref<ReceiptDocument>()
const selection = ref(0)
const note = ref('')
const catalog = computed(() => publicCatalog(ledger.value))
const other = computed(() => catalog.value[selection.value])
const history = computed(() => ledger.value.checks.slice().reverse())
const shiftLedger = ref(readArchiveLedger())
const manualDay = ref('')
let loadRequest = 0

// 当前打开回执在班日台账里的迁移事项（同指纹在任何时区都是同一项）
const archiveItem = computed<ShiftArchive | undefined>(() => {
  const document = receipt.value
  if (!document) return undefined
  return shiftLedger.value.archives.find(item => item.fingerprint === receiptFingerprint(document))
})

function refreshShift() {
  shiftLedger.value = readArchiveLedger()
}

async function openFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  const current = ++loadRequest
  error.value = ''
  notice.value = ''
  receipt.value = undefined
  manualDay.value = ''
  if (!file) return
  try {
    // 兼容资源（v1/v2 解析）仍只在实际选择回执文件时按需请求
    const { readReceipt } = await import('@/handover/fileReceipt')
    const next = await readReceipt(file)
    if (current !== loadRequest) return
    receipt.value = next
    if (next.version === 1) {
      // 第一版回执迁入班日归档流程；同文件重复打开只返回同一事项
      run(() => ingestReceipt(next), '旧回执已迁入班日归档流程')
    }
    refreshShift()
  } catch (cause) {
    if (current === loadRequest) error.value = cause instanceof Error ? cause.message : '回执文件无法打开'
  }
}

function complete(result: ReceiptCheck['result']) {
  const document = receipt.value
  if (!document) return
  if (run(() => recordReceiptCheck(document.materialTitle, document.revision, result, note.value), '核对结果已保存')) note.value = ''
}

function adoptSuggestion() {
  const item = archiveItem.value
  if (!item) return
  if (run(() => { acceptSuggestedShiftDay(item.fingerprint, item.originDesk); refreshShift() }, '已由原出件席采纳规则建议班日')) manualDay.value = ''
}

function verifyManual() {
  const item = archiveItem.value
  if (!item) return
  if (!isShiftDay(manualDay.value)) {
    error.value = '班日须为 YYYY-MM-DD 格式，例如 2026-12-02'
    return
  }
  if (run(() => { verifyShiftDay(item.fingerprint, manualDay.value, item.originDesk); refreshShift() }, '原出件席核实班日已固定')) manualDay.value = ''
}

async function exportShiftReceipt() {
  const document = receipt.value
  const item = archiveItem.value
  if (!document || !item || item.state !== '已归档' || !item.shiftDay || !item.archivedAt) return
  const { buildShiftReceipt } = await import('@/handover/fileReceipt')
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson(
    `shift-receipt-${item.shiftDay}.json`,
    buildShiftReceipt(document, {
      shiftDay: item.shiftDay!,
      shiftDaySource: item.shiftDaySource ?? '规则建议',
      archivedAt: item.archivedAt!,
      originDesk: item.originDesk,
    }),
  ), '第二版班日回执已生成')
}

const localReceivedLabel = computed(() => receipt.value ? new Date(receipt.value.receivedAt).toLocaleString() : '')
const stateLabel: Record<ShiftArchive['state'], string> = {
  待确认: '待原出件席核实班日',
  可办理: '规则已给建议班日，可办理归档',
  已核实: '班日已核实固定，待正式归档',
  已归档: '已正式归档',
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head">
      <div>
        <h2>回执复核</h2>
        <p class="page-desc">打开已领取的本地回执与发布目录交叉核对；第一版回执可在此发起按班日归档迁移。</p>
      </div>
    </header>
    <label>打开内部回执 <input type="file" accept="application/json,.json" @change="openFile" /></label>

    <section v-if="receipt" class="handover-card" aria-label="回执正文">
      <h3>{{ receipt.materialTitle }} · 第 {{ receipt.revision }} 版
        <span class="pass-tag">第 {{ receipt.version }} 版回执</span>
      </h3>
      <p class="handover-body">{{ receipt.body }}</p>
      <p>实收时刻（绝对时间）：<time :datetime="receipt.receivedAt">{{ receipt.receivedAt }}</time></p>
      <p>本机时区显示：<strong>{{ localReceivedLabel }}</strong>
        <small>——该显示随浏览器时区变化，不能作为班日依据</small>
      </p>
      <p v-if="receipt.version === 2 && receipt.shiftDay">
        已核实采用的班日：<strong>{{ receipt.shiftDay }}</strong>（{{ receipt.shiftDaySource }}）
      </p>

      <label v-if="catalog.length">选择参照材料
        <select v-model.number="selection">
          <option v-for="(item, index) in catalog" :key="index" :value="index">{{ item.title }} · 第 {{ item.version }} 版</option>
        </select>
      </label>
      <p v-if="other" class="handover-body">{{ other.body }}</p>
      <p v-else>当前没有可对照的已核发材料</p>
      <label>核对说明 <input v-model="note" maxlength="300" /></label>
      <button class="btn primary" @click="complete('相符')">记为相符</button>
      <button class="btn" @click="complete('有出入')">记录出入</button>
    </section>

    <section v-if="receipt?.version === 1 && archiveItem" class="handover-card" aria-label="班日迁移">
      <h3>按班日归档迁移</h3>
      <p>原回执指纹：<code>{{ archiveItem.fingerprint }}</code>（跨时区不变，同一份原回执只对应这一事项）</p>
      <p>原出件席：{{ archiveItem.originDesk }} · 当前状态：<strong>{{ stateLabel[archiveItem.state] }}</strong></p>
      <p v-if="archiveItem.suggestedShiftDay">
        登记规则给出的建议班日：<strong>{{ archiveItem.suggestedShiftDay }}</strong>
        <small>（按原出件点时区 {{ shiftLedger.rules.find(r => r.id === archiveItem?.ruleId)?.timeZone }} 换算，不看浏览器日期）</small>
      </p>
      <p v-if="archiveItem.shiftDay">已核实固定班日：<strong>{{ archiveItem.shiftDay }}</strong>（{{ archiveItem.shiftDaySource }}）</p>

      <template v-if="archiveItem.state === '待确认'">
        <p class="error-text">该件只有实收时刻，尚无归档资格。请原出件席核实原时点对应的班日：</p>
        <label>核实班日 <input v-model="manualDay" placeholder="YYYY-MM-DD" /></label>
        <button class="btn primary" @click="verifyManual">原出件席核实班日</button>
        <button v-if="archiveItem.suggestedShiftDay" class="btn" @click="adoptSuggestion">采纳规则建议班日 {{ archiveItem.suggestedShiftDay }}</button>
      </template>
      <template v-else-if="archiveItem.state === '可办理'">
        <p>可到「交接核对」按席位 {{ archiveItem.originDesk }}、班日 {{ archiveItem.suggestedShiftDay }}
          打开事项 {{ archiveKey(archiveItem.originDesk, archiveItem.suggestedShiftDay!) }} 并正式确认归档。</p>
        <button class="btn" @click="adoptSuggestion">原出件席先固定班日 {{ archiveItem.suggestedShiftDay }}</button>
      </template>
      <template v-else-if="archiveItem.state === '已核实'">
        <p>班日已固定，请到「交接核对」按 {{ archiveKey(archiveItem.originDesk, archiveItem.shiftDay!) }} 正式确认归档。</p>
      </template>
      <template v-else>
        <p>该回执已于 {{ archiveItem.archivedAt }} 按班日 <strong>{{ archiveItem.shiftDay }}</strong> 正式归档，换时区重开仍是同一班日。</p>
        <button class="btn primary" @click="exportShiftReceipt">下载第二版班日回执</button>
      </template>
    </section>

    <section v-if="receipt?.version === 2" class="handover-card" aria-label="第二版回执核对">
      <h3>第二版回执</h3>
      <p>原实收人、实收时刻与正文保持不变，班日 <strong>{{ receipt.shiftDay }}</strong> 为固定日历日期，换浏览器时区打开仍核对同一业务日期。</p>
    </section>

    <section aria-label="复核历史">
      <h3>复核历史</h3>
      <ul class="handover-list">
        <li v-for="item in history" :key="item.id">{{ item.title }} · 第 {{ item.revision }} 版 · {{ item.result }} · {{ item.note }}</li>
      </ul>
      <p v-if="!history.length">暂无回执核对结果</p>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>

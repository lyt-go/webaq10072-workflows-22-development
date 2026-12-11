<script setup lang="ts">
import { computed, ref } from 'vue'
import { receivingDesks } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import {
  archiveStatus, confirmArchive, readArchiveLedger, registerRule, setPolicy,
} from '@/handover/archiveStore'
import { isShiftDay, type Desk, type ShiftArchive } from '@/handover/shiftDay'

const { ledger, error, run } = useLedger()
const filter = ref('全部')
const shiftLedger = ref(readArchiveLedger())
const desk = ref<Desk>('晚班')
const shiftDay = ref('2026-12-02')
const ruleDesk = ref<Desk>('晚班')
const ruleLabel = ref('')
const ruleZone = ref('Asia/Shanghai')
const ruleStart = ref(22)
const ruleCut = ref(8)

const events = computed(() =>
  ledger.value.events.filter(r => filter.value === '全部' || r.desk === filter.value).slice().reverse())
const labels = computed(() => new Map([
  ...ledger.value.checks.map(r => [r.id, r.title] as const),
  ...ledger.value.materials.map(r => [r.id, r.title] as const),
  ...ledger.value.handovers.map(r => [r.id, ledger.value.materials.find(m => m.id === r.materialId)?.title ?? '归档材料'] as const),
]))

function refreshShift() { shiftLedger.value = readArchiveLedger() }

const dayStatus = computed(() =>
  isShiftDay(shiftDay.value) ? archiveStatus(desk.value, shiftDay.value) : undefined)

function confirm(item: ShiftArchive) {
  if (!isShiftDay(shiftDay.value)) return
  run(() => { confirmArchive(item.fingerprint, desk.value, shiftDay.value); refreshShift() }, '本次运输归档已正式确认')
}

function saveRule() {
  run(() => {
    registerRule({
      originDesk: ruleDesk.value,
      label: ruleLabel.value.trim() || `${ruleDesk.value}班日规则`,
      timeZone: ruleZone.value,
      startHour: Number(ruleStart.value),
      cutHours: Number(ruleCut.value),
    })
    refreshShift()
  }, '原出件点班日规则已登记')
  ruleLabel.value = ''
}

function switchPolicy(policy: 'auto' | 'manual') {
  run(() => { setPolicy(policy); refreshShift() }, policy === 'auto' ? '已切到规则自动可办口径' : '已切到人工核实口径')
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head">
      <div><h2>交接核对</h2><p class="page-desc">按席位和班日打开对应事项，核对之后正式确认本次运输归档。</p></div>
    </header>

    <section class="handover-card" aria-label="按班日交接核对">
      <h3>按席位与班日打开事项</h3>
      <label>交接席位
        <select v-model="desk">
          <option v-for="name in receivingDesks" :key="name">{{ name }}</option>
        </select>
      </label>
      <label>班日 <input v-model="shiftDay" placeholder="YYYY-MM-DD" /></label>

      <p v-if="!isShiftDay(shiftDay)" class="error-text">班日须为 YYYY-MM-DD 格式</p>
      <template v-else-if="dayStatus">
        <p v-if="!dayStatus.items.length">席位 {{ desk }} 在班日 {{ shiftDay }} 没有对应归档事项。</p>
        <article v-for="item in dayStatus.items" :key="item.id" class="handover-card">
          <h4>{{ item.materialTitle }} · 第 {{ item.revision }} 版 · {{ item.state }}</h4>
          <p class="handover-body">{{ item.body }}</p>
          <p>实收时刻（绝对时间）：{{ item.receivedAt }}
            <small>；本机显示 {{ new Date(item.receivedAt).toLocaleString() }}（仅展示，不决定班日）</small>
          </p>
          <p>建议班日：{{ item.suggestedShiftDay ?? '—' }}；已采用班日：<strong>{{ item.shiftDay ?? '—' }}</strong></p>
          <button
            v-if="item.state === '可办理' || item.state === '已核实'"
            class="btn primary"
            @click="confirm(item)"
          >正式确认归档</button>
          <p v-else-if="item.state === '待确认'" class="error-text">
            班日尚未经原出件席核实，当前没有归档资格；请先到回执复核由原出件席核实后再继续本项。
          </p>
          <p v-else class="pass-tag">已于 {{ item.archivedAt }} 按班日 {{ item.shiftDay }} 归档</p>
        </article>
      </template>
    </section>

    <section class="handover-card" aria-label="班日规则与口径">
      <h3>原出件点班日规则</h3>
      <p>当前口径：
        <strong>{{ shiftLedger.policy === 'auto' ? '规则覆盖即可办理' : '一律等原出件席人工核实' }}</strong>
      </p>
      <button class="btn" @click="switchPolicy('auto')">规则自动可办</button>
      <button class="btn" @click="switchPolicy('manual')">人工核实口径</button>
      <ul class="handover-list">
        <li v-for="rule in shiftLedger.rules" :key="rule.id">
          {{ rule.label }} · {{ rule.originDesk }} · {{ rule.timeZone }} · {{ rule.startHour }}:00 起 {{ rule.cutHours }} 小时
        </li>
      </ul>
      <form class="handover-form" @submit.prevent="saveRule">
        <h4>登记新规则</h4>
        <label>适用席位 <select v-model="ruleDesk"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
        <label>规则名称 <input v-model="ruleLabel" maxlength="80" /></label>
        <label>原出件点时区 <input v-model="ruleZone" placeholder="Asia/Shanghai" required /></label>
        <label>夜班开始钟点 <input v-model.number="ruleStart" type="number" min="0" max="23" required /></label>
        <label>夜班时长（小时） <input v-model.number="ruleCut" type="number" min="1" max="12" required /></label>
        <button type="submit" class="btn primary">登记规则</button>
      </form>
    </section>

    <section>
      <h3>办理记录</h3>
      <label>办理席位 <select v-model="filter">
        <option>全部</option>
        <option v-for="name in receivingDesks" :key="name">{{ name }}</option>
      </select></label>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>办理时间</th><th>材料</th><th>办理动作</th><th>接班席</th></tr></thead>
          <tbody>
            <tr v-for="event in events" :key="event.id">
              <td>{{ new Date(event.at).toLocaleString() }}</td>
              <td>{{ labels.get(event.target) }}</td>
              <td>{{ event.action }}</td>
              <td>{{ event.desk ?? '—' }}</td>
            </tr>
            <tr v-for="event in shiftLedger.events" :key="'shift-' + event.id">
              <td>{{ new Date(event.at).toLocaleString() }}</td>
              <td>{{ event.target }}</td>
              <td>{{ event.action }}</td>
              <td>{{ event.desk ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!events.length && !shiftLedger.events.length">暂无匹配的办理记录</p>
    </section>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>

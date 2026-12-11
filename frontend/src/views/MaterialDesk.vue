<script setup lang="ts">
import { computed, ref } from 'vue'
import { changeRelease, dispatchMaterial, materialKinds, receivingDesks, registerMaterial, reviseMaterial, type Desk, type MaterialKind } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const title = ref('')
const body = ref('')
const kind = ref<MaterialKind>('简报正文')
const source = ref('')
const selected = ref('')
const desk = ref<Desk>('早班')
const keyword = ref('')
type SourceRecord = { module: string; row: number; title: string; state: string }
const records = ref<SourceRecord[]>([])
const materials = computed(() => ledger.value.materials.filter(r => r.title.includes(keyword.value.trim())))
const current = computed(() => ledger.value.materials.find(r => r.id === selected.value))

async function loadRecords() {
  // 工作台 18 个模块的数据层只在展开关联选项时按需加载
  const { listSourceRecords } = await import('@/handover/sourceRecords')
  run(() => { records.value = listSourceRecords() }, '已读取现有工作台记录')
}

function save() {
  const record = records.value.find(r => `${r.module}:${r.row}` === source.value)
  if (current.value) {
    if (run(() => { reviseMaterial(selected.value, body.value, record); return true }, '修订已登记')) body.value = ''
  } else {
    const key = run(() => registerMaterial(title.value, kind.value, body.value, record), '材料已登记')
    if (key) { selected.value = key; title.value = ''; body.value = '' }
  }
}

function edit(key: string) {
  selected.value = key
  body.value = ''
  source.value = ''
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head">
      <div><h2>交接材料</h2><p class="page-desc">登记版本、关联审查记录并核发给接班席。</p></div>
      <RouterLink class="btn" to="/handover/desk">接班办理</RouterLink>
    </header>
    <label>筛选材料标题 <input v-model="keyword" type="search" data-testid="material-search" /></label>
    <ul class="handover-list">
      <li v-for="item in materials" :key="item.id">
        <button class="btn" type="button" @click="edit(item.id)">{{ item.title }}</button>
        <span>{{ item.kind }} · {{ item.revisions.length }} 版</span>
      </li>
      <li v-if="!materials.length">暂无匹配的交接材料</li>
    </ul>
    <button type="button" class="btn" @click="edit('')">新建材料</button>
    <form class="handover-form" @submit.prevent="save">
      <h3>{{ current ? `修订 ${current.title}` : '登记材料' }}</h3>
      <template v-if="!current">
        <label>材料标题 <input v-model="title" required maxlength="80" /></label>
        <label>材料类别 <select v-model="kind"><option v-for="name in materialKinds" :key="name">{{ name }}</option></select></label>
      </template>
      <label>材料正文 <textarea v-model="body" required rows="5" maxlength="60000" /></label>
      <details @toggle="($event.target as HTMLDetailsElement).open && loadRecords()">
        <summary>关联工作台原记录</summary>
        <label>来源记录 <select v-model="source"><option value="">无关联</option><option v-for="record in records" :key="`${record.module}:${record.row}`" :value="`${record.module}:${record.row}`">{{ record.title }} · {{ record.state }}</option></select></label>
      </details>
      <button type="submit" class="btn primary">{{ current ? '登记修订' : '登记材料' }}</button>
    </form>
    <section v-if="current" aria-label="材料版本">
      <h3>版本与送交</h3>
      <label>接班席 <select v-model="desk"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
      <article v-for="revision in current.revisions" :key="revision.number" class="handover-card">
        <h4>第 {{ revision.number }} 版 · {{ revision.state }}</h4>
        <p class="handover-body">{{ revision.body }}</p>
        <p v-if="revision.source">来源 {{ revision.source.title }} · {{ revision.source.state }}</p>
        <button v-if="revision.state === '草稿'" class="btn" @click="run(() => changeRelease(current!.id, revision.number, '已核发'), '版本已核发')">核发材料</button>
        <template v-if="revision.state === '已核发'">
          <button class="btn" @click="run(() => dispatchMaterial(current!.id, revision.number, desk), '已送交接班席')">送交接班席</button>
          <button class="btn" @click="run(() => changeRelease(current!.id, revision.number, '已撤回'), '已撤回核发')">撤回核发</button>
        </template>
      </article>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>

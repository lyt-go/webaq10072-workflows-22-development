<template>
  <div class="app-shell">
    <aside class="app-side">
      <h1 class="app-title">注入过滤管理台</h1>
      <nav class="nav-list">
        <RouterLink v-for="item in navItems" :key="item.path" :to="item.path" class="nav-item">
          {{ item.label }}
        </RouterLink>
      </nav>
      <div class="side-footer">
        <button class="btn-side ghost" type="button" @click="downloadFullReport">完整导出JSON</button>
        <button class="btn-side ghost" type="button" @click="downloadCrossModule">跨模块CSV</button>
        <button class="btn-side ghost" type="button" @click="resetAll">重置全部数据</button>
      </div>
    </aside>
    <main class="app-main">
      <header class="app-head">
        <span class="head-desc">登记 XSS 注入过滤规则，核对白名单输入在各级渲染器中的通过情况。</span>
        <span class="head-meta">{{ reportSummary }}</span>
      </header>
      <RouterView :key="$route.path" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

// 本地数据服务聚合了 18 个安全模块，改为按需加载，避免进入交接/复核入口时一起下载。
const reportSummary = ref('')

onMounted(async () => {
  try {
    const { generateCrossModuleReport } = await import('@/api/local-service')
    const report = generateCrossModuleReport()
    reportSummary.value = `共${report.totalModules}个模块，${report.totalEntries}条记录 | 安全:${report.safeEntries} 危险:${report.dangerousEntries}`
  } catch { reportSummary.value = '' }
})

async function withService(use: (service: typeof import('@/api/local-service')) => void) {
  const service = await import('@/api/local-service')
  use(service)
}
function downloadFullReport() { void withService(s => { try { s.downloadAllJson() } catch { /* noop */ } }) }
function downloadCrossModule() { void withService(s => { try { s.downloadCrossModuleCsv() } catch { /* noop */ } }) }
function resetAll() {
  if (confirm('确定要重置全部模块数据为初始示例吗？')) {
    void withService(s => { s.batchResetAll(); location.reload() })
  }
}

const navItems = [{ label: "运营概览", path: "/" }, { label: "过滤规则", path: "/filter" }, { label: "白名单项", path: "/whitelist" }, { label: "净化记录", path: "/sanitize" }, { label: "转义规则", path: "/escape" }, { label: "事件属性", path: "/event2" }, { label: "URL解析", path: "/url" }, { label: "DOM携带", path: "/dompur" }, { label: "样式注入", path: "/style" }, { label: "SVG审查", path: "/svg" }, { label: "MathML审查", path: "/mathml" }, { label: "模板注入", path: "/template" }, { label: "属性检查", path: "/attr" }, { label: "注释审查", path: "/comment" }, { label: "JSONP检查", path: "/jsonp" }, { label: "盲注检测", path: "/blind" }, { label: "风险评分", path: "/score" }, { label: "批量审核", path: "/batch" }, { label: "交接材料", path: "/handover/materials" }, { label: "接班办理", path: "/handover/desk" }, { label: "发布目录", path: "/handover/published" }, { label: "交接核对", path: "/handover/audit" }, { label: "回执复核", path: "/handover/review" }]
</script>
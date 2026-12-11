import { createRouter, createWebHistory } from 'vue-router'

// 运营概览与 18 个安全模块依赖本地数据层与全部领域逻辑，体积较大。
// 全部改成路由级懒加载：回执复核等入口冷开时不下载这部分代码。
const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: () => import('@/views/Overview.vue') },
    { path: '/handover/materials', name: 'handover-materials', component: () => import('@/views/MaterialDesk.vue') },
    { path: '/handover/desk', name: 'handover-desk', component: () => import('@/views/HandoverDesk.vue') },
    { path: '/handover/published', name: 'handover-published', component: () => import('@/views/PublishedMaterial.vue') },
    { path: '/handover/audit', name: 'handover-audit', component: () => import('@/views/HandoverAudit.vue') },
    { path: '/handover/review', name: 'receipt-review', component: () => import('@/views/ReceiptReview.vue') },
    { path: '/:moduleKey', name: 'module', component: () => import('@/views/WorkbenchView.vue'), props: true },
  ],
})

export default router

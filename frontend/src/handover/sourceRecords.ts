// 关联工作台原记录：依赖 18 个安全模块的本地数据层，体积较大。
// 仅在「交接材料」页真正展开关联选项时按需加载，回执复核等入口不承担这部分体积。
import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}
